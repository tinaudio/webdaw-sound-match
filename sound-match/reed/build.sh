#!/usr/bin/env bash
# Regenerates Reed's committed binaries from their sources and records what made them in sources.json:
#   reed.wasm    from reed.c, with emcc at EMSDK_VERSION against the CLAP headers at CLAP_COMMIT
#   bundle/      from bundle.py, with the onnx of the carve's environment (../bundle/bundle.sh build makes it)
# Needs git, shasum, an activated emsdk of that version (EMSDK, default ~/emsdk) and the carve checkout ../bundle/bundle.sh build keeps (CARVE_DIR, default ../.carve), with its environment.
# Usage: sound-match/reed/build.sh     reed.test.mjs then checks every file against sources.json
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
EMSDK_VERSION=3.1.51
CLAP_COMMIT=a47f6badb49d948fd009998f28309cdab78979c9
WORK="${WORK:-$HERE/.build}"
CARVE="${CARVE_DIR:-$HERE/../.carve}"

# shellcheck disable=SC1091
source "${EMSDK:-$HOME/emsdk}/emsdk_env.sh" >/dev/null 2>&1
emcc --version | head -1 | grep -q " $EMSDK_VERSION " || { echo "emcc is not $EMSDK_VERSION" >&2; exit 2; }
if [ "$(git -C "$WORK/clap" rev-parse HEAD 2>/dev/null)" != "$CLAP_COMMIT" ]; then
  rm -rf "$WORK/clap"
  git init -q "$WORK/clap"
  git -C "$WORK/clap" remote add origin https://github.com/free-audio/clap.git
  git -C "$WORK/clap" fetch -q --depth 1 origin "$CLAP_COMMIT"
  git -C "$WORK/clap" checkout -q FETCH_HEAD
fi
cd "$HERE"
emcc reed.c -O2 -I"$WORK/clap/include" -o reed.wasm -sSTANDALONE_WASM=1 --no-entry \
  -sEXPORTED_FUNCTIONS=_malloc,_free -Wl,--export=clap_entry -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=4MB \
  -sSTACK_SIZE=256KB -sALLOW_TABLE_GROWTH=1 -sERROR_ON_UNDEFINED_SYMBOLS=1
(cd "$CARVE" && uv run --no-sync python "$HERE/bundle.py" "$HERE/bundle")
ONNX="$(cd "$CARVE" && uv run --no-sync python -c 'import onnx; print(onnx.__version__)')"
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
cat > sources.json <<JSON
{
  "command": "sound-match/reed/build.sh",
  "emsdk": "$EMSDK_VERSION",
  "clap": "$CLAP_COMMIT",
  "onnx": "$ONNX",
  "sha256": {
    "reed.c": "$(sha reed.c)",
    "reed.wasm": "$(sha reed.wasm)",
    "bundle.py": "$(sha bundle.py)",
    "bundle/predict.onnx": "$(sha bundle/predict.onnx)",
    "bundle/state.bin": "$(sha bundle/state.bin)",
    "bundle/manifest.json": "$(sha bundle/manifest.json)"
  }
}
JSON
cat sources.json
