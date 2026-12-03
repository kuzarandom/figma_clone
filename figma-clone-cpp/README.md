# Figma Clone starter

C++20 scene engine compiled to WebAssembly, drawn with WebGL2. React draws the panels and forwards the pointer.

Phase 1 does not link Skia. `SkiaRenderer` is the swap point: it already owns the `#skia-canvas` WebGL2 context. Yoga goes in `engine-cpp/third_party/` for phase 2. Kiwi and zlib go there for phase 3 (`.fig` paste). `loadFig()` returns false until that lands.

## Tools

- Emscripten SDK 3.1.50 or newer (`emcmake`, `emcc`)
- CMake 3.20+ and Ninja
- Node.js 20+

```bash
brew install cmake ninja

git clone https://github.com/emscripten-core/emsdk.git "$HOME/emsdk"
cd "$HOME/emsdk"
./emsdk install latest
./emsdk activate latest
source "$HOME/emsdk/emsdk_env.sh"
```

Open a new terminal with `source "$HOME/emsdk/emsdk_env.sh"` before the C++ build. `emcc` is not global until that script runs.

## Build the engine

From `figma-clone-cpp/engine-cpp`:

```bash
source "$HOME/emsdk/emsdk_env.sh"
chmod +x scripts/build-wasm.sh
./scripts/build-wasm.sh
```

The script configures with `emcmake cmake -G Ninja`, builds, and copies `engine.js` plus `engine.wasm` into `web-app/public/`.

Manual equivalent:

```bash
source "$HOME/emsdk/emsdk_env.sh"
cd engine-cpp
emcmake cmake -G Ninja -B build -S . -DCMAKE_BUILD_TYPE=Release
cmake --build build
cp -f build/engine.js build/engine.wasm ../web-app/public/
```

CMake already sets the runtime output to `web-app/public` as well. Flags on the link line: `--bind`, `-sUSE_WEBGL2=1`, `-sFULL_ES3=1`, `-sMIN_WEBGL_VERSION=2`, `-sMAX_WEBGL_VERSION=2`, `-sEXPORT_ES6=1`, `-sMODULARIZE=1`.

## Run the UI

```bash
cd web-app
npm install
npm run dev
```

Open http://localhost:5184

- Space + drag, or a two-finger scroll (wheel without Ctrl): pan
- Ctrl or Cmd + wheel: zoom toward the cursor
- Drag a shape: move it
- Layers panel: select a row, or add a rectangle at the view center

The canvas repaints from `requestAnimationFrame`. Camera and hit-testing live in `CanvasEngine` inside the wasm module.
