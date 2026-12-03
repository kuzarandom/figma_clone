#pragma once

#include "core/SceneGraph.hpp"
#include "io/FigmaParser.hpp"
#include "layout/AutoLayout.hpp"

#include <memory>
#include <string>
#include <unordered_map>

namespace figma {

class SkiaRenderer;

class CanvasEngine {
 public:
  CanvasEngine();
  ~CanvasEngine();

  CanvasEngine(const CanvasEngine&) = delete;
  CanvasEngine& operator=(const CanvasEngine&) = delete;

  bool init(const std::string& canvasSelector);
  void resize(int cssWidth, int cssHeight, float devicePixelRatio);
  void render();

  void panBy(float dx, float dy);
  void zoomAt(float screenX, float screenY, float factor);
  void setCamera(float panX, float panY, float zoom);

  void pointerDown(float screenX, float screenY, bool panMode);
  void pointerMove(float screenX, float screenY);
  void pointerUp();

  int hitTest(float screenX, float screenY) const;
  void select(int id);
  bool updatePosition(int id, float x, float y);
  int addRect();
  void setTool(const std::string& tool);
  int spawn(const std::string& command);
  bool loadFig(const std::string& bytes);

  std::string layersJson() const;
  float panX() const { return panX_; }
  float panY() const { return panY_; }
  float zoom() const { return zoom_; }

 private:
  Vec2 screenToWorld(float screenX, float screenY) const;
  void drawNode(int id);
  void cancelCreate();
  int commitShape(const std::string& tool, float x, float y, float width, float height);
  void layoutDrag(Vec2 start, Vec2 current, float& x, float& y, float& width, float& height) const;
  bool createsOnClick(const std::string& tool) const;

  SceneGraph scene_;
  AutoLayout autoLayout_;
  FigmaParser parser_;
  std::unique_ptr<SkiaRenderer> renderer_;
  float panX_ = 320.f;
  float panY_ = 72.f;
  float zoom_ = 1.f;
  int cssWidth_ = 1;
  int cssHeight_ = 1;
  float dpr_ = 1.f;
  bool ready_ = false;
  bool panning_ = false;
  bool dragging_ = false;
  float lastX_ = 0.f;
  float lastY_ = 0.f;
  float grabX_ = 0.f;
  float grabY_ = 0.f;
  int dragId_ = -1;
  int rectSerial_ = 0;
  std::string tool_ = "move";
  bool creating_ = false;
  bool scaling_ = false;
  int previewId_ = -1;
  Vec2 createStart_{};
  float scaleStartX_ = 0.f;
  float scaleStartY_ = 0.f;
  float scaleStartW_ = 1.f;
  float scaleStartH_ = 1.f;
  float scaleGrabX_ = 0.f;
  std::unordered_map<std::string, int> nameCount_;
};

}  // namespace figma
