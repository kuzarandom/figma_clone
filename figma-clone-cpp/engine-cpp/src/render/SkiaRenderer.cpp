#include "render/SkiaRenderer.hpp"

#include <GLES3/gl3.h>
#include <emscripten/html5_webgl.h>

#include <algorithm>
#include <cmath>
#include <cstdio>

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
uniform vec2 u_size;
uniform vec2 u_pan;
uniform float u_zoom;
uniform vec2 u_css;
out vec2 v_uv;
void main() {
  vec2 world = u_origin + a_uv * u_size;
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
uniform int u_kind;
out vec4 fragColor;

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
  if (u_kind == 5) {
    float row = fract(uv.y * 4.0);
    return row < 0.42 && uv.x > 0.06 && uv.x < 0.94;
  }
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
  if (!insideShape(v_uv)) discard;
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
  GLint kind = -1;
};

struct GridUniforms {
  GLint pan = -1;
  GLint zoom = -1;
  GLint css = -1;
  GLint dpr = -1;
};

}  // namespace

struct SkiaRenderer::GlState {
  EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context = 0;
  GLuint gridProgram = 0;
  GLuint rectProgram = 0;
  GLuint gridVao = 0;
  GLuint rectVao = 0;
  GLuint rectVbo = 0;
  GridUniforms grid;
  RectUniforms rect;
  int cssWidth = 1;
  int cssHeight = 1;
  float dpr = 1.f;
  float panX = 0.f;
  float panY = 0.f;
  float zoom = 1.f;
  bool ready = false;
};

SkiaRenderer::SkiaRenderer() : gl_(std::make_unique<GlState>()) {}

SkiaRenderer::~SkiaRenderer() {
  if (!gl_ || gl_->context == 0) return;
  emscripten_webgl_make_context_current(gl_->context);
  if (gl_->rectVbo != 0) glDeleteBuffers(1, &gl_->rectVbo);
  if (gl_->rectVao != 0) glDeleteVertexArrays(1, &gl_->rectVao);
  if (gl_->gridVao != 0) glDeleteVertexArrays(1, &gl_->gridVao);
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
  attrs.stencil = EM_FALSE;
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
  if (gl_->gridProgram == 0 || gl_->rectProgram == 0) return false;

  gl_->grid.pan = glGetUniformLocation(gl_->gridProgram, "u_pan");
  gl_->grid.zoom = glGetUniformLocation(gl_->gridProgram, "u_zoom");
  gl_->grid.css = glGetUniformLocation(gl_->gridProgram, "u_css");
  gl_->grid.dpr = glGetUniformLocation(gl_->gridProgram, "u_dpr");

  gl_->rect.origin = glGetUniformLocation(gl_->rectProgram, "u_origin");
  gl_->rect.size = glGetUniformLocation(gl_->rectProgram, "u_size");
  gl_->rect.pan = glGetUniformLocation(gl_->rectProgram, "u_pan");
  gl_->rect.zoom = glGetUniformLocation(gl_->rectProgram, "u_zoom");
  gl_->rect.css = glGetUniformLocation(gl_->rectProgram, "u_css");
  gl_->rect.color = glGetUniformLocation(gl_->rectProgram, "u_color");
  gl_->rect.stroke = glGetUniformLocation(gl_->rectProgram, "u_stroke");
  gl_->rect.kind = glGetUniformLocation(gl_->rectProgram, "u_kind");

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
  glClearColor(0.1176f, 0.1176f, 0.1176f, 1.f);
  glClear(GL_COLOR_BUFFER_BIT);

  glUseProgram(gl_->gridProgram);
  glUniform2f(gl_->grid.pan, gl_->panX, gl_->panY);
  glUniform1f(gl_->grid.zoom, gl_->zoom);
  glUniform2f(gl_->grid.css, static_cast<float>(gl_->cssWidth), static_cast<float>(gl_->cssHeight));
  glUniform1f(gl_->grid.dpr, gl_->dpr);
  glBindVertexArray(gl_->gridVao);
  glDrawArrays(GL_TRIANGLES, 0, 3);
}

void SkiaRenderer::drawShape(int kind, float x, float y, float width, float height, float r,
                             float g, float b, float a, bool selected, bool hairline) {
  if (!gl_->ready || width <= 0.f || height <= 0.f) return;
  if (gl_->cssWidth < 1 || gl_->cssHeight < 1) return;

  glUseProgram(gl_->rectProgram);
  glUniform2f(gl_->rect.origin, x, y);
  glUniform2f(gl_->rect.size, width, height);
  glUniform2f(gl_->rect.pan, gl_->panX, gl_->panY);
  glUniform1f(gl_->rect.zoom, gl_->zoom);
  glUniform2f(gl_->rect.css, static_cast<float>(gl_->cssWidth), static_cast<float>(gl_->cssHeight));
  glUniform1i(gl_->rect.kind, kind);
  glUniform4f(gl_->rect.color, r, g, b, a);
  glUniform1f(gl_->rect.stroke, kind == 2 ? 1.5f / gl_->zoom : 0.f);
  glBindVertexArray(gl_->rectVao);
  glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);

  if (!selected && !hairline) return;
  const float stroke = (selected ? 1.5f : 1.f) / gl_->zoom;
  if (selected) glUniform4f(gl_->rect.color, 0.051f, 0.600f, 1.f, 1.f);
  else glUniform4f(gl_->rect.color, 0.486f, 0.227f, 1.f, 1.f);
  glUniform1f(gl_->rect.stroke, stroke);
  glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
}

}  // namespace figma
