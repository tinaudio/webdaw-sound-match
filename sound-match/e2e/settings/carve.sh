#!/usr/bin/env bash
# The carve, ready for python.py: the checkout at the commit sound-match/carve.pin names (CARVE_DIR, default
# sound-match/.carve, the one bundle/bundle.sh build uses), its environment, the demo checkpoint and statistics that
# bundle/bundle.sh names (Hugging Face objects, read through the carve's own resolver and held to its digests, then
# kept in local/demo), and the render module and bridge its WclapRenderer loads. Each step is skipped when its result
# is there. Prints the checkout. Needs git, gh (the render module is a release asset), uv, node, make.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
pin="$root/sound-match/carve.pin"
value() { sed -n "s/^$1=//p" "$pin"; }
carve="${CARVE_DIR:-$root/sound-match/.carve}"
demo="$carve/local/demo"
digest() { shasum -a 256 "$1" | cut -d' ' -f1; }
# the checkpoint's place and digests are bundle/bundle.sh's
eval "$(grep -E '^(Source|CheckpointSha256|StatsSha256)=' "$root/sound-match/bundle/bundle.sh")"
# obtain <hf uri> <file> <sha256>
obtain() {
  if [ ! -f "$2" ] || [ "$(digest "$2")" != "$3" ]; then
    cp "$(cd "$carve" && uv run --no-sync python -c 'import sys; from synth_setter.utils import local_file; print(local_file(sys.argv[1]))' "$1")" "$2"
  fi
  [ "$(digest "$2")" = "$3" ] || { echo "$1 is not $3" >&2; exit 1; }
}
{
  if [ ! -d "$carve/.git" ]; then git clone --no-checkout "https://github.com/$(value repo).git" "$carve"; fi
  if [ "$(git -C "$carve" rev-parse HEAD 2>/dev/null)" != "$(value commit)" ]; then
    git -C "$carve" fetch origin "$(value ref)"
    git -C "$carve" checkout --detach "$(value commit)"
  fi
  [ -z "$(git -C "$carve" status --porcelain --untracked-files=no)" ] || { echo "$carve has local changes" >&2; exit 2; }
  extra="${CARVE_UV_EXTRA-$([ "$(uname)" = Linux ] && echo cpu)}"
  (cd "$carve" && uv sync --frozen ${extra:+--extra "$extra"})
  mkdir -p "$demo"
  obtain "$Source/model.ckpt" "$demo/original.ckpt" "$CheckpointSha256"
  obtain "$Source/stats.npz" "$demo/stats.npz" "$StatsSha256"
  [ -f "$carve/wclap/module.wasm" ] || make -C "$carve" wclap-module
  [ -f "$carve/third_party/opendaw/opendaw-bridge.mjs" ] || make -C "$carve" wclap-bridge
} >&2
echo "$carve"
