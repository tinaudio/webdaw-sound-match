#!/usr/bin/env bash
# Build Surge XT 1.3.4 with its editor as a WebCLAP bundle, through open-webclap's JUCE kit, and place it where
# openDAW's Sound Match loads it (packages/app/studio/public/sound-match/plugin-ui/).
#
# The Sound Match model was trained on Surge 1.3.4: port/ is open-webclap's 1.4.0 port adapted to it, and
# patches/surge-1.3.4-webclap.patch is its Surge patch carried back.
#
# Needs git, cmake, python3, curl, make and shasum; runs on Linux and macOS. Env: WORK (default .build/), EMSDK (an
# activated emsdk 3.1.51, else one is installed under WORK), JOBS (default: every core), OUT (where the bundle and
# its digest go).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
WORK="${WORK:-$HERE/.build}"
JOBS="${JOBS:-$(getconf _NPROCESSORS_ONLN)}"
OUT="${OUT:-$REPO/packages/app/studio/public/sound-match/plugin-ui}"

EMSDK_VERSION=3.1.51 # what open-webclap's README tests with
OWC_COMMIT=b6635fbe5fb03b87153df86df2054f171ad9b214
JUCE_COMMIT=a8c7c714c7564b9248749e1e8cefcc5ef2b6f0cc
SURGE_TAG=release_xt_1.3.4
SURGE_COMMIT=f7b97c682ade0b87da85ca5968b63d5c7c98e68d
# header-only deps at open-webclap's pins (scripts/fetch-deps.py)
CLAP_COMMIT=a47f6badb49d948fd009998f28309cdab78979c9
GHC_COMMIT=614bbe87b80435d87ab8791564370e0c1d13627d
SIMDE_COMMIT=71fd833d9666141edcd1d3c109a80e228303d8d7
DEJAVU_TGZ=https://registry.npmjs.org/dejavu-fonts-ttf/-/dejavu-fonts-ttf-2.37.3.tgz

# fetch <dir> <github repo> <commit>: a shallow checkout of one commit
fetch() {
    local dir="$1" repo="$2" commit="$3"
    if [ "$(git -C "$dir" rev-parse HEAD 2>/dev/null)" = "$commit" ]; then return; fi
    rm -rf "$dir"
    git init -q "$dir"
    git -C "$dir" remote add origin "https://github.com/$repo.git"
    git -C "$dir" fetch -q --depth 1 origin "$commit"
    git -C "$dir" checkout -q FETCH_HEAD
}

mkdir -p "$WORK"
OWC="$WORK/open-webclap"
EXT="$OWC/external"

if [ -z "${EMSDK:-}" ]; then
    EMSDK="$WORK/emsdk"
    [ -d "$EMSDK" ] || git clone -q https://github.com/emscripten-core/emsdk.git "$EMSDK"
    "$EMSDK/emsdk" install "$EMSDK_VERSION" >/dev/null
    "$EMSDK/emsdk" activate "$EMSDK_VERSION" >/dev/null
fi
# shellcheck disable=SC1091
source "$EMSDK/emsdk_env.sh" >/dev/null 2>&1

fetch "$OWC" andremichelle/open-webclap "$OWC_COMMIT"
mkdir -p "$EXT"

if [ ! -f "$EXT/JUCE/.patched" ]; then
    fetch "$EXT/JUCE" juce-framework/JUCE "$JUCE_COMMIT"
    patch -d "$EXT/JUCE" -p1 -s -i "$OWC/patches/juce-8-wasm.patch"
    touch "$EXT/JUCE/.patched"
fi
fetch "$EXT/clap" free-audio/clap "$CLAP_COMMIT"
fetch "$EXT/ghc-filesystem" gulrak/filesystem "$GHC_COMMIT"
fetch "$EXT/simde" simd-everywhere/simde "$SIMDE_COMMIT"

mkdir -p "$EXT/fonts"
if [ ! -f "$EXT/fonts/DejaVuSans.ttf" ]; then
    curl -fsSL --retry 5 "$DEJAVU_TGZ" | tar -xz -C "$EXT/fonts" --strip-components=2 \
        package/ttf/DejaVuSans.ttf package/ttf/DejaVuSans-Bold.ttf
    curl -fsSL --retry 5 "$DEJAVU_TGZ" | tar -xzO package/LICENSE > "$EXT/fonts/DejaVu-LICENSE"
fi

SURGE="$EXT/surge"
if [ ! -f "$SURGE/.patched" ]; then
    rm -rf "$SURGE"
    git clone -q --depth 1 --branch "$SURGE_TAG" https://github.com/surge-synthesizer/surge.git "$SURGE"
    [ "$(git -C "$SURGE" rev-parse HEAD)" = "$SURGE_COMMIT" ] || { echo "unexpected $SURGE_TAG commit" >&2; exit 1; }
    git -C "$SURGE" submodule update -q --init --recursive --depth 1
    git -C "$SURGE" apply "$HERE/patches/surge-1.3.4-webclap.patch"
    touch "$SURGE/.patched"
fi

rm -rf "$OWC/ports/surge-xt-134"
cp -R "$HERE/port" "$OWC/ports/surge-xt-134"
mv "$OWC/ports/surge-xt-134/build-surge-xt-134.sh" "$OWC/scripts/build-surge-xt-134.sh"

nproc() { echo "$JOBS"; }
export -f nproc
bash "$OWC/scripts/build-surge-xt-134.sh"

mkdir -p "$OUT"
cp "$OWC/build/surge-xt-134/surge-xt.wclap.tar.gz" "$OUT/surge-xt-1.3.4.wclap.tgz" # not .gz: Vite serves .gz as Content-Encoding gzip
# the digest is the bundle's OPFS storage id: the studio skips the download when it already holds that id
CLAP_ID="$(sed -n 's/^ *"\(com\.tinaudio\.[a-z0-9.-]*\)",$/\1/p' "$HERE/port/dsp_main.cpp")"
[ -n "$CLAP_ID" ] || { echo "no CLAP id found in port/dsp_main.cpp" >&2; exit 1; }
printf '{"file":"surge-xt-1.3.4.wclap.tgz","sha256":"%s","bytes":%s,"clapId":"%s","version":"1.3.4"}\n' \
    "$(shasum -a 256 "$OUT/surge-xt-1.3.4.wclap.tgz" | cut -d' ' -f1)" "$(wc -c < "$OUT/surge-xt-1.3.4.wclap.tgz" | tr -d ' ')" "$CLAP_ID" \
    > "$OUT/surge-xt-1.3.4.wclap.json"
echo "Wrote $OUT/surge-xt-1.3.4.wclap.tgz and its digest surge-xt-1.3.4.wclap.json"
