#include "FigmaClipboardImporter.hpp"

#include <zlib.h>

#include <algorithm>
#include <array>
#include <cstring>
#include <map>
#include <stdexcept>
#include <utility>
#include <variant>
#include <vector>

namespace figma {
namespace {

constexpr uint8_t kZstdMagic[4] = {0x28, 0xb5, 0x2f, 0xfd};

enum class Primitive : int32_t {
  Bool = -1,
  Byte = -2,
  Int = -3,
  Uint = -4,
  Float = -5,
  String = -6,
  Int64 = -7,
  Uint64 = -8,
};

enum class Kind : uint8_t { Enum = 0, Struct = 1, Message = 2 };

struct Field {
  std::string name;
  int32_t type = 0;
  bool isArray = false;
  uint32_t value = 0;
};

struct Definition {
  std::string name;
  Kind kind = Kind::Struct;
  std::vector<Field> fields;
};

struct KiwiValue {
  struct Bytes {
    std::vector<uint8_t> data;
  };
  using Object = std::map<std::string, KiwiValue>;
  using Array = std::vector<KiwiValue>;
  using Storage = std::variant<std::monostate, bool, int64_t, double, std::string, Bytes, Array, Object>;

  Storage data;

  bool isObject() const { return std::holds_alternative<Object>(data); }
  bool isArray() const { return std::holds_alternative<Array>(data); }
  const Object* object() const { return std::get_if<Object>(&data); }
  const Array* array() const { return std::get_if<Array>(&data); }
  const KiwiValue* field(const char* name) const {
    const Object* fields = object();
    if (!fields) return nullptr;
    const auto found = fields->find(name);
    return found == fields->end() ? nullptr : &found->second;
  }
};

class Cursor {
 public:
  explicit Cursor(std::span<const uint8_t> bytes) : bytes_(bytes) {}

  uint8_t readByte() {
    if (index_ >= bytes_.size()) throw std::runtime_error("kiwi: อ่านเกินท้ายบัฟเฟอร์");
    return bytes_[index_++];
  }

  uint32_t readVarUint() {
    uint32_t result = 0;
    for (int shift = 0; shift <= 28; shift += 7) {
      const uint8_t byte = readByte();
      result |= uint32_t(byte & 0x7f) << shift;
      if ((byte & 0x80) == 0) return result;
    }
    throw std::runtime_error("kiwi: varuint ยาวเกิน");
  }

  int32_t readVarInt() {
    const uint32_t value = readVarUint();
    return (value & 1u) ? ~int32_t(value >> 1) : int32_t(value >> 1);
  }

  uint64_t readVarUint64() {
    uint64_t result = 0;
    int shift = 0;
    while (true) {
      const uint8_t byte = readByte();
      if ((byte & 0x80) == 0 || shift >= 56) {
        result |= uint64_t(byte) << shift;
        return result;
      }
      result |= uint64_t(byte & 0x7f) << shift;
      shift += 7;
    }
  }

  int64_t readVarInt64() {
    const uint64_t value = readVarUint64();
    return (value & 1u) ? ~int64_t(value >> 1) : int64_t(value >> 1);
  }

  // รูปแบบ float ของ kiwi: 0 คือศูนย์ นอกนั้นหมุน exponent กลับเข้า IEEE-754
  float readVarFloat() {
    const uint8_t first = readByte();
    if (first == 0) return 0.f;
    if (index_ + 3 > bytes_.size()) throw std::runtime_error("kiwi: float ไม่ครบ 4 ไบต์");
    uint32_t bits = uint32_t(first) | (uint32_t(bytes_[index_]) << 8) | (uint32_t(bytes_[index_ + 1]) << 16) |
                    (uint32_t(bytes_[index_ + 2]) << 24);
    index_ += 3;
    bits = (bits << 23) | (bits >> 9);
    float value = 0.f;
    std::memcpy(&value, &bits, sizeof(value));
    return value;
  }

  std::string readString() {
    std::string value;
    while (true) {
      const uint8_t byte = readByte();
      if (byte == 0) return value;
      value.push_back(static_cast<char>(byte));
    }
  }

  std::vector<uint8_t> readBytes(uint32_t count) {
    if (index_ + count > bytes_.size()) throw std::runtime_error("kiwi: byte array เกินบัฟเฟอร์");
    std::vector<uint8_t> value(bytes_.begin() + static_cast<std::ptrdiff_t>(index_),
                               bytes_.begin() + static_cast<std::ptrdiff_t>(index_ + count));
    index_ += count;
    return value;
  }

