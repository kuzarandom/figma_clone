#pragma once

#include <string>

namespace figma {

class SceneGraph;

// Phase 3 hook. evanw/kiwi plus zlib will decode .fig / fig-kiwi bytes here.
class FigmaParser {
 public:
  bool loadFig(const std::string& bytes, SceneGraph& scene);
};

}  // namespace figma
