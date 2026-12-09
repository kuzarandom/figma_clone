#include "FigmaClipboardImporter.hpp"

#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <cstdint>
#include <vector>

namespace {

// Uint8Array จาก JS ไม่ได้เป็นหน่วยความจำของ wasm เสมอ ต้องก็อปเข้า vector ก่อน
std::vector<uint8_t> bytesFromJs(const emscripten::val& buffer) {
  const unsigned length = buffer["length"].as<unsigned>();
  std::vector<uint8_t> bytes(length);
  emscripten::val view(emscripten::typed_memory_view(bytes.size(), bytes.data()));
  view.call<void>("set", buffer);
  return bytes;
}

}  // namespace

std::shared_ptr<figma::SceneNode> importFigmaClipboard(const emscripten::val& buffer) {
  return figma::FigmaClipboardImporter::importFromBuffer(bytesFromJs(buffer));
}

EMSCRIPTEN_BINDINGS(figma_clipboard) {
  emscripten::class_<figma::SceneNode>("SceneNode")
      .smart_ptr<std::shared_ptr<figma::SceneNode>>("SceneNodePtr")
      .property("name", &figma::SceneNode::name)
      .property("type", &figma::SceneNode::type)
      .property("characters", &figma::SceneNode::characters)
      .property("children", &figma::SceneNode::children);

  emscripten::register_vector<std::shared_ptr<figma::SceneNode>>("SceneNodeList");
  emscripten::function("importFigmaClipboard", &importFigmaClipboard);
}
