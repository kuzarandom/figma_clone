#pragma once

#include <memory>
#include <string>

namespace figma {

// Phase 1 draws with WebGL2 (GLES3) inside the WASM module.
// Skia / CanvasKit replaces GlState later without changing CanvasEngine.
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
                 float a, bool selected, bool hairline);

 private:
  struct GlState;
  std::unique_ptr<GlState> gl_;
};

}  // namespace figma
