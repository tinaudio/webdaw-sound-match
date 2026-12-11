#!/usr/bin/env bash
# Put the v2 model bundle where the studio and its checks load it, packages/app/studio/public/sound-match/model, and
# every other model the registry names beside it in models/<modelId> (bundle/models.mjs: each from its own pin).
#   sound-match/bundle.sh           the published bundle: the release bundle/bundle.pin names, verified by
#                                   bundle/fetch.mjs
#   sound-match/bundle.sh --build   a bundle exported here from the demo checkpoint by the carve at the commit
#                                   carve.pin names (bundle/bundle.sh build). Local only: it needs the export code's environment
# PROVENANCE.json beside the bundle records which of the two it is, the manifest's SHA-256 and every file's. The
# checks refuse a model directory that does not match it, or that names another release or another carve commit
# (e2e/opendaw/lib.mjs). Needs node, gh and shasum; --build also needs what bundle/bundle.sh build needs.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
model="$(cd "$here/.." && pwd)/packages/app/studio/public/sound-match/model"
value() { sed -n "s/^$2=//p" "$here/$1"; }
digest() { shasum -a 256 "$1" | cut -d' ' -f1; }

case "${1:-}" in
  "")
    node "$here/bundle/fetch.mjs" --to "$model" > /dev/null
    source="\"release\": \"$(value bundle/bundle.pin tag)\""
    ;;
  --build)
    "$here/bundle/bundle.sh" build
    rm -rf "$model"
    mkdir -p "$model"
    cp "$here/bundle/out/bundle/"* "$model/"
    source="\"carveRepo\": \"$(value carve.pin repo)\", \"carveCommit\": \"$(value carve.pin commit)\""
    ;;
  *) sed -n '2,9p' "$0" >&2; exit 2 ;;
esac
{
  printf '{\n  %s,\n  "manifestSha256": "%s",\n  "files": {' "$source" "$(digest "$model/manifest.json")"
  first=1
  for file in "$model"/*; do
    name="$(basename "$file")"
    case "$name" in manifest.json|PROVENANCE.json) continue ;; esac
    [ $first = 1 ] || printf ','
    first=0
    printf '\n    "%s": "%s"' "$name" "$(digest "$file")"
  done
  printf '\n  }\n}\n'
} > "$model/PROVENANCE.json"
cat "$model/PROVENANCE.json"
node "$here/bundle/models.mjs" install "$(dirname "$model")"
