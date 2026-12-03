#pragma once

namespace figma {

class SceneGraph;

// Phase 2 hook. facebook/yoga lands in third_party/yoga and replaces this no-op.
class AutoLayout {
 public:
  void compute(SceneGraph& scene);
};

}  // namespace figma
