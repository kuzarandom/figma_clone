#pragma once

#include "core/SkPath.hpp"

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
  Group,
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

// 2x2 part of a Figma 2x3 transform. Translation lives in SceneNode::x/y (m02, m12).
struct Linear2 {
  float m00 = 1.f;
  float m01 = 0.f;
  float m10 = 0.f;
  float m11 = 1.f;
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
  bool visible = true;
  Linear2 linear{};
  float cornerRadius = 0.f;
  float strokeWeight = 0.f;
  int strokeAlign = 1;
  Color strokeColor{0.f, 0.f, 0.f, 0.f};
  std::string characters;
  float fontSize = 16.f;
  int textAlign = 0;
  bool hasFill = true;
  bool hasStroke = false;
  bool clipsContent = false;
  std::vector<SkPath> fillPaths;
  std::vector<SkPath> strokePaths;
};

const char* toString(NodeType type);

}  // namespace figma
