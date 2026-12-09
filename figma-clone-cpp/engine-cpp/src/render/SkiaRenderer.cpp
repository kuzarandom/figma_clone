#include "render/SkiaRenderer.hpp"

#include <GLES3/gl3.h>
#include <emscripten/html5_webgl.h>

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdio>
#include <unordered_map>
#include <vector>

#define STB_TRUETYPE_IMPLEMENTATION
#include "stb_truetype.h"
#include "render/SarabunFont.inc"

namespace figma {
namespace {

const char* kGridVs = R"glsl(#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
)glsl";

const char* kGridFs = R"glsl(#version 300 es
precision highp float;
uniform vec2 u_pan;
uniform float u_zoom;
uniform vec2 u_css;
uniform float u_dpr;
out vec4 fragColor;

float gridLine(vec2 world, float spacing) {
  vec2 coord = world / spacing;
  vec2 deriv = max(fwidth(coord), vec2(1e-4));
  vec2 grid = abs(fract(coord - 0.5) - 0.5) / deriv;
  float line = 1.0 - min(min(grid.x, grid.y), 1.0);
  float fade = smoothstep(6.0, 14.0, spacing * u_zoom);
  return line * fade;
}

void main() {
  vec2 screen = vec2(gl_FragCoord.x / u_dpr, u_css.y - (gl_FragCoord.y / u_dpr));
  vec2 world = (screen - u_pan) / max(u_zoom, 0.02);
  float minor = gridLine(world, 16.0);
  float major = gridLine(world, 80.0);
  vec3 bg = vec3(0.1176, 0.1176, 0.1176);
  float shade = max(minor * 0.045, major * 0.10);
  fragColor = vec4(mix(bg, vec3(0.85), shade), 1.0);
}
)glsl";

const char* kRectVs = R"glsl(#version 300 es
layout(location = 0) in vec2 a_uv;
uniform vec2 u_origin;
uniform vec2 u_axisX;
uniform vec2 u_axisY;
uniform vec2 u_pan;
uniform float u_zoom;
uniform vec2 u_css;
out vec2 v_uv;
void main() {
  vec2 world = u_origin + a_uv.x * u_axisX + a_uv.y * u_axisY;
  vec2 screen = world * u_zoom + u_pan;
  float ndcX = (screen.x / u_css.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (screen.y / u_css.y) * 2.0;
  v_uv = a_uv;
  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
}
)glsl";

const char* kRectFs = R"glsl(#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec2 u_size;
uniform vec4 u_color;
uniform float u_stroke;
uniform float u_radius;
uniform int u_kind;
out vec4 fragColor;

bool insideRound(vec2 uv) {
  if (u_radius <= 0.0 || u_kind != 0) return true;
  vec2 p = uv * u_size;
  vec2 halfSize = u_size * 0.5;
  vec2 q = abs(p - halfSize) - (halfSize - vec2(u_radius));
  float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_radius;
  return dist <= 0.0;
}

bool insideShape(vec2 uv) {
  vec2 p = uv * 2.0 - 1.0;
  if (u_kind == 1) return dot(p, p) <= 1.0;
  if (u_kind == 3) {
    vec2 q = abs(p);
    return max(q.x * 0.8660254 + q.y * 0.5, q.y) <= 0.92;
  }
  if (u_kind == 4) {
    float ang = atan(p.y, p.x) + 1.5707963;
    float sector = 6.2831853 / 5.0;
    float t = abs(fract(ang / sector) - 0.5) * 2.0;
    float radius = mix(0.42, 1.0, t);
    return length(p) <= radius * 0.95;
  }
  if (u_kind == 5) return false;
  if (u_kind == 7) {
    if (uv.x < 0.72) return abs(uv.y - 0.5) < 0.16;
    float t = (uv.x - 0.72) / 0.28;
    return abs(uv.y - 0.5) < mix(0.5, 0.0, t);
  }
  if (u_kind == 8) {
    if (uv.y < 0.72) return abs(uv.x - 0.5) < 0.16;
    float t = (uv.y - 0.72) / 0.28;
    return abs(uv.x - 0.5) < mix(0.5, 0.0, t);
  }
  return true;
}

void main() {
  if (!insideRound(v_uv) || !insideShape(v_uv)) discard;
  if (u_kind == 2 || u_stroke > 0.0) {
    vec2 px = v_uv * u_size;
    float s = u_kind == 2 ? max(u_stroke, 1.0) : u_stroke;
    bool rim = px.x < s || px.y < s || px.x > u_size.x - s || px.y > u_size.y - s;
    if (u_kind == 1) {
      vec2 q = v_uv * 2.0 - 1.0;
      vec2 inset = vec2(s / max(u_size.x, 1.0), s / max(u_size.y, 1.0)) * 2.0;
      vec2 denom = max(vec2(1.0) - inset, vec2(0.2));
      rim = dot(q / denom, q / denom) > 1.0;
    }
    if (u_kind == 2 && !rim) discard;
    if (u_kind != 2 && u_stroke > 0.0 && !rim) discard;
  }
  vec4 color = u_color;
  if (u_kind == 6) {
    float cross = min(abs(v_uv.x - v_uv.y), abs(v_uv.x + v_uv.y - 1.0));
    if (cross < 0.02) color.rgb *= 0.55;
  }
  fragColor = color;
}
)glsl";

const char* kPathVs = R"glsl(#version 300 es
layout(location = 0) in vec2 a_world;
uniform vec2 u_pan;
uniform float u_zoom;
uniform vec2 u_css;
void main() {
  vec2 screen = a_world * u_zoom + u_pan;
  float ndcX = (screen.x / u_css.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (screen.y / u_css.y) * 2.0;
  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
}
)glsl";

const char* kPathFs = R"glsl(#version 300 es
precision highp float;
uniform vec4 u_color;
out vec4 fragColor;
void main() { fragColor = u_color; }
)glsl";

