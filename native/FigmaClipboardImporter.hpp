#pragma once

#include <cstdint>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "include/core/SkColor.h"
#include "include/core/SkMatrix.h"
#include "include/core/SkPaint.h"
#include "include/core/SkPath.h"

// โมดูลถอดคลิปบอร์ด Figma (ไฟล์ fig-kiwi) เป็นต้นไม้เลเยอร์สำหรับวาดด้วย Skia
namespace figma {

struct Guid {
  uint32_t sessionId = 0;
  uint32_t localId = 0;

  bool valid() const { return sessionId != 0 || localId != 0; }
};

enum class StrokeAlign { Inside, Center, Outside };

// เลเยอร์หนึ่งชั้น พร้อมลูกที่เรียงตาม parentIndex.position แล้ว
struct SceneNode {
  Guid guid;
  std::string name;
  std::string type;
  SkMatrix transform = SkMatrix::I();
  float width = 0.f;
  float height = 0.f;
  float cornerRadius = 0.f;
  float opacity = 1.f;
  float fontSize = 0.f;
  float strokeWeight = 0.f;
  StrokeAlign strokeAlign = StrokeAlign::Center;
  std::string characters;
  std::vector<SkPaint> fillPaints;
  std::vector<SkPaint> strokePaints;
  std::vector<SkPath> fillGeometry;
  std::vector<SkPath> strokeGeometry;
  std::vector<std::shared_ptr<SceneNode>> children;
};

class FigmaClipboardImporter {
 public:
  // รับก้อนไบต์ที่ถอด base64 จากคลิปบอร์ดแล้ว คืนรากของต้นไม้
  // ถ้ามีหลายราก จะหุ้มด้วยกรุ๊ปชื่อ "Clipboard"
  static std::shared_ptr<SceneNode> importFromBuffer(const std::vector<uint8_t>& bytes);
  static std::shared_ptr<SceneNode> importFromBuffer(std::span<const uint8_t> bytes);

  // commandsBlob เป็นสตรีมคำสั่ง ไม่ใช่ float แบบ varfloat ของ Kiwi
  // 0=close 1=moveTo 2=lineTo 3=quadTo 4=cubicTo ตามด้วย float32 little-endian
  static SkPath buildSkPathFromBlob(std::span<const uint8_t> blob, std::string_view windingRule);
};

}  // namespace figma
