#!/usr/bin/env bash
# Put the Surge XT 1.3.4 editor bundle where the studio loads it, packages/app/studio/public/sound-match/plugin-ui.
#   sound-match/plugin.sh <archive>   an archive built before: taken only if its SHA-256 is the one plugin.pin names
#   sound-match/plugin.sh --build     build it with surge-xt-webclap/build.sh (hours; emsdk 3.1.51). The result is
#                                     not compared with the pin: its bytes depend on the build directory
# The checks refuse a bundle whose SHA-256 is not the pin's (e2e/opendaw/lib.mjs), so a fresh build needs
# plugin.pin updated to its digest.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=plugin.pin
. "$HERE/plugin.pin"
OUT="$(cd "$HERE/.." && pwd)/packages/app/studio/public/sound-match/plugin-ui"

if [ "${1:-}" = --build ]; then exec "$HERE/surge-xt-webclap/build.sh"; fi
[ $# -eq 1 ] && [ -f "$1" ] || { echo "usage: $0 <archive> | --build" >&2; exit 2; }
actual="$(shasum -a 256 "$1" | cut -d' ' -f1)"
[ "$actual" = "$PLUGIN_SHA256" ] || { echo "$1 is $actual, plugin.pin names $PLUGIN_SHA256" >&2; exit 1; }
mkdir -p "$OUT"
cp "$1" "$OUT/$PLUGIN_FILE"
# the digest file build.sh writes beside the bundle
printf '{"file":"%s","sha256":"%s","bytes":%s,"clapId":"%s","version":"%s"}\n' \
    "$PLUGIN_FILE" "$PLUGIN_SHA256" "$PLUGIN_BYTES" "$PLUGIN_CLAP_ID" "$PLUGIN_VERSION" > "$OUT/surge-xt-1.3.4.wclap.json"
echo "installed $OUT/$PLUGIN_FILE ($PLUGIN_SHA256)"