const char* kTextVs = R"glsl(#version 300 es
layout(location = 0) in vec2 a_world;
layout(location = 1) in vec2 a_uv;
uniform vec2 u_pan;
uniform float u_zoom;
uniform vec2 u_css;
out vec2 v_uv;
void main() {
  vec2 screen = a_world * u_zoom + u_pan;
  float ndcX = (screen.x / u_css.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (screen.y / u_css.y) * 2.0;
  v_uv = a_uv;
  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
}
)glsl";

const char* kTextFs = R"glsl(#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_atlas;
uniform vec4 u_color;
out vec4 fragColor;
void main() {
  float coverage = texture(u_atlas, v_uv).a;
  fragColor = vec4(u_color.rgb, u_color.a * coverage);
}
)glsl";

GLuint compileShader(GLenum type, const char* source) {
  const GLuint shader = glCreateShader(type);
  glShaderSource(shader, 1, &source, nullptr);
  glCompileShader(shader);
  GLint ok = 0;
  glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
  if (!ok) {
    char log[1024];
    glGetShaderInfoLog(shader, 1024, nullptr, log);
    std::printf("shader compile failed: %s\n", log);
    glDeleteShader(shader);
    return 0;
  }
  return shader;
}

GLuint linkProgram(const char* vsSource, const char* fsSource) {
  const GLuint vs = compileShader(GL_VERTEX_SHADER, vsSource);
  const GLuint fs = compileShader(GL_FRAGMENT_SHADER, fsSource);
  if (vs == 0 || fs == 0) {
    if (vs != 0) glDeleteShader(vs);
    if (fs != 0) glDeleteShader(fs);
    return 0;
  }
  const GLuint program = glCreateProgram();
  glAttachShader(program, vs);
  glAttachShader(program, fs);
  glLinkProgram(program);
  glDeleteShader(vs);
  glDeleteShader(fs);
  GLint ok = 0;
  glGetProgramiv(program, GL_LINK_STATUS, &ok);
  if (!ok) {
    char log[1024];
    glGetProgramInfoLog(program, 1024, nullptr, log);
    std::printf("program link failed: %s\n", log);
    glDeleteProgram(program);
    return 0;
  }
  return program;
}

struct RectUniforms {
  GLint origin = -1;
  GLint size = -1;
  GLint pan = -1;
  GLint zoom = -1;
  GLint css = -1;
  GLint color = -1;
  GLint stroke = -1;
  GLint radius = -1;
  GLint kind = -1;
  GLint axisX = -1;
  GLint axisY = -1;
};

struct PathUniforms {
  GLint pan = -1;
  GLint zoom = -1;
  GLint css = -1;
  GLint color = -1;
};

struct GridUniforms {
  GLint pan = -1;
  GLint zoom = -1;
  GLint css = -1;
  GLint dpr = -1;
};

struct TextUniforms {
  GLint pan = -1;
  GLint zoom = -1;
  GLint css = -1;
  GLint color = -1;
};

struct Glyph {
  float x0 = 0.f;
  float y0 = 0.f;
  float x1 = 0.f;
  float y1 = 0.f;
  float u0 = 0.f;
  float v0 = 0.f;
  float u1 = 0.f;
  float v1 = 0.f;
  float advance = 0.f;
};

struct Scissor {
  int x = 0;
  int y = 0;
  int w = 0;
  int h = 0;
};

constexpr int kAtlas = 1024;
constexpr float kBakePx = 48.f;

}  // namespace

struct SkiaRenderer::GlState {
  EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context = 0;
  GLuint gridProgram = 0;
  GLuint rectProgram = 0;
  GLuint pathProgram = 0;
  GLuint gridVao = 0;
  GLuint rectVao = 0;
  GLuint rectVbo = 0;
  GLuint pathVao = 0;
  GLuint pathVbo = 0;
  GLuint textProgram = 0;
  GLuint textVao = 0;
  GLuint textVbo = 0;
  GLuint atlasTex = 0;
  GridUniforms grid;
  RectUniforms rect;
  PathUniforms path;
  TextUniforms text;
  int cssWidth = 1;
  int cssHeight = 1;
  float dpr = 1.f;
  float panX = 0.f;
  float panY = 0.f;
  float zoom = 1.f;
  bool ready = false;
  bool fontReady = false;
  stbtt_fontinfo font{};
  std::vector<unsigned char> atlas;
  std::unordered_map<int, Glyph> glyphs;
  int penX = 1;
  int penY = 1;
  int rowH = 0;
  bool atlasDirty = false;
  std::vector<Scissor> clips;
};

SkiaRenderer::SkiaRenderer() : gl_(std::make_unique<GlState>()) {}

SkiaRenderer::~SkiaRenderer() {
  if (!gl_ || gl_->context == 0) return;
  emscripten_webgl_make_context_current(gl_->context);
  if (gl_->pathVbo != 0) glDeleteBuffers(1, &gl_->pathVbo);
  if (gl_->pathVao != 0) glDeleteVertexArrays(1, &gl_->pathVao);
  if (gl_->rectVbo != 0) glDeleteBuffers(1, &gl_->rectVbo);
  if (gl_->rectVao != 0) glDeleteVertexArrays(1, &gl_->rectVao);
  if (gl_->gridVao != 0) glDeleteVertexArrays(1, &gl_->gridVao);
  if (gl_->atlasTex != 0) glDeleteTextures(1, &gl_->atlasTex);
  if (gl_->textVbo != 0) glDeleteBuffers(1, &gl_->textVbo);
  if (gl_->textVao != 0) glDeleteVertexArrays(1, &gl_->textVao);
  if (gl_->textProgram != 0) glDeleteProgram(gl_->textProgram);
  if (gl_->pathProgram != 0) glDeleteProgram(gl_->pathProgram);
  if (gl_->rectProgram != 0) glDeleteProgram(gl_->rectProgram);
  if (gl_->gridProgram != 0) glDeleteProgram(gl_->gridProgram);
  emscripten_webgl_destroy_context(gl_->context);
  gl_->context = 0;
  gl_->ready = false;
}

