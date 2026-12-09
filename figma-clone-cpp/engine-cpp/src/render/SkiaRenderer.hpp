#pragma once

#include "core/Node.hpp"

#include <memory>
#include <string>
#include <vector>

namespace figma {

// Phase 1 draws with WebGL2 (GLES3) inside the WASM module.
// SkPath verbs are filled here with a stencil. Linking Skia later replaces GlState.
class SkiaRenderer {
 public:
  SkiaRenderer();
  ~SkiaRenderer();

  SkiaRenderer(const SkiaRenderer&) = delete;
  SkiaRenderer& operator=(const SkiaRenderer&) = delete;

  bool init(const std::string& canvasSelector);
  void resize(int cssWidth, int cssHeight, float devicePixelRatio);
  void beginFrame(float panX, float panY, float zoom);
  void drawShape(int kind, float x, float y, float width, float height, float r, float g, float b,
                 float a, bool selected, bool hairline, float m00 = 1.f, float m01 = 0.f,
                 float m10 = 0.f, float m11 = 1.f, float radius = 0.f, float contentStroke = 0.f);
  void drawPaths(const std::vector<SkPath>& paths, Vec2 origin, Linear2 linear, bool stroke);
  void drawText(const std::string& utf8, float fontSize, float maxWidth, int align, Vec2 origin,
                Linear2 linear, Color color);
  void pushClip(float x, float y, float width, float height, float m00, float m01, float m10,
                float m11);
  void popClip();

 private:
  struct GlState;
  std::unique_ptr<GlState> gl_;
  bool prepareFont();
  const void* bakeGlyph(int codepoint);
};

}  // namespace figma