 private:
  std::span<const uint8_t> bytes_;
  size_t index_ = 0;
};

std::vector<uint8_t> inflateRaw(std::span<const uint8_t> input) {
  if (input.size() >= 4 && std::memcmp(input.data(), kZstdMagic, 4) == 0) {
    throw std::runtime_error("chunk เป็น zstd ไม่ใช่ raw deflate ต้องคลายด้วย zstd ก่อนส่งเข้า importer");
  }

  z_stream stream{};
  stream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(input.data()));
  stream.avail_in = static_cast<uInt>(input.size());
  if (inflateInit2(&stream, -MAX_WBITS) != Z_OK) {
    throw std::runtime_error("zlib: inflateInit2 ล้มเหลว");
  }
  struct InflateEnd {
    z_stream* stream;
    ~InflateEnd() { inflateEnd(stream); }
  } guard{&stream};

  std::vector<uint8_t> output;
  std::array<uint8_t, 1 << 15> block{};
  int status = Z_OK;
  while (status != Z_STREAM_END) {
    stream.next_out = block.data();
    stream.avail_out = static_cast<uInt>(block.size());
    status = inflate(&stream, Z_NO_FLUSH);
    if (status != Z_OK && status != Z_STREAM_END) {
      throw std::runtime_error(stream.msg ? stream.msg : "zlib: inflate ล้มเหลว");
    }
    const size_t produced = block.size() - stream.avail_out;
    output.insert(output.end(), block.begin(), block.begin() + static_cast<std::ptrdiff_t>(produced));
  }
  return output;
}

struct Archive {
  uint32_t version = 0;
  std::vector<std::vector<uint8_t>> chunks;
};

Archive parseArchive(std::span<const uint8_t> bytes) {
  if (bytes.size() < 12 || std::memcmp(bytes.data(), "fig-kiwi", 8) != 0) {
    throw std::runtime_error("header ไม่ใช่ fig-kiwi");
  }
  Archive archive;
  std::memcpy(&archive.version, bytes.data() + 8, sizeof(archive.version));
  size_t offset = 12;
  while (offset + 4 <= bytes.size()) {
    uint32_t size = 0;
    std::memcpy(&size, bytes.data() + offset, sizeof(size));
    offset += 4;
    if (offset + size > bytes.size()) throw std::runtime_error("chunk ยาวเกินไฟล์");
    archive.chunks.emplace_back(bytes.begin() + static_cast<std::ptrdiff_t>(offset),
                                bytes.begin() + static_cast<std::ptrdiff_t>(offset + size));
    offset += size;
  }
  if (archive.chunks.size() < 2) throw std::runtime_error("archive ไม่มี schema และ message");
  return archive;
}

std::vector<Definition> decodeSchema(std::span<const uint8_t> bytes) {
  Cursor cursor(bytes);
  const uint32_t count = cursor.readVarUint();
  std::vector<Definition> definitions(count);
  for (uint32_t index = 0; index < count; ++index) {
    Definition& definition = definitions[index];
    definition.name = cursor.readString();
    const uint8_t kind = cursor.readByte();
    if (kind > static_cast<uint8_t>(Kind::Message)) throw std::runtime_error("kiwi: kind ของ schema ไม่รู้จัก");
    definition.kind = static_cast<Kind>(kind);
    const uint32_t fieldCount = cursor.readVarUint();
    definition.fields.resize(fieldCount);
    for (Field& field : definition.fields) {
      field.name = cursor.readString();
      field.type = cursor.readVarInt();
      field.isArray = (cursor.readByte() & 1) != 0;
      field.value = cursor.readVarUint();
      if (field.type < static_cast<int32_t>(Primitive::Uint64) ||
          (field.type >= 0 && static_cast<uint32_t>(field.type) >= count)) {
        throw std::runtime_error("kiwi: type ใน schema ชี้ผิด");
      }
    }
  }
  return definitions;
}

KiwiValue decodeDefinition(Cursor& cursor, const std::vector<Definition>& definitions, uint32_t index);

KiwiValue decodeFieldValue(Cursor& cursor, const std::vector<Definition>& definitions, const Field& field) {
  if (field.type >= 0) return decodeDefinition(cursor, definitions, static_cast<uint32_t>(field.type));

  switch (static_cast<Primitive>(field.type)) {
    case Primitive::Bool:
      return KiwiValue{cursor.readByte() != 0};
    case Primitive::Byte:
      return KiwiValue{int64_t(cursor.readByte())};
    case Primitive::Int:
      return KiwiValue{int64_t(cursor.readVarInt())};
    case Primitive::Uint:
      return KiwiValue{int64_t(cursor.readVarUint())};
    case Primitive::Float:
      return KiwiValue{double(cursor.readVarFloat())};
    case Primitive::String:
      return KiwiValue{cursor.readString()};
    case Primitive::Int64:
      return KiwiValue{cursor.readVarInt64()};
    case Primitive::Uint64:
      return KiwiValue{int64_t(cursor.readVarUint64())};
  }
  throw std::runtime_error("kiwi: primitive ไม่รู้จัก");
}

KiwiValue decodeOne(Cursor& cursor, const std::vector<Definition>& definitions, const Field& field) {
  // byte[] ของ kiwi คือความยาวตามด้วยไบต์ดิบ ไม่ได้ห่อทีละตัว
  if (field.isArray && field.type == static_cast<int32_t>(Primitive::Byte)) {
    return KiwiValue{KiwiValue::Bytes{cursor.readBytes(cursor.readVarUint())}};
  }
  if (!field.isArray) return decodeFieldValue(cursor, definitions, field);

  const uint32_t count = cursor.readVarUint();
  KiwiValue::Array values;
  values.reserve(count);
  for (uint32_t index = 0; index < count; ++index) values.push_back(decodeFieldValue(cursor, definitions, field));
  return KiwiValue{std::move(values)};
}

KiwiValue decodeDefinition(Cursor& cursor, const std::vector<Definition>& definitions, uint32_t index) {
  if (index >= definitions.size()) throw std::runtime_error("kiwi: definition ชี้เกิน");
  const Definition& definition = definitions[index];

  if (definition.kind == Kind::Enum) {
    const uint32_t discriminant = cursor.readVarUint();
    for (const Field& field : definition.fields) {
      if (field.value == discriminant) return KiwiValue{field.name};
    }
    return KiwiValue{std::to_string(discriminant)};
  }

  KiwiValue::Object object;
  if (definition.kind == Kind::Struct) {
    for (const Field& field : definition.fields) object.emplace(field.name, decodeOne(cursor, definitions, field));
    return KiwiValue{std::move(object)};
  }

  while (true) {
    const uint32_t id = cursor.readVarUint();
    if (id == 0) return KiwiValue{std::move(object)};
    const auto found = std::find_if(definition.fields.begin(), definition.fields.end(),
                                    [id](const Field& field) { return field.value == id; });
    if (found == definition.fields.end()) throw std::runtime_error("kiwi: field id " + std::to_string(id) + " ไม่อยู่ใน schema");
    object.insert_or_assign(found->name, decodeOne(cursor, definitions, *found));
  }
}

const Definition* rootMessage(const std::vector<Definition>& definitions) {
  const Definition* fallback = nullptr;
  for (const Definition& definition : definitions) {
    if (definition.kind != Kind::Message) continue;
    fallback = &definition;
    if (definition.name == "Message") return &definition;
  }
  return fallback;
}

double numberOf(const KiwiValue* value, double fallback = 0.0) {
  if (!value) return fallback;
  if (const auto* integer = std::get_if<int64_t>(&value->data)) return static_cast<double>(*integer);
  if (const auto* real = std::get_if<double>(&value->data)) return *real;
  return fallback;
}

std::string stringOf(const KiwiValue* value) {
  if (!value) return {};
  if (const auto* text = std::get_if<std::string>(&value->data)) return *text;
  return {};
}

Guid guidOf(const KiwiValue* value) {
  Guid guid;
  if (!value) return guid;
  guid.sessionId = static_cast<uint32_t>(numberOf(value->field("sessionID")));
  guid.localId = static_cast<uint32_t>(numberOf(value->field("localID")));
  return guid;
}

std::string guidKey(Guid guid) { return std::to_string(guid.sessionId) + ":" + std::to_string(guid.localId); }

SkColor4f colorOf(const KiwiValue* paint) {
  const KiwiValue* color = paint ? paint->field("color") : nullptr;
  if (!color) color = paint ? paint->field("stops") : nullptr;
  const double opacity = numberOf(paint ? paint->field("opacity") : nullptr, 1.0);
  const float red = static_cast<float>(numberOf(color ? color->field("r") : nullptr));
  const float green = static_cast<float>(numberOf(color ? color->field("g") : nullptr));
  const float blue = static_cast<float>(numberOf(color ? color->field("b") : nullptr));
  const float alpha = static_cast<float>(numberOf(color ? color->field("a") : nullptr, 1.0) * opacity);
  return SkColor4f{red, green, blue, alpha};
}

std::vector<SkPaint> paintsOf(const KiwiValue* list, bool stroke, float strokeWeight) {
  std::vector<SkPaint> paints;
  const auto* values = list ? list->array() : nullptr;
  if (!values) return paints;
  for (const KiwiValue& entry : *values) {
    if (const KiwiValue* visible = entry.field("visible"); visible && std::holds_alternative<bool>(visible->data) &&
                                                                  !std::get<bool>(visible->data)) {
      continue;
    }
    if (!entry.field("color")) continue;
    SkPaint paint;
    paint.setAntiAlias(true);
    paint.setColor4f(colorOf(&entry), nullptr);
    if (stroke) {
      paint.setStyle(SkPaint::kStroke_Style);
      paint.setStrokeWidth(strokeWeight);
    } else {
      paint.setStyle(SkPaint::kFill_Style);
    }
    paints.push_back(paint);
  }
  return paints;
}

StrokeAlign alignOf(std::string_view name) {
  if (name == "INSIDE") return StrokeAlign::Inside;
  if (name == "OUTSIDE") return StrokeAlign::Outside;
  return StrokeAlign::Center;
}

std::span<const uint8_t> blobBytes(const KiwiValue& blob) {
  if (const auto* bytes = std::get_if<KiwiValue::Bytes>(&blob.data)) return bytes->data;
  if (const KiwiValue* nested = blob.field("bytes")) {
    if (const auto* bytes = std::get_if<KiwiValue::Bytes>(&nested->data)) return bytes->data;
  }
  return {};
}

std::vector<SkPath> geometryOf(const KiwiValue* list, const std::vector<KiwiValue>& blobs) {
  std::vector<SkPath> paths;
  const auto* entries = list ? list->array() : nullptr;
  if (!entries) return paths;
  for (const KiwiValue& entry : *entries) {
    const int64_t index = static_cast<int64_t>(numberOf(entry.field("commandsBlob"), -1.0));
    if (index < 0 || static_cast<size_t>(index) >= blobs.size()) continue;
    const auto bytes = blobBytes(blobs[static_cast<size_t>(index)]);
    if (bytes.empty()) continue;
    paths.push_back(FigmaClipboardImporter::buildSkPathFromBlob(bytes, stringOf(entry.field("windingRule"))));
  }
  return paths;
}

std::shared_ptr<SceneNode> nodeFromChange(const KiwiValue& change, const std::vector<KiwiValue>& blobs) {
  auto node = std::make_shared<SceneNode>();
  node->guid = guidOf(change.field("guid"));
  node->name = stringOf(change.field("name"));
  node->type = stringOf(change.field("type"));
  node->opacity = static_cast<float>(numberOf(change.field("opacity"), 1.0));
  node->cornerRadius = static_cast<float>(numberOf(change.field("cornerRadius")));
  node->fontSize = static_cast<float>(numberOf(change.field("fontSize")));
  node->strokeWeight = static_cast<float>(numberOf(change.field("strokeWeight")));
  node->strokeAlign = alignOf(stringOf(change.field("strokeAlign")));
  if (const KiwiValue* size = change.field("size")) {
    node->width = static_cast<float>(numberOf(size->field("x")));
    node->height = static_cast<float>(numberOf(size->field("y")));
  }
  if (const KiwiValue* matrix = change.field("transform")) {
    node->transform.setAll(static_cast<SkScalar>(numberOf(matrix->field("m00"), 1.0)),
                           static_cast<SkScalar>(numberOf(matrix->field("m01"))),
                           static_cast<SkScalar>(numberOf(matrix->field("m02"))),
                           static_cast<SkScalar>(numberOf(matrix->field("m10"))),
                           static_cast<SkScalar>(numberOf(matrix->field("m11"), 1.0)),
                           static_cast<SkScalar>(numberOf(matrix->field("m12"))),
                           0, 0, 1);
  }
  if (const KiwiValue* text = change.field("textData")) node->characters = stringOf(text->field("characters"));
  node->fillPaints = paintsOf(change.field("fillPaints"), false, 0.f);
  node->strokePaints = paintsOf(change.field("strokePaints"), true, node->strokeWeight);
  node->fillGeometry = geometryOf(change.field("fillGeometry"), blobs);
  node->strokeGeometry = geometryOf(change.field("strokeGeometry"), blobs);
  return node;
}

std::shared_ptr<SceneNode> buildSceneTree(const KiwiValue& message) {
  const auto* changes = message.field("nodeChanges") ? message.field("nodeChanges")->array() : nullptr;
  const auto* blobs = message.field("blobs") ? message.field("blobs")->array() : nullptr;
  const std::vector<KiwiValue> noBlobs;
  const std::vector<KiwiValue>& blobList = blobs ? *blobs : noBlobs;

  struct Pending {
    std::shared_ptr<SceneNode> node;
    Guid parent;
    std::string position;
  };
  std::vector<Pending> pending;
  std::map<std::string, size_t> order;
  if (!changes) throw std::runtime_error("message ไม่มี nodeChanges");

  for (const KiwiValue& change : *changes) {
    if (stringOf(change.field("phase")) == "REMOVED") continue;
    if (stringOf(change.field("type")).empty()) continue;
    Pending item;
    item.node = nodeFromChange(change, blobList);
    if (const KiwiValue* parent = change.field("parentIndex")) {
      item.parent = guidOf(parent->field("guid"));
      item.position = stringOf(parent->field("position"));
    }
    order.emplace(guidKey(item.node->guid), pending.size());
    pending.push_back(std::move(item));
  }

  std::vector<std::shared_ptr<SceneNode>> roots;
  for (Pending& item : pending) {
    const auto parent = order.find(guidKey(item.parent));
    if (!item.parent.valid() || parent == order.end()) {
      roots.push_back(item.node);
      continue;
    }
    pending[parent->second].node->children.push_back(item.node);
  }

  const auto byPosition = [&](const std::shared_ptr<SceneNode>& left, const std::shared_ptr<SceneNode>& right) {
    const auto leftIndex = order[guidKey(left->guid)];
    const auto rightIndex = order[guidKey(right->guid)];
    return pending[leftIndex].position < pending[rightIndex].position;
  };
  for (Pending& item : pending) std::sort(item.node->children.begin(), item.node->children.end(), byPosition);
  std::sort(roots.begin(), roots.end(), byPosition);

  if (roots.empty()) throw std::runtime_error("ไม่มีเลเยอร์ที่ประกอบต้นไม้ได้");
  if (roots.size() == 1) return roots[0];

  auto clipboard = std::make_shared<SceneNode>();
  clipboard->name = "Clipboard";
  clipboard->type = "GROUP";
  clipboard->children = std::move(roots);
  return clipboard;
}

}  // namespace

