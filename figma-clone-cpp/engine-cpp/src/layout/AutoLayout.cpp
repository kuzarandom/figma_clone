#include "layout/AutoLayout.hpp"

#include "core/SceneGraph.hpp"

namespace figma {

void AutoLayout::compute(SceneGraph& scene) {
  // Absolute positions stay as authored until Yoga is linked.
  (void)scene;
}

}  // namespace figma