bool SkiaRenderer::init(const std::string& canvasSelector) {
  EmscriptenWebGLContextAttributes attrs;
  emscripten_webgl_init_context_attributes(&attrs);
  attrs.majorVersion = 2;
  attrs.minorVersion = 0;
  attrs.alpha = EM_FALSE;
  attrs.depth = EM_FALSE;
  attrs.stencil = EM_TRUE;
  attrs.antialias = EM_TRUE;
  attrs.premultipliedAlpha = EM_FALSE;

  const EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context =
      emscripten_webgl_create_context(canvasSelector.c_str(), &attrs);
  if (context == 0) {
    std::printf("WebGL2 context failed for %s\n", canvasSelector.c_str());
    return false;
  }
  if (emscripten_webgl_make_context_current(context) != EMSCRIPTEN_RESULT_SUCCESS) {
    emscripten_webgl_destroy_context(context);
    return false;
  }

  gl_->context = context;
  gl_->gridProgram = linkProgram(kGridVs, kGridFs);
  gl_->rectProgram = linkProgram(kRectVs, kRectFs);
  gl_->pathProgram = linkProgram(kPathVs, kPathFs);
  gl_->textProgram = linkProgram(kTextVs, kTextFs);
  if (gl_->gridProgram == 0 || gl_->rectProgram == 0 || gl_->pathProgram == 0) return false;

  gl_->grid.pan = glGetUniformLocation(gl_->gridProgram, "u_pan");
  gl_->grid.zoom = glGetUniformLocation(gl_->gridProgram, "u_zoom");
  gl_->grid.css = glGetUniformLocation(gl_->gridProgram, "u_css");
  gl_->grid.dpr = glGetUniformLocation(gl_->gridProgram, "u_dpr");

  gl_->rect.origin = glGetUniformLocation(gl_->rectProgram, "u_origin");
  gl_->rect.size = glGetUniformLocation(gl_->rectProgram, "u_size");
  gl_->rect.axisX = glGetUniformLocation(gl_->rectProgram, "u_axisX");
  gl_->rect.axisY = glGetUniformLocation(gl_->rectProgram, "u_axisY");
  gl_->rect.pan = glGetUniformLocation(gl_->rectProgram, "u_pan");
  gl_->rect.zoom = glGetUniformLocation(gl_->rectProgram, "u_zoom");
  gl_->rect.css = glGetUniformLocation(gl_->rectProgram, "u_css");
  gl_->rect.color = glGetUniformLocation(gl_->rectProgram, "u_color");
  gl_->rect.stroke = glGetUniformLocation(gl_->rectProgram, "u_stroke");
  gl_->rect.radius = glGetUniformLocation(gl_->rectProgram, "u_radius");
  gl_->rect.kind = glGetUniformLocation(gl_->rectProgram, "u_kind");
  gl_->path.pan = glGetUniformLocation(gl_->pathProgram, "u_pan");
  gl_->path.zoom = glGetUniformLocation(gl_->pathProgram, "u_zoom");
  gl_->path.css = glGetUniformLocation(gl_->pathProgram, "u_css");
  gl_->path.color = glGetUniformLocation(gl_->pathProgram, "u_color");
  if (gl_->textProgram != 0) {
    gl_->text.pan = glGetUniformLocation(gl_->textProgram, "u_pan");
    gl_->text.zoom = glGetUniformLocation(gl_->textProgram, "u_zoom");
    gl_->text.css = glGetUniformLocation(gl_->textProgram, "u_css");
    gl_->text.color = glGetUniformLocation(gl_->textProgram, "u_color");
  }

  glGenVertexArrays(1, &gl_->gridVao);
  glGenVertexArrays(1, &gl_->rectVao);
  glGenBuffers(1, &gl_->rectVbo);

  const float unitQuad[] = {0.f, 0.f, 1.f, 0.f, 0.f, 1.f, 1.f, 1.f};
  glBindVertexArray(gl_->rectVao);
  glBindBuffer(GL_ARRAY_BUFFER, gl_->rectVbo);
  glBufferData(GL_ARRAY_BUFFER, sizeof(unitQuad), unitQuad, GL_STATIC_DRAW);
  glEnableVertexAttribArray(0);
  glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 0, nullptr);
  glBindVertexArray(0);

  glGenVertexArrays(1, &gl_->pathVao);
  glGenBuffers(1, &gl_->pathVbo);
  glBindVertexArray(gl_->pathVao);
  glBindBuffer(GL_ARRAY_BUFFER, gl_->pathVbo);
  glEnableVertexAttribArray(0);
  glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 0, nullptr);
  glBindVertexArray(0);

  if (gl_->textProgram != 0) {
    glGenVertexArrays(1, &gl_->textVao);
    glGenBuffers(1, &gl_->textVbo);
    glBindVertexArray(gl_->textVao);
    glBindBuffer(GL_ARRAY_BUFFER, gl_->textVbo);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 4 * sizeof(float), nullptr);
    glEnableVertexAttribArray(1);
    glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, 4 * sizeof(float),
                          reinterpret_cast<void*>(2 * sizeof(float)));
    glBindVertexArray(0);
    glGenTextures(1, &gl_->atlasTex);
    glBindTexture(GL_TEXTURE_2D, gl_->atlasTex);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    gl_->atlas.assign(static_cast<size_t>(kAtlas * kAtlas * 4), 0);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, kAtlas, kAtlas, 0, GL_RGBA, GL_UNSIGNED_BYTE,
                 gl_->atlas.data());
    glBindTexture(GL_TEXTURE_2D, 0);
  }

  glDisable(GL_DEPTH_TEST);
  glEnable(GL_BLEND);
  glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);

  const GLubyte* version = glGetString(GL_VERSION);
  std::printf("WebGL renderer: %s\n", version != nullptr ? reinterpret_cast<const char*>(version) : "?");
  gl_->ready = true;
  return true;
}

void SkiaRenderer::resize(int cssWidth, int cssHeight, float devicePixelRatio) {
  gl_->cssWidth = std::max(1, cssWidth);
  gl_->cssHeight = std::max(1, cssHeight);
  gl_->dpr = devicePixelRatio < 1.f ? 1.f : devicePixelRatio;
}

