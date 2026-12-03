#pragma once

#include <string>
#include <vector>

namespace figma {

enum class NodeType {
  Frame,
  Section,
  Slice,
  Rect,
  Ellipse,
  Line,
  Arrow,
  Polygon,
  Star,
  Image,
  Vector,
  Text,
  Comment,
};

struct Vec2 {
  float x = 0.f;
  float y = 0.f;
};

struct Color {
  float r = 0.f;
  float g = 0.f;
  float b = 0.f;
  float a = 1.f;
};

// Positions are parent-local. World position is the sum of ancestors.
struct SceneNode {
  int id = 0;
  NodeType type = NodeType::Rect;
  std::string name;
  float x = 0.f;
  float y = 0.f;
  float width = 100.f;
  float height = 100.f;
  Color color{};
  int parentId = -1;
  std::vector<int> children;
  bool selected = false;
};

const char* toString(NodeType type);

}  // namespace figma
