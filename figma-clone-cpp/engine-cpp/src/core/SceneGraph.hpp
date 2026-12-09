#pragma once

#include "core/Node.hpp"

#include <string>
#include <unordered_map>

namespace figma {

class SceneGraph {
 public:
  SceneGraph();

  int rootId() const { return rootId_; }
  const SceneNode* find(int id) const;
  SceneNode* find(int id);

  int addNode(int parentId, NodeType type, std::string name, float x, float y,
              float width, float height, Color color);
  bool setPosition(int id, float x, float y);
  bool setBox(int id, float x, float y, float width, float height);
  bool remove(int id);
  bool removeSelected();
  void selectOnly(int id);

  Vec2 worldOrigin(int id) const;
  int hitTest(float worldX, float worldY) const;
  std::string layersJson() const;

 private:
  int hitNode(int id, float worldX, float worldY) const;
  void writeLayers(int id, int depth, std::string& out, bool& first) const;

  int rootId_ = 0;
  int nextId_ = 1;
  std::unordered_map<int, SceneNode> nodes_;
};

}  // namespace figma