void SkiaRenderer::beginFrame(float panX, float panY, float zoom) {
  if (!gl_->ready) return;
  emscripten_webgl_make_context_current(gl_->context);
  gl_->panX = panX;
  gl_->panY = panY;
  gl_->zoom = zoom < 0.02f ? 0.02f : zoom;

  const int fbWidth = std::max(1, static_cast<int>(std::lround(gl_->cssWidth * gl_->dpr)));
  const int fbHeight = std::max(1, static_cast<int>(std::lround(gl_->cssHeight * gl_->dpr)));
  glViewport(0, 0, fbWidth, fbHeight);
  gl_->clips.clear();
  glDisable(GL_SCISSOR_TEST);
  glClearColor(0.1176f, 0.1176f, 0.1176f, 1.f);
  glClear(GL_COLOR_BUFFER_BIT | GL_STENCIL_BUFFER_BIT);

  glUseProgram(gl_->gridProgram);
  glUniform2f(gl_->grid.pan, gl_->panX, gl_->panY);
  glUniform1f(gl_->grid.zoom, gl_->zoom);
  glUniform2f(gl_->grid.css, static_cast<float>(gl_->cssWidth), static_cast<float>(gl_->cssHeight));
  glUniform1f(gl_->grid.dpr, gl_->dpr);
  glBindVertexArray(gl_->gridVao);
  glDrawArrays(GL_TRIANGLES, 0, 3);
}

void SkiaRenderer::drawShape(int kind, float x, float y, float width, float height, float r,
                             float g, float b, float a, bool selected, bool hairline, float m00,
                             float m01, float m10, float m11, float radius, float contentStroke) {
  if (!gl_->ready || width <= 0.f || height <= 0.f) return;
  if (gl_->cssWidth < 1 || gl_->cssHeight < 1) return;

  glDisable(GL_STENCIL_TEST);
  glUseProgram(gl_->rectProgram);
  glUniform2f(gl_->rect.origin, x, y);
  glUniform2f(gl_->rect.axisX, m00 * width, m10 * width);
  glUniform2f(gl_->rect.axisY, m01 * height, m11 * height);
  glUniform2f(gl_->rect.size, width, height);
  glUniform2f(gl_->rect.pan, gl_->panX, gl_->panY);
  glUniform1f(gl_->rect.zoom, gl_->zoom);
  glUniform2f(gl_->rect.css, static_cast<float>(gl_->cssWidth), static_cast<float>(gl_->cssHeight));
  glUniform1i(gl_->rect.kind, kind);
  glUniform4f(gl_->rect.color, r, g, b, a);
  glUniform1f(gl_->rect.radius, std::max(0.f, radius));
  const float rim = contentStroke > 0.f ? contentStroke : (kind == 2 ? 1.5f / gl_->zoom : 0.f);
  glUniform1f(gl_->rect.stroke, rim);
  glBindVertexArray(gl_->rectVao);
  glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);

  if (!selected && !hairline) return;
  const float stroke = (selected ? 1.5f : 1.f) / gl_->zoom;
  if (selected) glUniform4f(gl_->rect.color, 0.051f, 0.600f, 1.f, 1.f);
  else glUniform4f(gl_->rect.color, 0.486f, 0.227f, 1.f, 1.f);
  glUniform1f(gl_->rect.stroke, stroke);
  glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
}

