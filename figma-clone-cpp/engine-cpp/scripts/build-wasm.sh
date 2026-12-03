#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
public="$root/../web-app/public"
mkdir -p "$public"

if ! command -v emcmake >/dev/null 2>&1; then
  echo "emcmake not found. Run: source /path/to/emsdk/emsdk_env.sh" >&2
  exit 1
fi

cd "$root"
emcmake cmake -G Ninja -B build -S . -DCMAKE_BUILD_TYPE=Release
cmake --build build

find "$root/build" -type f \( -name 'engine.js' -o -name 'engine.wasm' \) -exec cp -f {} "$public/" \;

if [[ ! -f "$public/engine.js" || ! -f "$public/engine.wasm" ]]; then
  echo "engine.js / engine.wasm not found after build" >&2
  exit 1
fi

echo "WASM ready: $public/engine.js"