SkPath FigmaClipboardImporter::buildSkPathFromBlob(std::span<const uint8_t> blob, std::string_view windingRule) {
  SkPath path;
  path.setFillType(windingRule == "EVENODD" || windingRule == "ODD" || windingRule == "evenodd"
                       ? SkPathFillType::kEvenOdd
                       : SkPathFillType::kWinding);

  size_t index = 0;
  auto readFloat = [&]() {
    if (index + 4 > blob.size()) throw std::runtime_error("path: float32 ไม่ครบ");
    float value = 0.f;
    std::memcpy(&value, blob.data() + index, sizeof(value));
    index += 4;
    return value;
  };

  while (index < blob.size()) {
    const uint8_t command = blob[index++];
    if (command == 0) {
      path.close();
      continue;
    }
    const int count = command == 1 || command == 2 ? 2 : command == 3 ? 4 : command == 4 ? 6 : 0;
    if (count == 0) break;
    float value[6] = {};
    for (int slot = 0; slot < count; ++slot) value[slot] = readFloat();
    if (command == 1) path.moveTo(value[0], value[1]);
    else if (command == 2) path.lineTo(value[0], value[1]);
    else if (command == 3) path.quadTo(value[0], value[1], value[2], value[3]);
    else path.cubicTo(value[0], value[1], value[2], value[3], value[4], value[5]);
  }
  return path;
}

std::shared_ptr<SceneNode> FigmaClipboardImporter::importFromBuffer(const std::vector<uint8_t>& bytes) {
  return importFromBuffer(std::span<const uint8_t>(bytes));
}

std::shared_ptr<SceneNode> FigmaClipboardImporter::importFromBuffer(std::span<const uint8_t> bytes) {
  const Archive archive = parseArchive(bytes);
  const std::vector<uint8_t> schemaBytes = inflateRaw(archive.chunks[0]);
  const std::vector<uint8_t> messageBytes = inflateRaw(archive.chunks[1]);
  const std::vector<Definition> definitions = decodeSchema(schemaBytes);
  const Definition* root = rootMessage(definitions);
  if (!root) throw std::runtime_error("schema ไม่มี message");

  Cursor cursor(messageBytes);
  const uint32_t rootIndex = static_cast<uint32_t>(root - definitions.data());
  return buildSceneTree(decodeDefinition(cursor, definitions, rootIndex));
}

}  // namespace figma
