#include "core/Node.hpp"

namespace figma {

const char* toString(NodeType type) {
  switch (type) {
    case NodeType::Frame:
      return "Frame";
    case NodeType::Section:
      return "Section";
    case NodeType::Slice:
      return "Slice";
    case NodeType::Rect:
      return "Rectangle";
    case NodeType::Ellipse:
      return "Ellipse";
    case NodeType::Line:
      return "Line";
    case NodeType::Arrow:
      return "Arrow";
    case NodeType::Polygon:
      return "Polygon";
    case NodeType::Star:
      return "Star";
    case NodeType::Image:
      return "Image";
    case NodeType::Vector:
      return "Vector";
    case NodeType::Text:
      return "Text";
    case NodeType::Comment:
      return "Comment";
    case NodeType::Group:
      return "Group";
  }
  return "Rectangle";
}

}  // namespace figma
