#pragma once

#include <cstdint>
#include <vector>

namespace figma {

// Same verbs as Skia's SkPath: moveTo, lineTo, quadTo, cubicTo, close,
// and a fill type of winding (nonzero) or even-odd.
// This build stores the verbs and fills them with a stencil. Skia is not
// linked into the WASM module; a later SkCanvas::drawPath can consume the
// same verb list without changing the importer.
enum class SkPathFillType { kWinding, kEvenOdd };

class SkPath {
 public:
  enum class Op : uint8_t { Move, Line, Quad, Cubic, Close };

  struct Verb {
    Op op = Op::Close;
    float data[6]{};
  };

  void moveTo(float x, float y) { push(Op::Move, x, y, 0, 0, 0, 0); }
  void lineTo(float x, float y) { push(Op::Line, x, y, 0, 0, 0, 0); }
  void quadTo(float x1, float y1, float x2, float y2) { push(Op::Quad, x1, y1, x2, y2, 0, 0); }
  void cubicTo(float x1, float y1, float x2, float y2, float x3, float y3) {
    push(Op::Cubic, x1, y1, x2, y2, x3, y3);
  }
  void close() { push(Op::Close, 0, 0, 0, 0, 0, 0); }

  void setFillType(SkPathFillType type) { fill_ = type; }
  SkPathFillType getFillType() const { return fill_; }

  void setColor(float r, float g, float b, float a) {
    r_ = r;
    g_ = g;
    b_ = b;
    a_ = a;
  }
  float red() const { return r_; }
  float green() const { return g_; }
  float blue() const { return b_; }
  float alpha() const { return a_; }

  void setStrokeWidth(float width) { strokeWidth_ = width; }
  float strokeWidth() const { return strokeWidth_; }
  void setStrokeAlign(int align) { align_ = align; }
  int strokeAlign() const { return align_; }

  const std::vector<Verb>& verbs() const { return verbs_; }
  bool empty() const { return verbs_.empty(); }

 private:
  void push(Op op, float a, float b, float c, float d, float e, float f) {
    Verb verb;
    verb.op = op;
    verb.data[0] = a;
    verb.data[1] = b;
    verb.data[2] = c;
    verb.data[3] = d;
    verb.data[4] = e;
    verb.data[5] = f;
    verbs_.push_back(verb);
  }

  std::vector<Verb> verbs_;
  SkPathFillType fill_ = SkPathFillType::kWinding;
  float r_ = 0.f;
  float g_ = 0.f;
  float b_ = 0.f;
  float a_ = 1.f;
  float strokeWidth_ = 0.f;
  int align_ = 1;
};

}  // namespace figma
