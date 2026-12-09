#include "core/SceneGraph.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <utility>

namespace figma {
namespace {

void appendJsonString(std::string& out, const std::string& value) {
  out.push_back('"');
  for (unsigned char ch : value) {
    switch (ch) {
      case '"':
        out += "\\\"";
        break;
      case '\\':
        out += "\\\\";
        break;
      case '\n':
        out += "\\n";
        break;
      case '\r':
        out += "\\r";
        break;
      case '\t':
        out += "\\t";
        break;
      default:
        if (ch < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", ch);
          out += buf;
        } else {
          out.push_back(static_cast<char>(ch));
        }
        break;
    }
  }
  out.push_back('"');
}

std::string formatFloat(float value) {
  if (!std::isfinite(value)) return "0";
  char buf[32];
  std::snprintf(buf, sizeof(buf), "%.4f", static_cast<double>(value));
  return buf;
}

int channel(float value) {
  const float clamped = std::clamp(value, 0.f, 1.f);
  return static_cast<int>(std::lround(clamped * 255.f));
}

std::string colorHex(const Color& color) {
  char buf[8];
  std::snprintf(buf, sizeof(buf), "#%02x%02x%02x", channel(color.r), channel(color.g),
                channel(color.b));
  return buf;
}

}  // namespace

SceneGraph::SceneGraph() {
  SceneNode root;
  root.id = rootId_;
  root.type = NodeType::Frame;
  root.name = "Page";
  root.parentId = -1;
  root.width = 0.f;
  root.height = 0.f;
  nodes_.emplace(rootId_, std::move(root));
}

const SceneNode* SceneGraph::find(int id) const {
  const auto it = nodes_.find(id);
  return it == nodes_.end() ? nullptr : &it->second;
}

SceneNode* SceneGraph::find(int id) {
  const auto it = nodes_.find(id);
  return it == nodes_.end() ? nullptr : &it->second;
}

int SceneGraph::addNode(int parentId, NodeType type, std::string name, float x, float y,
                        float width, float height, Color color) {
  if (find(parentId) == nullptr) parentId = rootId_;
  const int id = nextId_++;
  SceneNode node;
  node.id = id;
  node.type = type;
  node.name = std::move(name);
  node.x = x;
  node.y = y;
  node.width = width;
  node.height = height;
  node.color = color;
  node.parentId = parentId;
  nodes_.emplace(id, std::move(node));
  nodes_.at(parentId).children.push_back(id);
  return id;
}

bool SceneGraph::setPosition(int id, float x, float y) {
  SceneNode* node = find(id);
  if (node == nullptr || id == rootId_) return false;
  node->x = x;
  node->y = y;
  return true;
}

bool SceneGraph::setBox(int id, float x, float y, float width, float height) {
  SceneNode* node = find(id);
  if (node == nullptr || id == rootId_) return false;
  node->x = x;
  node->y = y;
  node->width = std::max(0.f, width);
  node->height = std::max(0.f, height);
  return true;
}

bool SceneGraph::remove(int id) {
  SceneNode* node = find(id);
  if (node == nullptr || id == rootId_) return false;
  const std::vector<int> kids = node->children;
  for (int child : kids) remove(child);
  node = find(id);
  if (node == nullptr) return false;
  if (SceneNode* parent = find(node->parentId)) {
    auto& siblings = parent->children;
    siblings.erase(std::remove(siblings.begin(), siblings.end(), id), siblings.end());
  }
  nodes_.erase(id);
  return true;
}

bool SceneGraph::removeSelected() {
  std::vector<int> ids;
  ids.reserve(nodes_.size());
  for (const auto& entry : nodes_) {
    if (entry.first != rootId_ && entry.second.selected) ids.push_back(entry.first);
  }
  bool removed = false;
  for (int id : ids) {
    const SceneNode* node = find(id);
    if (node == nullptr) continue;
    bool covered = false;
    int parent = node->parentId;
    int guard = 0;
    while (parent >= 0 && parent != rootId_ && guard++ < 64) {
      const SceneNode* ancestor = find(parent);
      if (ancestor == nullptr) break;
      if (ancestor->selected) {
        covered = true;
        break;
      }
      parent = ancestor->parentId;
    }
    if (covered) continue;
    if (remove(id)) removed = true;
  }
  return removed;
}

void SceneGraph::selectOnly(int id) {
  for (auto& entry : nodes_) entry.second.selected = false;
  if (id < 0) return;
  if (SceneNode* node = find(id)) node->selected = true;
}

Vec2 SceneGraph::worldOrigin(int id) const {
  Vec2 origin;
  int current = id;
  int guard = 0;
  while (current >= 0 && guard++ < 64) {
    const SceneNode* node = find(current);
    if (node == nullptr) break;
    origin.x += node->x;
    origin.y += node->y;
    current = node->parentId;
  }
  return origin;
}

int SceneGraph::hitTest(float worldX, float worldY) const {
  return hitNode(rootId_, worldX, worldY);
}

int SceneGraph::hitNode(int id, float worldX, float worldY) const {
  const SceneNode* node = find(id);
  if (node == nullptr) return -1;
  for (auto it = node->children.rbegin(); it != node->children.rend(); ++it) {
    const int hit = hitNode(*it, worldX, worldY);
    if (hit >= 0) return hit;
  }
  if (id == rootId_) return -1;
  const Vec2 origin = worldOrigin(id);
  const float right = origin.x + node->width;
  const float bottom = origin.y + node->height;
  if (worldX >= origin.x && worldY >= origin.y && worldX <= right && worldY <= bottom) {
    return id;
  }
  return -1;
}

std::string SceneGraph::layersJson() const {
  std::string out = "[";
  bool first = true;
  writeLayers(rootId_, 0, out, first);
  out.push_back(']');
  return out;
}

void SceneGraph::writeLayers(int id, int depth, std::string& out, bool& first) const {
  const SceneNode* node = find(id);
  if (node == nullptr) return;
  if (id != rootId_) {
    if (!first) out.push_back(',');
    first = false;
    out += "{\"id\":";
    out += std::to_string(node->id);
    out += ",\"name\":";
    appendJsonString(out, node->name);
    out += ",\"type\":\"";
    out += toString(node->type);
    out += "\",\"parentId\":";
    out += std::to_string(node->parentId);
    out += ",\"x\":";
    out += formatFloat(node->x);
    out += ",\"y\":";
    out += formatFloat(node->y);
    out += ",\"width\":";
    out += formatFloat(node->width);
    out += ",\"height\":";
    out += formatFloat(node->height);
    out += ",\"depth\":";
    out += std::to_string(depth);
    out += ",\"color\":\"";
    out += colorHex(node->color);
    out += "\",\"selected\":";
    out += node->selected ? "true" : "false";
    out.push_back('}');
  }
  const int childDepth = id == rootId_ ? 0 : depth + 1;
  for (int child : node->children) writeLayers(child, childDepth, out, first);
}

}  // namespace figma
