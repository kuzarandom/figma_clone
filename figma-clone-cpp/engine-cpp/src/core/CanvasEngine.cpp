#include "core/CanvasEngine.hpp"

#include "io/FigmaImporter.hpp"
#include "render/SkiaRenderer.hpp"

#include <algorithm>
#include <cmath>

namespace figma {
namespace {

constexpr Color kSeedCard{0.173f, 0.173f, 0.180f, 1.f};
constexpr Color kSeedHeader{0.145f, 0.388f, 0.922f, 1.f};
constexpr Color kSeedBody{0.247f, 0.247f, 0.275f, 1.f};

constexpr Color kPalette[] = {
    {0.937f, 0.267f, 0.267f, 1.f},
    {0.976f, 0.651f, 0.145f, 1.f},
    {0.133f, 0.773f, 0.369f, 1.f},
    {0.145f, 0.388f, 0.922f, 1.f},
    {0.655f, 0.545f, 0.980f, 1.f},
};

}  // namespace

CanvasEngine::CanvasEngine() : renderer_(std::make_unique<SkiaRenderer>()) {
  const int card = scene_.addNode(scene_.rootId(), NodeType::Frame, "Card", 80.f, 96.f, 320.f,
                                   200.f, kSeedCard);
  scene_.addNode(card, NodeType::Rect, "Header", 0.f, 0.f, 320.f, 48.f, kSeedHeader);
  scene_.addNode(card, NodeType::Rect, "Body", 16.f, 64.f, 288.f, 112.f, kSeedBody);
}

CanvasEngine::~CanvasEngine() = default;

bool CanvasEngine::init(const std::string& canvasSelector) {
  ready_ = renderer_->init(canvasSelector);
  return ready_;
}

void CanvasEngine::resize(int cssWidth, int cssHeight, float devicePixelRatio) {
  cssWidth_ = std::max(1, cssWidth);
  cssHeight_ = std::max(1, cssHeight);
  dpr_ = devicePixelRatio < 1.f ? 1.f : devicePixelRatio;
  renderer_->resize(cssWidth_, cssHeight_, dpr_);
}

void CanvasEngine::render() {
  if (!ready_) return;
  autoLayout_.compute(scene_);
  renderer_->beginFrame(panX_, panY_, zoom_);
  drawNode(scene_.rootId());
}

void CanvasEngine::drawNode(int id) {
  struct Aff2 {
    float m00 = 1.f;
    float m01 = 0.f;
    float m02 = 0.f;
    float m10 = 0.f;
    float m11 = 1.f;
    float m12 = 0.f;
  };
  const auto concat = [](const Aff2& parent, const Aff2& local) {
    return Aff2{
        parent.m00 * local.m00 + parent.m01 * local.m10,
        parent.m00 * local.m01 + parent.m01 * local.m11,
        parent.m00 * local.m02 + parent.m01 * local.m12 + parent.m02,
        parent.m10 * local.m00 + parent.m11 * local.m10,
        parent.m10 * local.m01 + parent.m11 * local.m11,
        parent.m10 * local.m02 + parent.m11 * local.m12 + parent.m12,
    };
  };

  const auto paint = [&](auto&& self, int nodeId, const Aff2& parent, float parentRadius, float parentW,
                         float parentH) -> void {
    const SceneNode* node = scene_.find(nodeId);
    if (node == nullptr) return;
    if (nodeId != scene_.rootId() && !node->visible) return;

    Aff2 world = parent;
    if (nodeId != scene_.rootId()) {
      const Aff2 local{node->linear.m00, node->linear.m01, node->x,
                       node->linear.m10, node->linear.m11, node->y};
      world = concat(parent, local);
      const Linear2 linear{world.m00, world.m01, world.m10, world.m11};
      const Vec2 origin{world.m02, world.m12};
      const bool container = node->type == NodeType::Frame || node->type == NodeType::Group;
      const bool visibleFill = node->hasFill && node->color.a > 0.001f;
      const bool visibleStroke =
          node->hasStroke && node->strokeColor.a > 0.001f && node->strokeWeight > 0.f;
      const bool hasFillGeo = !node->fillPaths.empty();
      const bool hasStrokeGeo = !node->strokePaths.empty();

      const auto drawBox = [&](int kind, float radius, bool hairline) {
        if (node->strokeAlign == 2 && visibleStroke) {
          const float e = node->strokeWeight;
          const float ox = origin.x - (linear.m00 + linear.m01) * e;
          const float oy = origin.y - (linear.m10 + linear.m11) * e;
          renderer_->drawShape(kind, ox, oy, node->width + e * 2.f, node->height + e * 2.f,
                               node->strokeColor.r, node->strokeColor.g, node->strokeColor.b,
                               node->strokeColor.a, false, false, linear.m00, linear.m01, linear.m10,
                               linear.m11, radius + e);
        }
        if (visibleFill || hairline) {
          renderer_->drawShape(kind, origin.x, origin.y, node->width, node->height, node->color.r,
                               node->color.g, node->color.b, visibleFill ? node->color.a : 0.f, false,
                               hairline, linear.m00, linear.m01, linear.m10, linear.m11, radius);
        }
        if (node->strokeAlign != 2 && visibleStroke) {
          const float rim = node->strokeAlign == 0 ? node->strokeWeight : node->strokeWeight * 0.5f;
          renderer_->drawShape(kind, origin.x, origin.y, node->width, node->height, node->strokeColor.r,
                               node->strokeColor.g, node->strokeColor.b, node->strokeColor.a, false,
                               false, linear.m00, linear.m01, linear.m10, linear.m11, radius, rim);
        }
      };

      float radius = node->cornerRadius;
      if (radius <= 0.f && parentRadius > 0.f && std::fabs(node->x) < 0.5f && std::fabs(node->y) < 0.5f &&
          std::fabs(node->width - parentW) < 1.f && std::fabs(node->height - parentH) < 1.f) {
        radius = parentRadius;
      }
      bool curvedFill = false;
      for (const SkPath& path : node->fillPaths) {
        for (const SkPath::Verb& verb : path.verbs()) {
          if (verb.op == SkPath::Op::Quad || verb.op == SkPath::Op::Cubic) curvedFill = true;
        }
      }
      if (node->type == NodeType::Text) {
        const std::string& text = node->characters.empty() ? node->name : node->characters;
        renderer_->drawText(text, node->fontSize > 0.f ? node->fontSize : 16.f, node->width,
                            node->textAlign, origin, linear, node->color);
      } else if (container && !visibleFill && !visibleStroke && !hasFillGeo && !hasStrokeGeo) {
      } else if (node->type == NodeType::Ellipse) {
        drawBox(1, 0.f, false);
      } else if ((node->type == NodeType::Rect || node->type == NodeType::Frame) && radius > 0.f &&
                 !curvedFill) {
        drawBox(0, radius, false);
      } else if (hasFillGeo || hasStrokeGeo) {
        if (hasFillGeo) renderer_->drawPaths(node->fillPaths, origin, linear, false);
        if (hasStrokeGeo) renderer_->drawPaths(node->strokePaths, origin, linear, true);
      } else if (!container || visibleFill || visibleStroke) {
        int kind = 0;
        bool hairline = false;
        switch (node->type) {
          case NodeType::Ellipse:
          case NodeType::Comment:
            kind = 1;
            break;
          case NodeType::Slice:
          case NodeType::Vector:
            kind = 2;
            break;
          case NodeType::Polygon:
            kind = 3;
            break;
          case NodeType::Star:
            kind = 4;
            break;
          case NodeType::Image:
            kind = 6;
            break;
          case NodeType::Arrow:
            kind = node->width >= node->height ? 7 : 8;
            break;
          case NodeType::Section:
            hairline = true;
            break;
          case NodeType::Text:
          case NodeType::Frame:
          case NodeType::Group:
          case NodeType::Rect:
          case NodeType::Line:
            break;
        }
        if (node->type != NodeType::Vector && (kind != 2 || visibleFill || visibleStroke)) {
          drawBox(kind, radius, hairline);
        }
      }

      if (node->selected && node->width > 0.f && node->height > 0.f) {
        renderer_->drawShape(0, origin.x, origin.y, node->width, node->height, 0.f, 0.f, 0.f, 0.f, true,
                             false, linear.m00, linear.m01, linear.m10, linear.m11);
      }
    }

    const bool clip = nodeId != scene_.rootId() && node->clipsContent && node->width > 0.f &&
                      node->height > 0.f;
    if (clip) {
      renderer_->pushClip(world.m02, world.m12, node->width, node->height, world.m00, world.m01,
                          world.m10, world.m11);
    }
    const float passRadius = nodeId == scene_.rootId() ? 0.f : node->cornerRadius;
    const float passW = nodeId == scene_.rootId() ? 0.f : node->width;
    const float passH = nodeId == scene_.rootId() ? 0.f : node->height;
    const std::vector<int> kids = node->children;
    for (int child : kids) self(self, child, world, passRadius, passW, passH);
    if (clip) renderer_->popClip();
  };

  paint(paint, id, Aff2{}, 0.f, 0.f, 0.f);
}

void CanvasEngine::cancelCreate() {
  if (previewId_ >= 0) scene_.remove(previewId_);
  previewId_ = -1;
  creating_ = false;
}

void CanvasEngine::setTool(const std::string& tool) {
  cancelCreate();
  scaling_ = false;
  dragging_ = false;
  tool_ = tool.empty() ? "move" : tool;
}

bool CanvasEngine::createsOnClick(const std::string& tool) const {
  return tool == "text" || tool == "comment" || tool == "annotation" || tool == "image";
}

void CanvasEngine::layoutDrag(Vec2 start, Vec2 current, float& x, float& y, float& width,
                              float& height) const {
  const bool linear = tool_ == "line" || tool_ == "arrow" || tool_ == "measurement";
  if (linear && std::abs(current.x - start.x) >= std::abs(current.y - start.y)) {
    x = std::min(start.x, current.x);
    y = start.y - (tool_ == "arrow" ? 8.f : 1.f);
    width = std::max(1.f, std::abs(current.x - start.x));
    height = tool_ == "arrow" ? 16.f : 2.f;
    return;
  }
  if (linear) {
    x = start.x - (tool_ == "arrow" ? 8.f : 1.f);
    y = std::min(start.y, current.y);
    width = tool_ == "arrow" ? 16.f : 2.f;
    height = std::max(1.f, std::abs(current.y - start.y));
    return;
  }
  x = std::min(start.x, current.x);
  y = std::min(start.y, current.y);
  width = std::max(1.f, std::abs(current.x - start.x));
  height = std::max(1.f, std::abs(current.y - start.y));
}

int CanvasEngine::commitShape(const std::string& tool, float x, float y, float width, float height) {
  struct Spec {
    const char* label;
    NodeType type;
    Color color;
  };
  Spec spec{"Rectangle", NodeType::Rect, {0.85f, 0.85f, 0.85f, 1.f}};
  if (tool == "frame") spec = {"Frame", NodeType::Frame, {1.f, 1.f, 1.f, 1.f}};
  else if (tool == "section") spec = {"Section", NodeType::Section, {0.486f, 0.227f, 1.f, 0.16f}};
  else if (tool == "slice") spec = {"Slice", NodeType::Slice, {0.051f, 0.600f, 1.f, 1.f}};
  else if (tool == "rectangle") spec = {"Rectangle", NodeType::Rect, {0.85f, 0.85f, 0.85f, 1.f}};
  else if (tool == "line") spec = {"Line", NodeType::Line, {1.f, 1.f, 1.f, 1.f}};
  else if (tool == "arrow") spec = {"Arrow", NodeType::Arrow, {1.f, 1.f, 1.f, 1.f}};
  else if (tool == "ellipse") spec = {"Ellipse", NodeType::Ellipse, {0.85f, 0.85f, 0.85f, 1.f}};
  else if (tool == "polygon") spec = {"Polygon", NodeType::Polygon, {0.85f, 0.85f, 0.85f, 1.f}};
  else if (tool == "star") spec = {"Star", NodeType::Star, {0.85f, 0.85f, 0.85f, 1.f}};
  else if (tool == "image") spec = {"Image", NodeType::Image, {0.78f, 0.80f, 0.84f, 1.f}};
  else if (tool == "pen" || tool == "pencil") spec = {"Vector", NodeType::Vector, {1.f, 1.f, 1.f, 1.f}};
  else if (tool == "text") spec = {"Text", NodeType::Text, {0.93f, 0.93f, 0.93f, 1.f}};
  else if (tool == "comment") spec = {"Comment", NodeType::Comment, {0.961f, 0.706f, 0.0f, 1.f}};
  else if (tool == "annotation") spec = {"Annotation", NodeType::Comment, {0.592f, 0.278f, 1.f, 1.f}};
  else if (tool == "measurement") spec = {"Measurement", NodeType::Line, {0.051f, 0.600f, 1.f, 1.f}};
  const int serial = ++nameCount_[tool];
  const int id = scene_.addNode(scene_.rootId(), spec.type, std::string(spec.label) + " " + std::to_string(serial),
                                 x, y, width, height, spec.color);
  scene_.selectOnly(id);
  return id;
}

int CanvasEngine::spawn(const std::string& command) {
  const Vec2 center = screenToWorld(cssWidth_ * 0.5f, cssHeight_ * 0.5f);
  if (command == "generate") {
    const int serial = ++nameCount_["frame"];
    const int frame = scene_.addNode(scene_.rootId(), NodeType::Frame, "Frame " + std::to_string(serial),
                                      center.x - 160.f, center.y - 120.f, 320.f, 240.f,
                                      Color{1.f, 1.f, 1.f, 1.f});
    scene_.addNode(frame, NodeType::Rect, "Title", 0.f, 0.f, 320.f, 48.f, Color{0.145f, 0.388f, 0.922f, 1.f});
    scene_.addNode(frame, NodeType::Text, "Text", 16.f, 80.f, 180.f, 28.f, Color{0.12f, 0.12f, 0.12f, 1.f});
    scene_.selectOnly(frame);
    return frame;
  }
  if (command == "image") {
    return commitShape("image", center.x - 120.f, center.y - 80.f, 240.f, 160.f);
  }
  return -1;
}

void CanvasEngine::panBy(float dx, float dy) {
  panX_ += dx;
  panY_ += dy;
}

void CanvasEngine::zoomAt(float screenX, float screenY, float factor) {
  if (!(factor > 0.f) || !std::isfinite(factor)) return;
  const float next = std::clamp(zoom_ * factor, 0.02f, 256.f);
  const float worldX = (screenX - panX_) / zoom_;
  const float worldY = (screenY - panY_) / zoom_;
  zoom_ = next;
  panX_ = screenX - worldX * zoom_;
  panY_ = screenY - worldY * zoom_;
}

void CanvasEngine::setCamera(float panX, float panY, float zoom) {
  panX_ = panX;
  panY_ = panY;
  zoom_ = std::clamp(zoom, 0.02f, 256.f);
}

Vec2 CanvasEngine::screenToWorld(float screenX, float screenY) const {
  const float zoom = zoom_ < 0.02f ? 0.02f : zoom_;
  return {(screenX - panX_) / zoom, (screenY - panY_) / zoom};
}

void CanvasEngine::pointerDown(float screenX, float screenY, bool panMode) {
  lastX_ = screenX;
  lastY_ = screenY;
  dragging_ = false;
  scaling_ = false;
  creating_ = false;
  panning_ = panMode || tool_ == "hand";
  if (panning_) return;

  const Vec2 world = screenToWorld(screenX, screenY);
  if (tool_ == "move" || tool_ == "scale") {
    const int id = scene_.hitTest(world.x, world.y);
    scene_.selectOnly(id);
    const SceneNode* node = scene_.find(id);
    if (node == nullptr) return;
    if (tool_ == "scale") {
      scaleStartX_ = node->x;
      scaleStartY_ = node->y;
      scaleStartW_ = std::max(1.f, node->width);
      scaleStartH_ = std::max(1.f, node->height);
      scaleGrabX_ = world.x;
      dragId_ = id;
      scaling_ = true;
      return;
    }
    const Vec2 origin = scene_.worldOrigin(id);
    grabX_ = world.x - origin.x;
    grabY_ = world.y - origin.y;
    dragId_ = id;
    dragging_ = true;
    return;
  }

  scene_.selectOnly(-1);
  createStart_ = world;
  previewId_ = -1;
  creating_ = true;
}

void CanvasEngine::pointerMove(float screenX, float screenY) {
  const float dx = screenX - lastX_;
  const float dy = screenY - lastY_;
  lastX_ = screenX;
  lastY_ = screenY;
  if (panning_) {
    panBy(dx, dy);
    return;
  }
  const Vec2 world = screenToWorld(screenX, screenY);
  if (scaling_) {
    const float factor = std::clamp(1.f + (world.x - scaleGrabX_) / scaleStartW_, 0.05f, 20.f);
    const float width = scaleStartW_ * factor;
    const float height = scaleStartH_ * factor;
    const float cx = scaleStartX_ + scaleStartW_ * 0.5f;
    const float cy = scaleStartY_ + scaleStartH_ * 0.5f;
    scene_.setBox(dragId_, cx - width * 0.5f, cy - height * 0.5f, width, height);
    return;
  }
  if (creating_) {
    float x = 0.f;
    float y = 0.f;
    float width = 1.f;
    float height = 1.f;
    layoutDrag(createStart_, world, x, y, width, height);
    if (previewId_ < 0) previewId_ = commitShape(tool_, x, y, width, height);
    else scene_.setBox(previewId_, x, y, width, height);
    return;
  }
  if (!dragging_) return;
  const SceneNode* node = scene_.find(dragId_);
  if (node == nullptr) return;
  Vec2 parent;
  if (node->parentId >= 0) parent = scene_.worldOrigin(node->parentId);
  scene_.setPosition(dragId_, world.x - parent.x - grabX_, world.y - parent.y - grabY_);
}

void CanvasEngine::pointerUp() {
  if (creating_) {
    const SceneNode* preview = scene_.find(previewId_);
    const bool tiny = preview == nullptr || (preview->width < 4.f && preview->height < 4.f);
    if (tiny && createsOnClick(tool_)) {
      if (previewId_ >= 0) scene_.remove(previewId_);
      float width = 96.f;
      float height = 28.f;
      if (tool_ == "image") {
        width = 240.f;
        height = 160.f;
      } else if (tool_ == "comment" || tool_ == "annotation") {
        width = 32.f;
        height = 32.f;
      }
      commitShape(tool_, createStart_.x, createStart_.y, width, height);
    } else if (preview != nullptr && tiny) {
      scene_.remove(previewId_);
    }
    previewId_ = -1;
    creating_ = false;
  }
  panning_ = false;
  dragging_ = false;
  scaling_ = false;
  dragId_ = -1;
}

int CanvasEngine::hitTest(float screenX, float screenY) const {
  const Vec2 world = screenToWorld(screenX, screenY);
  return scene_.hitTest(world.x, world.y);
}

void CanvasEngine::select(int id) { scene_.selectOnly(id); }

bool CanvasEngine::removeSelected() {
  const bool removed = scene_.removeSelected();
  if (!removed) return false;
  if (previewId_ >= 0 && scene_.find(previewId_) == nullptr) {
    previewId_ = -1;
    creating_ = false;
  }
  if (dragId_ >= 0 && scene_.find(dragId_) == nullptr) {
    dragId_ = -1;
    dragging_ = false;
    scaling_ = false;
  }
  return true;
}

bool CanvasEngine::updatePosition(int id, float x, float y) {
  return scene_.setPosition(id, x, y);
}

int CanvasEngine::addRect() {
  constexpr int kPaletteCount = static_cast<int>(sizeof(kPalette) / sizeof(kPalette[0]));
  const Color color = kPalette[rectSerial_ % kPaletteCount];
  constexpr float width = 160.f;
  constexpr float height = 100.f;
  const float shift = static_cast<float>((rectSerial_ % 6) * 18);
  const Vec2 center = screenToWorld(cssWidth_ * 0.5f, cssHeight_ * 0.5f);
  const int id = scene_.addNode(scene_.rootId(), NodeType::Rect,
                                 "Rectangle " + std::to_string(rectSerial_ + 1),
                                 center.x - width * 0.5f + shift, center.y - height * 0.5f + shift,
                                 width, height, color);
  ++rectSerial_;
  scene_.selectOnly(id);
  return id;
}

bool CanvasEngine::loadFig(const std::string& bytes) {
  FigmaImporter importer;
  const auto* data = reinterpret_cast<const uint8_t*>(bytes.data());
  const ImportBatch batch = importer.importBytes(data, bytes.size(), scene_);
  return placeImport(batch.added, batch.roots, batch.error, -1.f, -1.f) > 0;
}

int CanvasEngine::importFigmaBuffer(const emscripten::val& bytes, float screenX, float screenY) {
  FigmaImporter importer;
  const ImportBatch batch = importer.importBuffer(bytes, scene_);
  return placeImport(batch.added, batch.roots, batch.error, screenX, screenY);
}

int CanvasEngine::placeImport(int added, std::vector<int> roots, std::string error, float screenX,
                              float screenY) {
  importError_ = std::move(error);
  if (!importError_.empty() || roots.empty() || added <= 0) {
    if (importError_.empty()) importError_ = "ไม่พบเลเยอร์ในคลิปบอร์ด";
    return -1;
  }
  float minX = 0.f;
  float minY = 0.f;
  float maxX = 0.f;
  float maxY = 0.f;
  bool any = false;
  for (int id : roots) {
    const SceneNode* node = scene_.find(id);
    if (node == nullptr) continue;
    const float x1 = node->x + std::max(node->width, 1.f);
    const float y1 = node->y + std::max(node->height, 1.f);
    if (!any) {
      minX = node->x;
      minY = node->y;
      maxX = x1;
      maxY = y1;
      any = true;
    } else {
      minX = std::min(minX, node->x);
      minY = std::min(minY, node->y);
      maxX = std::max(maxX, x1);
      maxY = std::max(maxY, y1);
    }
  }
  const Vec2 anchor = screenX < 0.f || screenY < 0.f
                          ? screenToWorld(static_cast<float>(cssWidth_) * 0.5f,
                                          static_cast<float>(cssHeight_) * 0.5f)
                          : screenToWorld(screenX, screenY);
  if (any) {
    const float dx = anchor.x - (minX + maxX) * 0.5f;
    const float dy = anchor.y - (minY + maxY) * 0.5f;
    for (int id : roots) {
      SceneNode* node = scene_.find(id);
      if (node == nullptr) continue;
      node->x += dx;
      node->y += dy;
    }
  }
  scene_.selectOnly(roots.front());
  if (ready_) render();
  return added;
}

std::string CanvasEngine::layersJson() const { return scene_.layersJson(); }

}  // namespace figma
