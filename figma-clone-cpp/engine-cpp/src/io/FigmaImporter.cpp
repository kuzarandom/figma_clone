#include "io/FigmaImporter.hpp"

#include "core/SceneGraph.hpp"
#include "kiwi.h"

#include <emscripten/bind.h>
#include <emscripten/val.h>
#include <zlib.h>
#include <zstd.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <unordered_map>
#include <utility>

namespace figma {
namespace {

constexpr int kTypeBool = -1;
constexpr int kTypeByte = -2;
constexpr int kTypeInt = -3;
constexpr int kTypeUint = -4;
constexpr int kTypeFloat = -5;
constexpr int kTypeString = -6;
constexpr int kTypeInt64 = -7;
constexpr int kTypeUint64 = -8;
constexpr uint8_t kKindEnum = 0;
constexpr uint8_t kKindStruct = 1;
constexpr uint8_t kKindMessage = 2;
constexpr uint32_t kMaxCount = 5000000;

struct Field {
  std::string name;
  int32_t type = 0;
  bool isArray = false;
  uint32_t id = 0;
};

struct Def {
  std::string name;
  uint8_t kind = 0;
  std::vector<Field> fields;
};

struct Schema {
  std::vector<Def> defs;
};

struct KVal {
  enum class Kind { None, Bool, Int, Uint, Float, Str, Bytes, List, Map };
  Kind kind = Kind::None;
  bool b = false;
  int64_t i = 0;
  uint64_t u = 0;
  float f = 0.f;
  std::string s;
  std::vector<uint8_t> bytes;
  std::vector<KVal> list;
  std::vector<std::pair<std::string, KVal>> map;

  const KVal* find(const char* name) const {
    for (const auto& entry : map) {
      if (entry.first == name) return &entry.second;
    }
    return nullptr;
  }