namespace {

struct Pt {
  float x = 0.f;
  float y = 0.f;
};

Pt mapPoint(Vec2 origin, Linear2 linear, float x, float y) {
  return {origin.x + linear.m00 * x + linear.m01 * y, origin.y + linear.m10 * x + linear.m11 * y};
}

void pushPt(std::vector<Pt>& contour, Pt point) {
  if (!contour.empty() && std::fabs(contour.back().x - point.x) < 1e-4f &&
      std::fabs(contour.back().y - point.y) < 1e-4f) {
    return;
  }
  contour.push_back(point);
}

float lineDistance(Pt point, Pt a, Pt b) {
  const float dx = b.x - a.x;
  const float dy = b.y - a.y;
  const float length = std::sqrt(dx * dx + dy * dy);
  if (length < 1e-4f) return std::hypot(point.x - a.x, point.y - a.y);
  return std::fabs((point.x - a.x) * dy - (point.y - a.y) * dx) / length;
}

void flattenQuad(Pt p0, Pt p1, Pt p2, std::vector<Pt>& out, int depth) {
  if (depth >= 8 || lineDistance(p1, p0, p2) < 0.35f) {
    pushPt(out, p2);
    return;
  }
  const Pt a{(p0.x + p1.x) * 0.5f, (p0.y + p1.y) * 0.5f};
  const Pt b{(p1.x + p2.x) * 0.5f, (p1.y + p2.y) * 0.5f};
  const Pt mid{(a.x + b.x) * 0.5f, (a.y + b.y) * 0.5f};
  flattenQuad(p0, a, mid, out, depth + 1);
  flattenQuad(mid, b, p2, out, depth + 1);
}

void flattenCubic(Pt p0, Pt p1, Pt p2, Pt p3, std::vector<Pt>& out, int depth) {
  if (depth >= 8 || (lineDistance(p1, p0, p3) < 0.35f && lineDistance(p2, p0, p3) < 0.35f)) {
    pushPt(out, p3);
    return;
  }
  const Pt a{(p0.x + p1.x) * 0.5f, (p0.y + p1.y) * 0.5f};
  const Pt b{(p1.x + p2.x) * 0.5f, (p1.y + p2.y) * 0.5f};
  const Pt c{(p2.x + p3.x) * 0.5f, (p2.y + p3.y) * 0.5f};
  const Pt d{(a.x + b.x) * 0.5f, (a.y + b.y) * 0.5f};
  const Pt e{(b.x + c.x) * 0.5f, (b.y + c.y) * 0.5f};
  const Pt mid{(d.x + e.x) * 0.5f, (d.y + e.y) * 0.5f};
  flattenCubic(p0, a, d, mid, out, depth + 1);
  flattenCubic(mid, e, c, p3, out, depth + 1);
}

std::vector<std::vector<Pt>> contoursOf(const SkPath& path, Vec2 origin, Linear2 linear) {
  std::vector<std::vector<Pt>> contours;
  std::vector<Pt> current;
  Pt pen = {origin.x, origin.y};
  Pt start = pen;
  bool open = false;
  auto flush = [&]() {
    if (current.size() >= 2) contours.push_back(std::move(current));
    current.clear();
    open = false;
  };
  for (const SkPath::Verb& verb : path.verbs()) {
    if (verb.op == SkPath::Op::Move) {
      flush();
      pen = mapPoint(origin, linear, verb.data[0], verb.data[1]);
      start = pen;
      pushPt(current, pen);
      open = true;
    } else if (verb.op == SkPath::Op::Line) {
      pen = mapPoint(origin, linear, verb.data[0], verb.data[1]);
      if (!open) {
        start = pen;
        open = true;
      }
      pushPt(current, pen);
    } else if (verb.op == SkPath::Op::Quad) {
      const Pt c1 = mapPoint(origin, linear, verb.data[0], verb.data[1]);
      const Pt end = mapPoint(origin, linear, verb.data[2], verb.data[3]);
      if (!open) {
        pushPt(current, pen);
        start = pen;
        open = true;
      }
      flattenQuad(pen, c1, end, current, 0);
      pen = end;
    } else if (verb.op == SkPath::Op::Cubic) {
      const Pt c1 = mapPoint(origin, linear, verb.data[0], verb.data[1]);
      const Pt c2 = mapPoint(origin, linear, verb.data[2], verb.data[3]);
      const Pt end = mapPoint(origin, linear, verb.data[4], verb.data[5]);
      if (!open) {
        pushPt(current, pen);
        start = pen;
        open = true;
      }
      flattenCubic(pen, c1, c2, end, current, 0);
      pen = end;
    } else if (open) {
      pushPt(current, start);
      flush();
      pen = start;
    }
    if (current.size() > 20000) flush();
  }
  flush();
  return contours;
}

float cross(Pt a, Pt b, Pt c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

void emitTri(std::vector<float>& out, Pt a, Pt b, Pt c) {
  out.push_back(a.x);
  out.push_back(a.y);
  out.push_back(b.x);
  out.push_back(b.y);
  out.push_back(c.x);
  out.push_back(c.y);
}

void earClip(std::vector<Pt> poly, std::vector<float>& out) {
  if (poly.size() >= 2 && std::fabs(poly.front().x - poly.back().x) < 1e-3f &&
      std::fabs(poly.front().y - poly.back().y) < 1e-3f) {
    poly.pop_back();
  }
  if (poly.size() < 3) return;
  double area = 0.0;
  for (size_t i = 0; i < poly.size(); ++i) {
    const Pt a = poly[i];
    const Pt b = poly[(i + 1) % poly.size()];
    area += static_cast<double>(a.x) * b.y - static_cast<double>(b.x) * a.y;
  }
  const float wind = area >= 0.0 ? 1.f : -1.f;
  int guard = 0;
  while (poly.size() > 3 && guard++ < 8000) {
    bool clipped = false;
    for (size_t i = 0; i < poly.size(); ++i) {
      const size_t n = poly.size();
      const Pt a = poly[(i + n - 1) % n];
      const Pt b = poly[i];
      const Pt c = poly[(i + 1) % n];
      if (cross(a, b, c) * wind <= 0.f) continue;
      bool contains = false;
      for (size_t j = 0; j < n; ++j) {
        if (j == (i + n - 1) % n || j == i || j == (i + 1) % n) continue;
        const Pt p = poly[j];
        const float c1 = cross(a, b, p);
        const float c2 = cross(b, c, p);
        const float c3 = cross(c, a, p);
        if (c1 * wind >= -1e-4f && c2 * wind >= -1e-4f && c3 * wind >= -1e-4f) {
          contains = true;
          break;
        }
      }
      if (contains) continue;
      emitTri(out, a, b, c);
      poly.erase(poly.begin() + static_cast<std::ptrdiff_t>(i));
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (poly.size() == 3) {
    emitTri(out, poly[0], poly[1], poly[2]);
    return;
  }
  for (size_t i = 1; i + 1 < poly.size(); ++i) emitTri(out, poly[0], poly[i], poly[i + 1]);
}

void strokeQuads(const std::vector<Pt>& contour, float width, int align, std::vector<float>& out) {
  if (contour.size() < 2 || width <= 0.f) return;
  double area = 0.0;
  for (size_t i = 0; i + 1 < contour.size(); ++i) {
    area += static_cast<double>(contour[i].x) * contour[i + 1].y -
            static_cast<double>(contour[i + 1].x) * contour[i].y;
  }
  const float inward = area >= 0.0 ? 1.f : -1.f;
  for (size_t i = 0; i + 1 < contour.size(); ++i) {
    const Pt a = contour[i];
    const Pt b = contour[i + 1];
    const float dx = b.x - a.x;
    const float dy = b.y - a.y;
    const float length = std::sqrt(dx * dx + dy * dy);
    if (length < 1e-4f) continue;
    const float lx = -dy / length;
    const float ly = dx / length;
    float ox = 0.f;
    float oy = 0.f;
    const float hx = lx * width * 0.5f;
    const float hy = ly * width * 0.5f;
    if (align == 0) {
      ox = lx * inward * width * 0.5f;
      oy = ly * inward * width * 0.5f;
    } else if (align == 2) {
      ox = -lx * inward * width * 0.5f;
      oy = -ly * inward * width * 0.5f;
    }
    const Pt p0{a.x + ox + hx, a.y + oy + hy};
    const Pt p1{b.x + ox + hx, b.y + oy + hy};
    const Pt p2{b.x + ox - hx, b.y + oy - hy};
    const Pt p3{a.x + ox - hx, a.y + oy - hy};
    emitTri(out, p0, p1, p2);
    emitTri(out, p0, p2, p3);
  }
}

void drawBuffer(GLuint vbo, const std::vector<float>& xy) {
  glBindBuffer(GL_ARRAY_BUFFER, vbo);
  glBufferData(GL_ARRAY_BUFFER, static_cast<GLsizeiptr>(xy.size() * sizeof(float)), xy.data(),
               GL_DYNAMIC_DRAW);
  glDrawArrays(GL_TRIANGLES, 0, static_cast<GLsizei>(xy.size() / 2));
}

}  // namespace

void SkiaRenderer::drawPaths(const std::vector<SkPath>& paths, Vec2 origin, Linear2 linear, bool stroke) {
  if (!gl_->ready || paths.empty() || gl_->cssWidth < 1 || gl_->cssHeight < 1) return;
  glUseProgram(gl_->pathProgram);
  glUniform2f(gl_->path.pan, gl_->panX, gl_->panY);
  glUniform1f(gl_->path.zoom, gl_->zoom);
  glUniform2f(gl_->path.css, static_cast<float>(gl_->cssWidth), static_cast<float>(gl_->cssHeight));
  glBindVertexArray(gl_->pathVao);

  for (const SkPath& path : paths) {
    const auto contours = contoursOf(path, origin, linear);
    if (contours.empty()) continue;
    if (!stroke) {
      if (path.alpha() <= 0.f) continue;
      std::vector<float> triangles;
      for (const auto& contour : contours) {
        if (contour.size() < 3) continue;
        const Pt pivot = contour.front();
        for (size_t i = 1; i + 1 < contour.size(); ++i) {
          emitTri(triangles, pivot, contour[i], contour[i + 1]);
        }
      }
      if (triangles.size() < 6) continue;
      glEnable(GL_STENCIL_TEST);
      glStencilMask(0xFF);
      const GLboolean scissorWasOn = glIsEnabled(GL_SCISSOR_TEST);
      if (scissorWasOn) glDisable(GL_SCISSOR_TEST);
      glClear(GL_STENCIL_BUFFER_BIT);
      if (scissorWasOn) glEnable(GL_SCISSOR_TEST);
      glColorMask(GL_FALSE, GL_FALSE, GL_FALSE, GL_FALSE);
      glStencilFunc(GL_ALWAYS, 0, 0xFF);
      if (path.getFillType() == SkPathFillType::kEvenOdd) glStencilOp(GL_KEEP, GL_KEEP, GL_INVERT);
      else {
        glStencilOpSeparate(GL_FRONT, GL_KEEP, GL_KEEP, GL_INCR_WRAP);
        glStencilOpSeparate(GL_BACK, GL_KEEP, GL_KEEP, GL_DECR_WRAP);
      }
      drawBuffer(gl_->pathVbo, triangles);
      float minX = triangles[0];
      float minY = triangles[1];
      float maxX = triangles[0];
      float maxY = triangles[1];
      for (size_t i = 0; i + 1 < triangles.size(); i += 2) {
        minX = std::min(minX, triangles[i]);
        maxX = std::max(maxX, triangles[i]);
        minY = std::min(minY, triangles[i + 1]);
        maxY = std::max(maxY, triangles[i + 1]);
      }
      const float cover[] = {minX, minY, maxX, minY, minX, maxY, minX, maxY, maxX, minY, maxX, maxY};
      glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
      glStencilFunc(GL_NOTEQUAL, 0, 0xFF);
      glStencilOp(GL_KEEP, GL_KEEP, GL_ZERO);
      glUniform4f(gl_->path.color, path.red(), path.green(), path.blue(), path.alpha());
      glBindBuffer(GL_ARRAY_BUFFER, gl_->pathVbo);
      glBufferData(GL_ARRAY_BUFFER, sizeof(cover), cover, GL_DYNAMIC_DRAW);
      glDrawArrays(GL_TRIANGLES, 0, 6);
      glDisable(GL_STENCIL_TEST);
      continue;
    }
    const float width = path.strokeWidth() > 0.f ? path.strokeWidth() : 1.f / gl_->zoom;
    std::vector<float> quads;
    for (const auto& contour : contours) strokeQuads(contour, width, path.strokeAlign(), quads);
    if (quads.size() < 6 || path.alpha() <= 0.f) continue;
    glDisable(GL_STENCIL_TEST);
    glUniform4f(gl_->path.color, path.red(), path.green(), path.blue(), path.alpha());
    drawBuffer(gl_->pathVbo, quads);
  }

  glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
  glDisable(GL_STENCIL_TEST);
  glStencilOp(GL_KEEP, GL_KEEP, GL_KEEP);
}

namespace {

int nextCodepoint(const std::string& text, size_t& index) {
  if (index >= text.size()) return 0;
  const unsigned char c0 = static_cast<unsigned char>(text[index++]);
  if (c0 < 0x80) return c0;
  if ((c0 & 0xE0) == 0xC0 && index < text.size()) {
    const unsigned char c1 = static_cast<unsigned char>(text[index++]);
    return ((c0 & 0x1F) << 6) | (c1 & 0x3F);
  }
  if ((c0 & 0xF0) == 0xE0 && index + 1 < text.size()) {
    const unsigned char c1 = static_cast<unsigned char>(text[index++]);
    const unsigned char c2 = static_cast<unsigned char>(text[index++]);
    return ((c0 & 0x0F) << 12) | ((c1 & 0x3F) << 6) | (c2 & 0x3F);
  }
  if ((c0 & 0xF8) == 0xF0 && index + 2 < text.size()) {
    const unsigned char c1 = static_cast<unsigned char>(text[index++]);
    const unsigned char c2 = static_cast<unsigned char>(text[index++]);
    const unsigned char c3 = static_cast<unsigned char>(text[index++]);
    return ((c0 & 0x07) << 18) | ((c1 & 0x3F) << 12) | ((c2 & 0x3F) << 6) | (c3 & 0x3F);
  }
  return c0;
}

}  // namespace

bool SkiaRenderer::prepareFont() {
  if (gl_->fontReady) return true;
  if (stbtt_InitFont(&gl_->font, kSarabun, stbtt_GetFontOffsetForIndex(kSarabun, 0)) == 0) return false;
  gl_->fontReady = true;
  return true;
}

const void* SkiaRenderer::bakeGlyph(int codepoint) {
  const auto found = gl_->glyphs.find(codepoint);
  if (found != gl_->glyphs.end()) return &found->second;
  const float scale = stbtt_ScaleForPixelHeight(&gl_->font, kBakePx);
  int advance = 0;
  int lsb = 0;
  stbtt_GetCodepointHMetrics(&gl_->font, codepoint, &advance, &lsb);
  int x0 = 0;
  int y0 = 0;
  int x1 = 0;
  int y1 = 0;
  stbtt_GetCodepointBitmapBox(&gl_->font, codepoint, scale, scale, &x0, &y0, &x1, &y1);
  Glyph glyph;
  glyph.advance = static_cast<float>(advance) * scale;
  const int gw = std::max(0, x1 - x0);
  const int gh = std::max(0, y1 - y0);
  glyph.x0 = static_cast<float>(x0);
  glyph.y0 = static_cast<float>(y0);
  glyph.x1 = static_cast<float>(x1);
  glyph.y1 = static_cast<float>(y1);
  if (gw > 0 && gh > 0 && gw < kAtlas && gh < kAtlas) {
    if (gl_->penX + gw + 1 >= kAtlas) {
      gl_->penX = 1;
      gl_->penY += gl_->rowH + 1;
      gl_->rowH = 0;
    }
    if (gl_->penY + gh + 1 < kAtlas) {
      std::vector<unsigned char> bitmap(static_cast<size_t>(gw * gh));
      stbtt_MakeCodepointBitmap(&gl_->font, bitmap.data(), gw, gh, gw, scale, scale, codepoint);
      for (int row = 0; row < gh; ++row) {
        unsigned char* dst = gl_->atlas.data() + ((gl_->penY + row) * kAtlas + gl_->penX) * 4;
        const unsigned char* src = bitmap.data() + row * gw;
        for (int col = 0; col < gw; ++col) {
          const unsigned char coverage = src[col];
          dst[col * 4] = coverage;
          dst[col * 4 + 1] = coverage;
          dst[col * 4 + 2] = coverage;
          dst[col * 4 + 3] = coverage;
        }
      }
      glyph.u0 = static_cast<float>(gl_->penX) / static_cast<float>(kAtlas);
      glyph.v0 = static_cast<float>(gl_->penY) / static_cast<float>(kAtlas);
      glyph.u1 = static_cast<float>(gl_->penX + gw) / static_cast<float>(kAtlas);
      glyph.v1 = static_cast<float>(gl_->penY + gh) / static_cast<float>(kAtlas);
      gl_->penX += gw + 1;
      gl_->rowH = std::max(gl_->rowH, gh);
      gl_->atlasDirty = true;
    }
  }
  const auto inserted = gl_->glyphs.emplace(codepoint, glyph);
  return &inserted.first->second;
}

void SkiaRenderer::drawText(const std::string& utf8, float fontSize, float maxWidth, int align,
                            Vec2 origin, Linear2 linear, Color color) {
  // The engine is GLES3, not linked Skia. The TTF is compiled into the wasm binary,
  // which is the Emscripten equivalent of:
  //   sk_sp<SkData> data = SkData::MakeWithCopy(kSarabun, kSarabunSize);
  //   sk_sp<SkTypeface> face = SkTypeface::MakeFromData(data);
  //   SkFont font(face, fontSize);
  //   canvas->drawSimpleText(utf8.data(), utf8.size(), SkTextEncoding::kUTF8, 0, fontSize, font, paint);
  // A file load after `emcc --embed-file assets/Sarabun-Regular.ttf` is:
  //   sk_sp<SkData> data = SkData::MakeFromFileName("assets/Sarabun-Regular.ttf");
  if (!gl_->ready || gl_->textProgram == 0 || utf8.empty() || fontSize <= 0.f) return;
  if (!prepareFont()) return;

  std::vector<int> cps;
  cps.reserve(utf8.size());
  for (size_t i = 0; i < utf8.size();) {
    const int cp = nextCodepoint(utf8, i);
    if (cp != '\r') cps.push_back(cp);
  }
  for (int cp : cps) {
    if (cp > 32) bakeGlyph(cp);
  }

  int ascent = 0;
  int descent = 0;
  int lineGap = 0;
  stbtt_GetFontVMetrics(&gl_->font, &ascent, &descent, &lineGap);
  const float bakeScale = stbtt_ScaleForPixelHeight(&gl_->font, kBakePx);
  const float drawScale = fontSize / kBakePx;
  const float baseline = static_cast<float>(ascent) * bakeScale * drawScale;
  const float lineHeight = fontSize * 1.45f;
  const auto advanceOf = [&](int cp) {
    const Glyph* glyph = static_cast<const Glyph*>(bakeGlyph(cp));
    return glyph == nullptr ? 0.f : glyph->advance * drawScale;
  };

  std::vector<float> verts;
  verts.reserve(cps.size() * 24);
  float penY = 0.f;
  size_t cursor = 0;
  while (cursor < cps.size()) {
    if (cps[cursor] == '\n') {
      penY += lineHeight;
      ++cursor;
      continue;
    }
    size_t end = cursor;
    float width = 0.f;
    size_t lastBreak = cursor;
    while (end < cps.size() && cps[end] != '\n') {
      const float adv = advanceOf(cps[end]);
      if (maxWidth > 1.f && width + adv > maxWidth && end > cursor) break;
      width += adv;
      if (cps[end] == ' ') lastBreak = end + 1;
      ++end;
    }
    if (end < cps.size() && cps[end] != '\n' && lastBreak > cursor && lastBreak < end) {
      end = lastBreak;
      width = 0.f;
      for (size_t i = cursor; i < end; ++i) width += advanceOf(cps[i]);
    }
    float shift = 0.f;
    if (maxWidth > 1.f && align == 1) shift = std::max(0.f, (maxWidth - width) * 0.5f);
    if (maxWidth > 1.f && align == 2) shift = std::max(0.f, maxWidth - width);
    float penX = shift;
    for (size_t i = cursor; i < end; ++i) {
      const Glyph* glyph = static_cast<const Glyph*>(bakeGlyph(cps[i]));
      if (glyph != nullptr && glyph->u1 > glyph->u0 && glyph->v1 > glyph->v0) {
        const float x0 = penX + glyph->x0 * drawScale;
        const float y0 = penY + baseline + glyph->y0 * drawScale;
        const float x1 = penX + glyph->x1 * drawScale;
        const float y1 = penY + baseline + glyph->y1 * drawScale;
        const float lx[4] = {x0, x1, x0, x1};
        const float ly[4] = {y0, y0, y1, y1};
        const float u[4] = {glyph->u0, glyph->u1, glyph->u0, glyph->u1};
        const float v[4] = {glyph->v0, glyph->v0, glyph->v1, glyph->v1};
        const int order[6] = {0, 1, 2, 2, 1, 3};
        for (int corner : order) {
          const float wx = origin.x + linear.m00 * lx[corner] + linear.m01 * ly[corner];
          const float wy = origin.y + linear.m10 * lx[corner] + linear.m11 * ly[corner];
          verts.push_back(wx);
          verts.push_back(wy);
          verts.push_back(u[corner]);
          verts.push_back(v[corner]);
        }
      }
      if (glyph != nullptr) penX += glyph->advance * drawScale;
    }
    penY += lineHeight;
    cursor = end;
    if (cursor < cps.size() && cps[cursor] == ' ') ++cursor;
  }
  if (verts.size() < 24) return;

  if (gl_->atlasDirty) {
    glBindTexture(GL_TEXTURE_2D, gl_->atlasTex);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, kAtlas, kAtlas, GL_RGBA, GL_UNSIGNED_BYTE, gl_->atlas.data());
    gl_->atlasDirty = false;
  }
  glDisable(GL_STENCIL_TEST);
  glUseProgram(gl_->textProgram);
  glUniform2f(gl_->text.pan, gl_->panX, gl_->panY);
  glUniform1f(gl_->text.zoom, gl_->zoom);
  glUniform2f(gl_->text.css, static_cast<float>(gl_->cssWidth), static_cast<float>(gl_->cssHeight));
  glUniform4f(gl_->text.color, color.r, color.g, color.b, color.a);
  glActiveTexture(GL_TEXTURE0);
  glBindTexture(GL_TEXTURE_2D, gl_->atlasTex);
  glBindVertexArray(gl_->textVao);
  glBindBuffer(GL_ARRAY_BUFFER, gl_->textVbo);
  glBufferData(GL_ARRAY_BUFFER, static_cast<GLsizeiptr>(verts.size() * sizeof(float)), verts.data(),
               GL_DYNAMIC_DRAW);
  glDrawArrays(GL_TRIANGLES, 0, static_cast<GLsizei>(verts.size() / 4));
  glBindVertexArray(0);
}

void SkiaRenderer::pushClip(float x, float y, float width, float height, float m00, float m01,
                            float m10, float m11) {
  if (!gl_->ready || width <= 0.f || height <= 0.f) {
    gl_->clips.push_back(gl_->clips.empty() ? Scissor{} : gl_->clips.back());
    return;
  }
  const float lx[4] = {0.f, width, width, 0.f};
  const float ly[4] = {0.f, 0.f, height, height};
  float minX = 1.0e9f;
  float minY = 1.0e9f;
  float maxX = -1.0e9f;
  float maxY = -1.0e9f;
  for (int i = 0; i < 4; ++i) {
    const float wx = x + m00 * lx[i] + m01 * ly[i];
    const float wy = y + m10 * lx[i] + m11 * ly[i];
    const float sx = wx * gl_->zoom + gl_->panX;
    const float sy = wy * gl_->zoom + gl_->panY;
    minX = std::min(minX, sx);
    maxX = std::max(maxX, sx);
    minY = std::min(minY, sy);
    maxY = std::max(maxY, sy);
  }
  const int fbW = std::max(1, static_cast<int>(std::lround(gl_->cssWidth * gl_->dpr)));
  const int fbH = std::max(1, static_cast<int>(std::lround(gl_->cssHeight * gl_->dpr)));
  int gx = static_cast<int>(std::floor(minX * gl_->dpr));
  int gy = fbH - static_cast<int>(std::ceil(maxY * gl_->dpr));
  int gw = static_cast<int>(std::ceil(maxX * gl_->dpr)) - static_cast<int>(std::floor(minX * gl_->dpr));
  int gh = static_cast<int>(std::ceil(maxY * gl_->dpr)) - static_cast<int>(std::floor(minY * gl_->dpr));
  if (!gl_->clips.empty()) {
    const Scissor& parent = gl_->clips.back();
    const int right = std::min(gx + gw, parent.x + parent.w);
    const int top = std::min(gy + gh, parent.y + parent.h);
    gx = std::max(gx, parent.x);
    gy = std::max(gy, parent.y);
    gw = right - gx;
    gh = top - gy;
  }
  gx = std::max(0, gx);
  gy = std::max(0, gy);
  gw = std::max(0, std::min(gw, fbW - gx));
  gh = std::max(0, std::min(gh, fbH - gy));
  gl_->clips.push_back(Scissor{gx, gy, gw, gh});
  glEnable(GL_SCISSOR_TEST);
  glScissor(gx, gy, gw, gh);
}

void SkiaRenderer::popClip() {
  if (gl_->clips.empty()) return;
  gl_->clips.pop_back();
  if (gl_->clips.empty()) {
    glDisable(GL_SCISSOR_TEST);
    return;
  }
  const Scissor& clip = gl_->clips.back();
  glEnable(GL_SCISSOR_TEST);
  glScissor(clip.x, clip.y, clip.w, clip.h);
}

}  // namespace figma
