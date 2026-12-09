cmake_minimum_required(VERSION 3.20)
project(FigmaClipboardImporter LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(figma_clipboard
  FigmaClipboardImporter.cpp
)
target_include_directories(figma_clipboard PUBLIC
  ${CMAKE_CURRENT_SOURCE_DIR}
  ${SKIA_DIR}
)

if (EMSCRIPTEN)
  add_executable(figma_clipboard_wasm
    FigmaClipboardImporter.cpp
    bindings.cpp
  )
  target_include_directories(figma_clipboard_wasm PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${SKIA_DIR}
  )
  # Emscripten ไม่มี zlib ในตัวจนกว่าจะเปิดพอร์ตนี้
  # Skia ต้องชี้ด้วย -DSKIA_DIR=... ตอน configure
  target_link_options(figma_clipboard_wasm PRIVATE
    -sUSE_ZLIB=1
    -sALLOW_MEMORY_GROWTH=1
    -sMODULARIZE=1
    -sEXPORT_ES6=1
    --bind
  )
  target_compile_options(figma_clipboard_wasm PRIVATE -sUSE_ZLIB=1)
else()
  find_package(ZLIB REQUIRED)
  target_link_libraries(figma_clipboard PUBLIC ZLIB::ZLIB)
endif()