  void put(std::string name, KVal value) {
    for (auto& entry : map) {
      if (entry.first == name) {
        entry.second = std::move(value);
        return;
      }
    }
    map.emplace_back(std::move(name), std::move(value));
  }
};

struct RawNode {
  std::string guid;
  std::string parent;
  std::string position;
  int order = 0;
  KVal data;
};

uint32_t readU32(const uint8_t* p) {
  uint32_t value = 0;
  std::memcpy(&value, p, 4);
  return value;
}

bool inflateRaw(const uint8_t* src, size_t srcLen, std::vector<uint8_t>& dst, std::string& error) {
  dst.clear();
  if (srcLen == 0) return true;
  z_stream strm{};
  strm.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(src));
  strm.avail_in = static_cast<uInt>(srcLen);
  if (inflateInit2(&strm, -15) != Z_OK) {
    error = "เปิด raw deflate ไม่ได้";
    return false;
  }
  int ret = Z_OK;
  dst.resize(srcLen * 3 + 64);
  while (ret != Z_STREAM_END) {
    if (strm.total_out >= dst.size()) dst.resize(dst.size() * 2 + 64);
    strm.next_out = dst.data() + strm.total_out;
    strm.avail_out = static_cast<uInt>(dst.size() - strm.total_out);
    ret = inflate(&strm, Z_NO_FLUSH);
    if (ret != Z_OK && ret != Z_STREAM_END) {
      inflateEnd(&strm);
      error = "คลาย raw deflate ไม่สำเร็จ";
      return false;
    }
  }
  dst.resize(strm.total_out);
  inflateEnd(&strm);
  return true;
}

bool isZstd(const uint8_t* src, size_t srcLen) {
  return srcLen >= 4 && src[0] == 0x28 && src[1] == 0xb5 && src[2] == 0x2f && src[3] == 0xfd;
}

bool decompressZstd(const uint8_t* src, size_t srcLen, std::vector<uint8_t>& dst, std::string& error) {
  dst.clear();
  const unsigned long long content = ZSTD_getFrameContentSize(src, srcLen);
  if (content == ZSTD_CONTENTSIZE_ERROR) {
    error = "ก้อน zstd เสีย";
    return false;
  }
  if (content != ZSTD_CONTENTSIZE_UNKNOWN && content < (1ull << 31)) {
    dst.resize(static_cast<size_t>(content));
    const size_t got = ZSTD_decompress(dst.data(), dst.size(), src, srcLen);
    if (ZSTD_isError(got)) {
      error = std::string("คลาย zstd ไม่สำเร็จ: ") + ZSTD_getErrorName(got);
      return false;
    }
    dst.resize(got);
    return true;
  }

  ZSTD_DCtx* ctx = ZSTD_createDCtx();
  if (ctx == nullptr) {
    error = "สร้างตัวคลาย zstd ไม่ได้";
    return false;
  }
  struct DctxGuard {
    ZSTD_DCtx* ctx;
    ~DctxGuard() { ZSTD_freeDCtx(ctx); }
  } guard{ctx};

  ZSTD_inBuffer input{src, srcLen, 0};
  std::vector<uint8_t> block(ZSTD_DStreamOutSize());
  while (input.pos < input.size) {
    ZSTD_outBuffer output{block.data(), block.size(), 0};
    const size_t status = ZSTD_decompressStream(ctx, &output, &input);
    if (ZSTD_isError(status)) {
      error = std::string("คลาย zstd ไม่สำเร็จ: ") + ZSTD_getErrorName(status);
      return false;
    }
    dst.insert(dst.end(), block.begin(), block.begin() + static_cast<std::ptrdiff_t>(output.pos));
    if (status == 0) break;
  }
  return true;
}

bool decompressChunk(const uint8_t* src, size_t srcLen, std::vector<uint8_t>& dst, std::string& error) {
  if (isZstd(src, srcLen)) return decompressZstd(src, srcLen, dst, error);
  return inflateRaw(src, srcLen, dst, error);
}

bool splitFigKiwi(const uint8_t* data, size_t size, std::vector<std::vector<uint8_t>>& chunks,
                  std::string& error) {
  if (size < 12 || std::memcmp(data, "fig-kiwi", 8) != 0) {
    error = "ส่วนหัวไม่ใช่ fig-kiwi";
    return false;
  }
  size_t offset = 12;
  while (offset + 4 <= size) {
    const uint32_t chunkSize = readU32(data + offset);
    offset += 4;
    if (chunkSize > size - offset) {
      error = "ก้อนข้อมูล fig-kiwi ยาวเกินบัฟเฟอร์";
      return false;
    }
    chunks.emplace_back(data + offset, data + offset + chunkSize);
    offset += chunkSize;
  }
  if (chunks.size() < 2) {
    error = "fig-kiwi ต้องมีก้อน schema และ message";
    return false;
  }
  return true;
}

bool parseSchema(kiwi::ByteBuffer& bb, Schema& schema, std::string& error) {
  uint32_t definitionCount = 0;
  if (!bb.readVarUint(definitionCount) || definitionCount > 100000) {
    error = "อ่านจำนวน definition ของ schema ไม่ได้";
    return false;
  }
  schema.defs.resize(definitionCount);
  for (auto& def : schema.defs) {
    const char* name = nullptr;
    uint8_t kind = 0;
    uint32_t fieldCount = 0;
    if (!bb.readString(name) || !bb.readByte(kind) || !bb.readVarUint(fieldCount)) {
      error = "schema ขาดชื่อ definition";
      return false;
    }
    if (kind > kKindMessage || fieldCount > 100000) {
      error = "ชนิด definition ใน schema ไม่ถูกต้อง";
      return false;
    }
    def.name = name;
    def.kind = kind;
    def.fields.resize(fieldCount);
    for (auto& field : def.fields) {
      const char* fieldName = nullptr;
      int32_t type = 0;
      uint8_t isArray = 0;
      uint32_t id = 0;
      if (!bb.readString(fieldName) || !bb.readVarInt(type) || !bb.readByte(isArray) ||
          !bb.readVarUint(id)) {
        error = "schema ขาดฟิลด์";
        return false;
      }
      if (type < kTypeUint64 || type >= static_cast<int32_t>(definitionCount)) {
        error = "ชนิดฟิลด์ใน schema ชี้ไปนอก definition";
        return false;
      }
      field.name = fieldName;
      field.type = type;
      field.isArray = isArray != 0;
      field.id = id;
    }
  }
  return true;
}

bool readOne(kiwi::ByteBuffer& bb, const Schema& schema, int32_t type, KVal& out, int depth,
             std::string& error);

bool readField(kiwi::ByteBuffer& bb, const Schema& schema, const Field& field, KVal& out, int depth,
               std::string& error) {
  uint32_t count = 1;
  if (field.isArray && !bb.readVarUint(count)) {
    error = "อ่านความยาวอาเรย์ไม่ได้";
    return false;
  }
  if (count > kMaxCount) {
    error = "อาเรย์ในข้อความยาวผิดปกติ";
    return false;
  }
  if (field.isArray && field.type == kTypeByte) {
    out.kind = KVal::Kind::Bytes;
    out.bytes.resize(count);
    for (uint32_t i = 0; i < count; ++i) {
      if (!bb.readByte(out.bytes[i])) {
        error = "อ่านไบต์อาเรย์ไม่ครบ";
        return false;
      }
    }
    return true;
  }
  if (!field.isArray) return readOne(bb, schema, field.type, out, depth, error);
  out.kind = KVal::Kind::List;
  out.list.resize(count);
  for (uint32_t i = 0; i < count; ++i) {
    if (!readOne(bb, schema, field.type, out.list[i], depth, error)) return false;
  }
  return true;
}

const Field* findField(const Def& def, uint32_t id) {
  for (const auto& field : def.fields) {
    if (field.id == id) return &field;
  }
  return nullptr;
}

bool readOne(kiwi::ByteBuffer& bb, const Schema& schema, int32_t type, KVal& out, int depth,
             std::string& error) {
  if (depth > 64) {
    error = "ข้อความ Kiwi ซ้อนลึกเกินไป";
    return false;
  }
  switch (type) {
    case kTypeBool: {
      uint8_t value = 0;
      if (!bb.readByte(value)) return false;
      out.kind = KVal::Kind::Bool;
      out.b = value != 0;
      return true;
    }
    case kTypeByte: {
      uint8_t value = 0;
      if (!bb.readByte(value)) return false;
      out.kind = KVal::Kind::Uint;
      out.u = value;
      return true;
    }
    case kTypeInt: {
      int32_t value = 0;
      if (!bb.readVarInt(value)) return false;
      out.kind = KVal::Kind::Int;
      out.i = value;
      return true;
    }
    case kTypeUint: {
      uint32_t value = 0;
      if (!bb.readVarUint(value)) return false;
      out.kind = KVal::Kind::Uint;
      out.u = value;
      return true;
    }
    case kTypeFloat: {
      float value = 0.f;
      if (!bb.readVarFloat(value)) return false;
      out.kind = KVal::Kind::Float;
      out.f = value;
      return true;
    }
    case kTypeString: {
      const char* value = nullptr;
      if (!bb.readString(value)) return false;
      out.kind = KVal::Kind::Str;
      out.s = value;
      return true;
    }
    case kTypeInt64: {
      int64_t value = 0;
      if (!bb.readVarInt64(value)) return false;
      out.kind = KVal::Kind::Int;
      out.i = value;
      return true;
    }
    case kTypeUint64: {
      uint64_t value = 0;
      if (!bb.readVarUint64(value)) return false;
      out.kind = KVal::Kind::Uint;
      out.u = value;
      return true;
    }
    default:
      break;
  }
  if (type < 0 || static_cast<size_t>(type) >= schema.defs.size()) {
    error = "definition ที่อ้างถึงไม่มีใน schema";
    return false;
  }
  const Def& def = schema.defs[static_cast<size_t>(type)];
  if (def.kind == kKindEnum) {
    uint32_t value = 0;
    if (!bb.readVarUint(value)) return false;
    out.kind = KVal::Kind::Str;
    out.s = std::to_string(value);
    for (const auto& field : def.fields) {
      if (field.id == value) {
        out.s = field.name;
        break;
      }
    }
    return true;
  }
  if (def.kind == kKindStruct) {
    out.kind = KVal::Kind::Map;
    for (const auto& field : def.fields) {
      KVal child;
      if (!readField(bb, schema, field, child, depth + 1, error)) return false;
      out.put(field.name, std::move(child));
    }
    return true;
  }
  out.kind = KVal::Kind::Map;
  while (true) {
    uint32_t id = 0;
    if (!bb.readVarUint(id)) {
      error = "ข้อความ Kiwi จบไม่ครบ";
      return false;
    }
    if (id == 0) return true;
    const Field* field = findField(def, id);
    if (field == nullptr) {
      error = "พบฟิลด์ที่ไม่อยู่ใน schema";
      return false;
    }
    KVal child;
    if (!readField(bb, schema, *field, child, depth + 1, error)) return false;
    out.put(field->name, std::move(child));
  }
}

int messageWithField(const Schema& schema, const char* fieldName) {
  for (size_t i = 0; i < schema.defs.size(); ++i) {
    if (schema.defs[i].kind != kKindMessage) continue;
    for (const auto& field : schema.defs[i].fields) {
      if (field.name == fieldName) return static_cast<int>(i);
    }
  }
  return -1;
}

bool asBool(const KVal* value, bool fallback) {
  if (value == nullptr) return fallback;
  if (value->kind == KVal::Kind::Bool) return value->b;
  if (value->kind == KVal::Kind::Uint) return value->u != 0;
  if (value->kind == KVal::Kind::Int) return value->i != 0;
  return fallback;
}

float asFloat(const KVal* value, float fallback) {
  if (value == nullptr) return fallback;
  if (value->kind == KVal::Kind::Float) return value->f;
  if (value->kind == KVal::Kind::Int) return static_cast<float>(value->i);
  if (value->kind == KVal::Kind::Uint) return static_cast<float>(value->u);
  return fallback;
}

std::string asString(const KVal* value) {
  if (value == nullptr) return {};
  if (value->kind == KVal::Kind::Str) return value->s;
  if (value->kind == KVal::Kind::Uint) return std::to_string(value->u);
  if (value->kind == KVal::Kind::Int) return std::to_string(value->i);
  return {};
}

std::string guidText(const KVal* guid) {
  if (guid == nullptr) return {};
  const KVal* session = guid->find("sessionID");
  if (session == nullptr) session = guid->find("sessionId");
  const KVal* local = guid->find("localID");
  if (local == nullptr) local = guid->find("localId");
  if (session == nullptr || local == nullptr) return {};
  return asString(session) + ":" + asString(local);
}

float component(const KVal* object, const char* name, float fallback) {
  if (object == nullptr) return fallback;
  return asFloat(object->find(name), fallback);
}

Color readColor(const KVal* color) {
  Color out{0.f, 0.f, 0.f, 1.f};
  if (color == nullptr) return out;
  out.r = component(color, "r", 0.f);
  out.g = component(color, "g", 0.f);
  out.b = component(color, "b", 0.f);
  out.a = component(color, "a", 1.f);
  if (out.r > 1.f || out.g > 1.f || out.b > 1.f || out.a > 1.f) {
    out.r /= 255.f;
    out.g /= 255.f;
    out.b /= 255.f;
    out.a = out.a > 1.f ? out.a / 255.f : out.a;
  }
  return out;
}

const KVal* paintColor(const KVal& paint) {
  if (const KVal* color = paint.find("color")) return color;
  const KVal* stops = paint.find("stops");
  if (stops == nullptr) stops = paint.find("gradientStops");
  if (stops != nullptr && stops->kind == KVal::Kind::List && !stops->list.empty()) {
    if (const KVal* color = stops->list.front().find("color")) return color;
  }
  return nullptr;
}

bool paintUsable(const KVal& paint) {
  if (!asBool(paint.find("visible"), true)) return false;
  const std::string type = asString(paint.find("type"));
  if (type == "IMAGE" || type == "VIDEO" || type == "EMOJI") return false;
  return paintColor(paint) != nullptr;
}

Color firstPaint(const KVal* paints, bool& found) {
  found = false;
  Color color{0.f, 0.f, 0.f, 0.f};
  if (paints == nullptr || paints->kind != KVal::Kind::List) return color;
  for (const auto& paint : paints->list) {
    if (!paintUsable(paint)) continue;
    color = readColor(paintColor(paint));
    color.a *= asFloat(paint.find("opacity"), 1.f);
    found = true;
    return color;
  }
  return color;
}

int strokeAlignOf(const KVal& node) {
  const std::string name = asString(node.find("strokeAlign"));
  if (name == "INSIDE") return 0;
  if (name == "OUTSIDE") return 2;
  return 1;
}

float cornerOf(const KVal& node) {
  float radius = asFloat(node.find("cornerRadius"), 0.f);
  const char* corners[] = {"rectangleTopLeftCornerRadius", "rectangleTopRightCornerRadius",
                           "rectangleBottomLeftCornerRadius", "rectangleBottomRightCornerRadius"};
  for (const char* name : corners) radius = std::max(radius, asFloat(node.find(name), 0.f));
  const char* shortCorners[] = {"topLeftRadius", "topRightRadius", "bottomLeftRadius",
                                "bottomRightRadius"};
  for (const char* name : shortCorners) radius = std::max(radius, asFloat(node.find(name), 0.f));
    if (const KVal* radii = node.find("rectangleCornerRadii")) {
    if (radii->kind == KVal::Kind::List) {
      for (const KVal& value : radii->list) radius = std::max(radius, asFloat(&value, 0.f));
    } else if (radii->kind == KVal::Kind::Map) {
      for (const auto& entry : radii->map) radius = std::max(radius, asFloat(&entry.second, 0.f));
    }
  }
  return std::max(0.f, radius);
}

std::vector<std::vector<uint8_t>> readBlobs(const KVal& message) {
  std::vector<std::vector<uint8_t>> blobs;
  const KVal* list = message.find("blobs");
  if (list == nullptr || list->kind != KVal::Kind::List) return blobs;
  blobs.reserve(list->list.size());
  for (const auto& item : list->list) {
    if (item.kind == KVal::Kind::Bytes) {
      blobs.push_back(item.bytes);
      continue;
    }
    const KVal* bytes = item.find("bytes");
    if (bytes != nullptr && bytes->kind == KVal::Kind::Bytes) blobs.push_back(bytes->bytes);
    else blobs.emplace_back();
  }
  return blobs;
}

bool blobIndex(const KVal& value, size_t& index) {
  if (value.kind == KVal::Kind::Uint) {
    index = static_cast<size_t>(value.u);
    return true;
  }
  if (value.kind == KVal::Kind::Int && value.i >= 0) {
    index = static_cast<size_t>(value.i);
    return true;
  }
  return false;
}

const std::vector<uint8_t>* commandsOf(const KVal& geometry,
                                       const std::vector<std::vector<uint8_t>>& blobs) {
  const KVal* blob = geometry.find("commandsBlob");
  if (blob == nullptr) blob = geometry.find("commands");
  if (blob == nullptr) return nullptr;
  if (blob->kind == KVal::Kind::Bytes) return &blob->bytes;
  size_t index = 0;
  if (!blobIndex(*blob, index) || index >= blobs.size()) return nullptr;
  return &blobs[index];
}

SkPathFillType windingOf(const KVal& geometry) {
  const std::string rule = asString(geometry.find("windingRule"));
  if (rule.find("EVENODD") != std::string::npos || rule == "ODD") return SkPathFillType::kEvenOdd;
  return SkPathFillType::kWinding;
}

SkPath pathFromCommands(const std::vector<uint8_t>& bytes, SkPathFillType fill, Color color) {
  SkPath path;
  path.setFillType(fill);
  path.setColor(color.r, color.g, color.b, color.a);
  size_t i = 0;
  while (i < bytes.size()) {
    const uint8_t op = bytes[i++];
    const int count = op == 0 ? 0 : op == 1 || op == 2 ? 2 : op == 3 ? 4 : op == 4 ? 6 : -1;
    if (count < 0 || i + static_cast<size_t>(count) * 4 > bytes.size()) break;
    float v[6]{};
    for (int n = 0; n < count; ++n) {
      std::memcpy(&v[n], bytes.data() + i, 4);
      i += 4;
    }
    if (op == 0) path.close();
    else if (op == 1) path.moveTo(v[0], v[1]);
    else if (op == 2) path.lineTo(v[0], v[1]);
    else if (op == 3) path.quadTo(v[0], v[1], v[2], v[3]);
    else path.cubicTo(v[0], v[1], v[2], v[3], v[4], v[5]);
  }
  return path;
}

bool pathDrawable(const SkPath& path) {
  for (const SkPath::Verb& verb : path.verbs()) {
    if (verb.op == SkPath::Op::Line || verb.op == SkPath::Op::Quad || verb.op == SkPath::Op::Cubic) {
      return true;
    }
  }
  return false;
}

uint32_t readU32At(const std::vector<uint8_t>& bytes, size_t offset) {
  uint32_t value = 0;
  std::memcpy(&value, bytes.data() + offset, 4);
  return value;
}

float readF32At(const std::vector<uint8_t>& bytes, size_t offset) {
  float value = 0.f;
  std::memcpy(&value, bytes.data() + offset, 4);
  return value;
}

struct NetVertex {
  float x = 0.f;
  float y = 0.f;
};

struct NetSegment {
  uint32_t start = 0;
  uint32_t end = 0;
  float tsx = 0.f;
  float tsy = 0.f;
  float tex = 0.f;
  float tey = 0.f;
};

struct NetLoop {
  std::vector<uint32_t> indices;
  std::vector<uint8_t> reversed;
};

struct NetRegion {
  bool nonzero = true;
  uint32_t styleID = 0;
  std::vector<NetLoop> loops;
};

bool parseNetwork(const std::vector<uint8_t>& bytes, std::vector<NetVertex>& vertices,
                  std::vector<NetSegment>& segments, std::vector<NetRegion>& regions) {
  if (bytes.size() < 12) return false;
  const uint32_t vertexCount = readU32At(bytes, 0);
  const uint32_t segmentCount = readU32At(bytes, 4);
  const uint32_t regionCount = readU32At(bytes, 8);
  if (vertexCount == 0 || vertexCount > 200000 || segmentCount > 200000 || regionCount > 200000) {
    return false;
  }
  const size_t verticesEnd = 12 + static_cast<size_t>(vertexCount) * 12;
  const size_t segmentsEnd = verticesEnd + static_cast<size_t>(segmentCount) * 28;
  if (segmentsEnd > bytes.size()) return false;
  vertices.resize(vertexCount);
  size_t offset = 12;
  for (uint32_t i = 0; i < vertexCount; ++i) {
    offset += 4;
    vertices[i].x = readF32At(bytes, offset);
    offset += 4;
    vertices[i].y = readF32At(bytes, offset);
    offset += 4;
  }
  segments.resize(segmentCount);
  for (uint32_t i = 0; i < segmentCount; ++i) {
    offset += 4;
    const uint32_t start = readU32At(bytes, offset);
    offset += 4;
    const float tsx = readF32At(bytes, offset);
    offset += 4;
    const float tsy = readF32At(bytes, offset);
    offset += 4;
    const uint32_t end = readU32At(bytes, offset);
    offset += 4;
    const float tex = readF32At(bytes, offset);
    offset += 4;
    const float tey = readF32At(bytes, offset);
    offset += 4;
    if (start >= vertexCount || end >= vertexCount) return false;
    segments[i] = {start, end, tsx, tsy, tex, tey};
  }
  regions.clear();
  for (uint32_t r = 0; r < regionCount; ++r) {
    if (offset + 8 > bytes.size()) return false;
    const uint32_t packed = readU32At(bytes, offset);
    offset += 4;
    const uint32_t loopCount = readU32At(bytes, offset);
    offset += 4;
    if (loopCount > 100000) return false;
    NetRegion region;
    region.nonzero = (packed & 1u) != 0;
    region.styleID = packed >> 1;
    for (uint32_t loopIndex = 0; loopIndex < loopCount; ++loopIndex) {
      if (offset + 4 > bytes.size()) return false;
      const uint32_t segCount = readU32At(bytes, offset);
      offset += 4;
      if (segCount > 100000 || offset + static_cast<size_t>(segCount) * 4 > bytes.size()) return false;
      NetLoop loop;
      loop.indices.resize(segCount);
      loop.reversed.resize(segCount);
      for (uint32_t s = 0; s < segCount; ++s) {
        const uint32_t raw = readU32At(bytes, offset);
        offset += 4;
        const uint32_t index = raw & 0x7fffffffu;
        if (index >= segmentCount) return false;
        loop.indices[s] = index;
        loop.reversed[s] = (raw & 0x80000000u) != 0 ? 1 : 0;
      }
      region.loops.push_back(std::move(loop));
    }
    regions.push_back(std::move(region));
  }
  return offset == bytes.size() && !segments.empty();
}

void emitSegment(SkPath& path, bool& open, const std::vector<NetVertex>& vertices, const NetSegment& seg,
                 bool reverse, float sx, float sy) {
  const uint32_t from = reverse ? seg.end : seg.start;
  const uint32_t to = reverse ? seg.start : seg.end;
  const float fromDx = reverse ? seg.tex : seg.tsx;
  const float fromDy = reverse ? seg.tey : seg.tsy;
  const float toDx = reverse ? seg.tsx : seg.tex;
  const float toDy = reverse ? seg.tsy : seg.tey;
  const float x0 = vertices[from].x * sx;
  const float y0 = vertices[from].y * sy;
  const float x1 = vertices[to].x * sx;
  const float y1 = vertices[to].y * sy;
  if (!open) {
    path.moveTo(x0, y0);
    open = true;
  }
  const bool straight = std::fabs(fromDx) < 1e-6f && std::fabs(fromDy) < 1e-6f &&
                        std::fabs(toDx) < 1e-6f && std::fabs(toDy) < 1e-6f;
  if (straight) path.lineTo(x1, y1);
  else {
    path.cubicTo((vertices[from].x + fromDx) * sx, (vertices[from].y + fromDy) * sy,
                 (vertices[to].x + toDx) * sx, (vertices[to].y + toDy) * sy, x1, y1);
  }
}

void appendNetworkBytes(const std::vector<uint8_t>& bytes, Color color, float sx, float sy,
                        std::vector<SkPath>& out) {
  std::vector<NetVertex> vertices;
  std::vector<NetSegment> segments;
  std::vector<NetRegion> regions;
  if (!parseNetwork(bytes, vertices, segments, regions)) return;
  if (regions.empty()) {
    SkPath path;
    path.setFillType(SkPathFillType::kWinding);
    path.setColor(color.r, color.g, color.b, color.a);
    bool open = false;
    for (const NetSegment& seg : segments) emitSegment(path, open, vertices, seg, false, sx, sy);
    path.close();
    if (pathDrawable(path)) out.push_back(std::move(path));
    return;
  }
  for (const NetRegion& region : regions) {
    SkPath path;
    path.setFillType(region.nonzero ? SkPathFillType::kWinding : SkPathFillType::kEvenOdd);
    path.setColor(color.r, color.g, color.b, color.a);
    for (const NetLoop& loop : region.loops) {
      bool open = false;
      for (size_t i = 0; i < loop.indices.size(); ++i) {
        emitSegment(path, open, vertices, segments[loop.indices[i]], loop.reversed[i] != 0, sx, sy);
      }
      if (open) path.close();
    }
    if (pathDrawable(path)) out.push_back(std::move(path));
  }
}

const std::vector<uint8_t>* blobAt(const KVal* ref, const std::vector<std::vector<uint8_t>>& blobs) {
  if (ref == nullptr) return nullptr;
  if (ref->kind == KVal::Kind::Bytes) return &ref->bytes;
  size_t index = 0;
  if (!blobIndex(*ref, index) || index >= blobs.size()) return nullptr;
  return &blobs[index];
}

void appendGeometry(const KVal* list, const std::vector<std::vector<uint8_t>>& blobs, Color color,
                    bool stroke, float weight, int align, std::vector<SkPath>& out) {
  if (list == nullptr || list->kind != KVal::Kind::List) return;
  for (const auto& geometry : list->list) {
    const std::vector<uint8_t>* commands = commandsOf(geometry, blobs);
    if (commands == nullptr || commands->empty()) continue;
    const size_t beforeNetwork = out.size();
    appendNetworkBytes(*commands, color, 1.f, 1.f, out);
    if (out.size() > beforeNetwork) {
      if (stroke) {
        for (size_t pathIndex = beforeNetwork; pathIndex < out.size(); ++pathIndex) {
          out[pathIndex].setStrokeWidth(weight);
          out[pathIndex].setStrokeAlign(align);
        }
      }
      continue;
    }
    SkPath path = pathFromCommands(*commands, windingOf(geometry), color);
    if (!pathDrawable(path)) {
      appendNetworkBytes(*commands, color, 1.f, 1.f, out);
      continue;
    }
    if (stroke) {
      path.setStrokeWidth(weight);
      path.setStrokeAlign(align);
    }
    out.push_back(std::move(path));
  }
}

void appendVectorNetwork(const KVal& node, const std::vector<std::vector<uint8_t>>& blobs, Color color,
                         float width, float height, std::vector<SkPath>& out) {
  const KVal* data = node.find("vectorData");
  const KVal* blobRef = data != nullptr ? data->find("vectorNetworkBlob") : nullptr;
  if (blobRef == nullptr) blobRef = node.find("vectorNetworkBlob");
  const std::vector<uint8_t>* bytes = blobAt(blobRef, blobs);
  if (bytes == nullptr) return;
  const KVal* norm = data != nullptr ? data->find("normalizedSize") : nullptr;
  const float nx = component(norm, "x", 0.f);
  const float ny = component(norm, "y", 0.f);
  const float sx = nx > 0.01f && width > 0.f ? width / nx : 1.f;
  const float sy = ny > 0.01f && height > 0.f ? height / ny : 1.f;
  appendNetworkBytes(*bytes, color, sx, sy, out);
}

NodeType typeOf(const std::string& name) {
  if (name == "ELLIPSE") return NodeType::Ellipse;
  if (name == "LINE") return NodeType::Line;
  if (name == "STAR") return NodeType::Star;
  if (name == "REGULAR_POLYGON") return NodeType::Polygon;
  if (name == "TEXT") return NodeType::Text;
  if (name == "SLICE") return NodeType::Slice;
  if (name == "SECTION") return NodeType::Section;
  if (name == "VECTOR" || name == "BOOLEAN_OPERATION") return NodeType::Vector;
  if (name == "IMAGE") return NodeType::Image;
  if (name == "ROUNDED_RECTANGLE" || name == "RECTANGLE") return NodeType::Rect;
  if (name == "GROUP" || name == "INSTANCE" || name == "SYMBOL") return NodeType::Group;
  return NodeType::Frame;
}

bool isPage(const std::string& name) { return name == "DOCUMENT" || name == "CANVAS"; }

void readTransform(const KVal& node, float& x, float& y, Linear2& linear) {
  const KVal* transform = node.find("transform");
  if (transform == nullptr) transform = node.find("relativeTransform");
  if (transform == nullptr) return;
  if (transform->kind == KVal::Kind::List && transform->list.size() >= 6) {
    linear.m00 = asFloat(&transform->list[0], 1.f);
    linear.m01 = asFloat(&transform->list[1], 0.f);
    x = asFloat(&transform->list[2], x);
    linear.m10 = asFloat(&transform->list[3], 0.f);
    linear.m11 = asFloat(&transform->list[4], 1.f);
    y = asFloat(&transform->list[5], y);
    return;
  }
  linear.m00 = component(transform, "m00", 1.f);
  linear.m01 = component(transform, "m01", 0.f);
  linear.m10 = component(transform, "m10", 0.f);
  linear.m11 = component(transform, "m11", 1.f);
  x = component(transform, "m02", x);
  y = component(transform, "m12", y);
}

void pathBounds(const SkPath& path, float& minX, float& minY, float& maxX, float& maxY, bool& any) {
  for (const auto& verb : path.verbs()) {
    const int count = verb.op == SkPath::Op::Line || verb.op == SkPath::Op::Move
                          ? 1
                          : verb.op == SkPath::Op::Quad ? 2 : verb.op == SkPath::Op::Cubic ? 3 : 0;
    for (int i = 0; i < count; ++i) {
      const float px = verb.data[i * 2];
      const float py = verb.data[i * 2 + 1];
      if (!any) {
        minX = maxX = px;
        minY = maxY = py;
        any = true;
      } else {
        minX = std::min(minX, px);
        minY = std::min(minY, py);
        maxX = std::max(maxX, px);
        maxY = std::max(maxY, py);
      }
    }
  }
}

void fitEmptySize(SceneGraph& scene, int id) {
  SceneNode* node = scene.find(id);
  if (node == nullptr) return;
  const std::vector<int> kids = node->children;
  for (int child : kids) fitEmptySize(scene, child);
  if (node->width > 0.f && node->height > 0.f) return;
  bool any = false;
  float minX = 0.f, minY = 0.f, maxX = 0.f, maxY = 0.f;
  for (const SkPath& path : node->fillPaths) pathBounds(path, minX, minY, maxX, maxY, any);
  for (const SkPath& path : node->strokePaths) pathBounds(path, minX, minY, maxX, maxY, any);
  for (int childId : kids) {
    const SceneNode* child = scene.find(childId);
    if (child == nullptr) continue;
    const float x1 = child->x + child->width;
    const float y1 = child->y + child->height;
    if (!any) {
      minX = child->x;
      minY = child->y;
      maxX = x1;
      maxY = y1;
      any = true;
    } else {
      minX = std::min(minX, child->x);
      minY = std::min(minY, child->y);
      maxX = std::max(maxX, x1);
      maxY = std::max(maxY, y1);
    }
  }
  if (!any) return;
  node->width = std::max(1.f, maxX - minX);
  node->height = std::max(1.f, maxY - minY);
}

std::string textOf(const KVal& node) {
  if (const KVal* text = node.find("textData")) {
    const std::string characters = asString(text->find("characters"));
    if (!characters.empty()) return characters;
  }
  return asString(node.find("characters"));
}

float fontSizeOf(const KVal& node) {
  float size = asFloat(node.find("fontSize"), 0.f);
  if (size <= 0.f) {
    if (const KVal* text = node.find("textData")) size = asFloat(text->find("fontSize"), 0.f);
  }
  return size > 0.f ? size : 16.f;
}

}  // namespace

