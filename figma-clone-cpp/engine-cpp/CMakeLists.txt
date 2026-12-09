cmake_minimum_required(VERSION 3.20)
project(figma_engine LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

if(NOT EMSCRIPTEN)
  message(FATAL_ERROR
    "engine-cpp builds with Emscripten. Run: emcmake cmake -G Ninja -B build -S .")
endif()

add_executable(engine
  src/core/Node.cpp
  src/core/SceneGraph.cpp
  src/core/CanvasEngine.cpp
  src/layout/AutoLayout.cpp
  src/io/FigmaParser.cpp
  src/io/FigmaImporter.cpp
  third_party/kiwi/kiwi_impl.cpp
  src/render/SkiaRenderer.cpp
  src/bindings.cpp
)

target_sources(engine PRIVATE
  third_party/zstd/lib/common/debug.c
  third_party/zstd/lib/common/entropy_common.c
  third_party/zstd/lib/common/error_private.c
  third_party/zstd/lib/common/fse_decompress.c
  third_party/zstd/lib/common/pool.c
  third_party/zstd/lib/common/threading.c
  third_party/zstd/lib/common/xxhash.c
  third_party/zstd/lib/common/zstd_common.c
  third_party/zstd/lib/decompress/huf_decompress.c
  third_party/zstd/lib/decompress/zstd_ddict.c
  third_party/zstd/lib/decompress/zstd_decompress.c
  third_party/zstd/lib/decompress/zstd_decompress_block.c
)

target_include_directories(engine PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/src
  ${CMAKE_CURRENT_SOURCE_DIR}/third_party/kiwi
  ${CMAKE_CURRENT_SOURCE_DIR}/third_party/zstd/lib
  ${CMAKE_CURRENT_SOURCE_DIR}/third_party/text
)
target_compile_definitions(engine PRIVATE ZSTD_DISABLE_ASM HUF_DISABLE_FAST_DECODE)
target_compile_options(engine PRIVATE -Wall -Wextra -Wpedantic "SHELL:-sUSE_ZLIB=1")

# Link flags must stay in one shell token. CMake otherwise splits -sKEY=value.
target_link_options(engine PRIVATE
  "SHELL:-sUSE_WEBGL2=1"
  "SHELL:-sFULL_ES3=1"
  "SHELL:-sMIN_WEBGL_VERSION=2"
  "SHELL:-sMAX_WEBGL_VERSION=2"
  "SHELL:-sALLOW_MEMORY_GROWTH=1"
  "SHELL:-sUSE_ZLIB=1"
  "SHELL:-sMODULARIZE=1"
  "SHELL:-sEXPORT_ES6=1"
  "SHELL:-sEXPORT_NAME=createEngine"
  "SHELL:-sENVIRONMENT=web"
  "SHELL:-sNO_EXIT_RUNTIME=1"
  "SHELL:-sINVOKE_RUN=0"
  "SHELL:--bind"
)

set_target_properties(engine PROPERTIES
  OUTPUT_NAME "engine"
  SUFFIX ".js"
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/../web-app/public"
)
