#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace emscripten {
class val;
}

namespace figma {

class SceneGraph;

struct ImportBatch {
  int added = 0;
  std::vector<int> roots;
  std::string error;
};

// Reads a Figma clipboard buffer: fig-kiwi header, raw-deflate or zstd chunks,
// then a Kiwi dynamic decode of nodeChanges.
class FigmaImporter {
 public:
  ImportBatch importBuffer(const emscripten::val& bytes, SceneGraph& scene);
  ImportBatch importBytes(const uint8_t* data, size_t size, SceneGraph& scene);
};

}  // namespace figma