ImportBatch FigmaImporter::importBuffer(const emscripten::val& bytes, SceneGraph& scene) {
  ImportBatch batch;
  if (bytes.isNull() || bytes.isUndefined()) {
    batch.error = "ไม่มี Uint8Array จากคลิปบอร์ด";
    return batch;
  }
  const unsigned length = bytes["byteLength"].as<unsigned>();
  std::vector<uint8_t> data(length);
  if (length > 0) {
    auto view = emscripten::typed_memory_view(length, data.data());
    emscripten::val(view).call<void>("set", bytes);
  }
  return importBytes(data.data(), data.size(), scene);
}

ImportBatch FigmaImporter::importBytes(const uint8_t* data, size_t size, SceneGraph& scene) {
  ImportBatch batch;
  std::vector<std::vector<uint8_t>> chunks;
  if (!splitFigKiwi(data, size, chunks, batch.error)) return batch;

  std::vector<uint8_t> schemaBytes;
  std::vector<uint8_t> messageBytes;
  if (!decompressChunk(chunks[0].data(), chunks[0].size(), schemaBytes, batch.error)) return batch;
  if (!decompressChunk(chunks[1].data(), chunks[1].size(), messageBytes, batch.error)) return batch;

  kiwi::ByteBuffer schemaBuffer(schemaBytes.data(), schemaBytes.size());
  Schema schema;
  if (!parseSchema(schemaBuffer, schema, batch.error)) return batch;

  const int messageDef = messageWithField(schema, "nodeChanges");
  if (messageDef < 0) {
    batch.error = "schema ไม่มีฟิลด์ nodeChanges";
    return batch;
  }
  kiwi::ByteBuffer messageBuffer(messageBytes.data(), messageBytes.size());
  KVal message;
  if (!readOne(messageBuffer, schema, messageDef, message, 0, batch.error)) return batch;

  const KVal* changes = message.find("nodeChanges");
  if (changes == nullptr || changes->kind != KVal::Kind::List || changes->list.empty()) {
    batch.error = "ไม่พบ nodeChanges";
    return batch;
  }
  const auto blobs = readBlobs(message);

  std::vector<RawNode> nodes;
  std::unordered_map<std::string, size_t> indexByGuid;
  int order = 0;
  for (const auto& change : changes->list) {
    RawNode raw;
    raw.guid = guidText(change.find("guid"));
    if (raw.guid.empty() || raw.guid == "0:0") continue;
    raw.order = order++;
    if (const KVal* parent = change.find("parentIndex")) {
      raw.parent = guidText(parent->find("guid"));
      raw.position = asString(parent->find("position"));
    }
    raw.data = change;
    const auto found = indexByGuid.find(raw.guid);
    if (found == indexByGuid.end()) {
      indexByGuid.emplace(raw.guid, nodes.size());
      nodes.push_back(std::move(raw));
    } else {
      nodes[found->second] = std::move(raw);
    }
  }

  std::unordered_map<std::string, std::vector<size_t>> children;
  std::vector<size_t> roots;
  for (size_t i = 0; i < nodes.size(); ++i) {
    const std::string kind = asString(nodes[i].data.find("type"));
    if (isPage(kind)) continue;
    const auto parent = indexByGuid.find(nodes[i].parent);
    const bool parentInPaste = parent != indexByGuid.end();
    const bool parentIsPage =
        parentInPaste && isPage(asString(nodes[parent->second].data.find("type")));
    if (parentInPaste && !parentIsPage && nodes[i].parent != nodes[i].guid) children[nodes[i].parent].push_back(i);
    else roots.push_back(i);
  }
  auto byPosition = [&](size_t a, size_t b) {
    if (nodes[a].position != nodes[b].position) return nodes[a].position < nodes[b].position;
    return nodes[a].order < nodes[b].order;
  };
  for (auto& entry : children) {
    std::sort(entry.second.begin(), entry.second.end(), byPosition);
  }
  std::sort(roots.begin(), roots.end(), byPosition);

  const auto addTree = [&](auto&& self, size_t index, int parentId) -> int {
    const RawNode& raw = nodes[index];
    const KVal& data = raw.data;
    std::string kind = asString(data.find("type"));
    if (kind.empty()) kind = "FRAME";
    float x = 0.f;
    float y = 0.f;
    Linear2 linear;
    readTransform(data, x, y, linear);
    const KVal* size = data.find("size");
    float width = component(size, "x", 0.f);
    float height = component(size, "y", 0.f);
    bool hasFill = false;
    Color fill = firstPaint(data.find("fillPaints"), hasFill);
    const float opacity = asFloat(data.find("opacity"), 1.f);
    fill.a *= opacity;
    if (!hasFill) fill = Color{0.f, 0.f, 0.f, 0.f};
    bool hasStroke = false;
    Color stroke = firstPaint(data.find("strokePaints"), hasStroke);
    stroke.a *= opacity;
    const float weight = std::max(0.f, asFloat(data.find("strokeWeight"), 0.f));
    const int align = strokeAlignOf(data);
    const std::string characters = textOf(data);
    const float fontSize = fontSizeOf(data);
    NodeType type = typeOf(kind);
    if (type == NodeType::Text && width <= 0.f) {
      width = std::max(32.f, fontSize * 0.6f * static_cast<float>(std::max<size_t>(1, characters.size())));
      height = std::max(height, fontSize * 1.25f);
    }
    std::string name = asString(data.find("name"));
    if (name.empty()) name = characters.empty() ? kind : characters.substr(0, 80);
    const int id = scene.addNode(parentId, type, std::move(name), x, y, std::max(0.f, width),
                                  std::max(0.f, height), fill);
    SceneNode* node = scene.find(id);
    node->visible = asBool(data.find("visible"), true);
    node->linear = linear;
    node->cornerRadius = cornerOf(data);
    node->strokeWeight = hasStroke ? weight : 0.f;
    node->strokeAlign = align;
    node->strokeColor = hasStroke ? stroke : Color{0.f, 0.f, 0.f, 0.f};
    node->characters = characters;
    node->fontSize = fontSize;
    const std::string textAlign = asString(data.find("textAlignHorizontal"));
    if (textAlign == "CENTER") node->textAlign = 1;
    else if (textAlign == "RIGHT") node->textAlign = 2;
    node->hasFill = hasFill || type == NodeType::Text;
    node->hasStroke = hasStroke && weight > 0.f;
    if (type == NodeType::Text && !hasFill) node->color = Color{0.f, 0.f, 0.f, opacity};
    if (const KVal* clips = data.find("clipsContent")) {
      node->clipsContent = asBool(clips, false);
    } else if (type == NodeType::Frame) {
      node->clipsContent = !asBool(data.find("frameMaskDisabled"), false);
    }
    if (!hasFill && !(hasStroke && weight > 0.f)) node->clipsContent = false;
    appendGeometry(data.find("fillGeometry"), blobs, fill, false, 0.f, align, node->fillPaths);
    appendGeometry(data.find("strokeGeometry"), blobs, stroke, true, weight, align, node->strokePaths);
    if (node->fillPaths.empty() && type != NodeType::Text && type != NodeType::Ellipse) {
      appendVectorNetwork(data, blobs, fill, node->width, node->height, node->fillPaths);
    }
    if (node->strokePaths.empty() && hasStroke && weight > 0.f && !node->fillPaths.empty()) {
      node->strokePaths = node->fillPaths;
      for (SkPath& path : node->strokePaths) {
        path.setColor(stroke.r, stroke.g, stroke.b, stroke.a);
        path.setStrokeWidth(weight);
        path.setStrokeAlign(align);
      }
    }
    batch.added += 1;
    const auto kids = children.find(raw.guid);
    if (kids != children.end()) {
      for (size_t child : kids->second) self(self, child, id);
    }
    return id;
  };

  for (size_t root : roots) batch.roots.push_back(addTree(addTree, root, scene.rootId()));
  for (int root : batch.roots) fitEmptySize(scene, root);
  if (batch.added == 0) batch.error = "ไม่พบเลเยอร์ในคลิปบอร์ด";
  return batch;
}

}  // namespace figma
