#include "core/CanvasEngine.hpp"

#include <emscripten/bind.h>

int main() { return 0; }

EMSCRIPTEN_BINDINGS(figma_engine) {
  using namespace emscripten;
  class_<figma::CanvasEngine>("CanvasEngine")
      .constructor<>()
      .function("init", &figma::CanvasEngine::init)
      .function("resize", &figma::CanvasEngine::resize)
      .function("render", &figma::CanvasEngine::render)
      .function("panBy", &figma::CanvasEngine::panBy)
      .function("zoomAt", &figma::CanvasEngine::zoomAt)
      .function("setCamera", &figma::CanvasEngine::setCamera)
      .function("pointerDown", &figma::CanvasEngine::pointerDown)
      .function("pointerMove", &figma::CanvasEngine::pointerMove)
      .function("pointerUp", &figma::CanvasEngine::pointerUp)
      .function("hitTest", &figma::CanvasEngine::hitTest)
      .function("select", &figma::CanvasEngine::select)
      .function("removeSelected", &figma::CanvasEngine::removeSelected)
      .function("updatePosition", &figma::CanvasEngine::updatePosition)
      .function("addRect", &figma::CanvasEngine::addRect)
      .function("setTool", &figma::CanvasEngine::setTool)
      .function("spawn", &figma::CanvasEngine::spawn)
      .function("loadFig", &figma::CanvasEngine::loadFig)
      .function("importFigmaBuffer", &figma::CanvasEngine::importFigmaBuffer)
      .function("importError", &figma::CanvasEngine::importError)
      .function("layersJson", &figma::CanvasEngine::layersJson)
      .function("panX", &figma::CanvasEngine::panX)
      .function("panY", &figma::CanvasEngine::panY)
      .function("zoom", &figma::CanvasEngine::zoom);
}
