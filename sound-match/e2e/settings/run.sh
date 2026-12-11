#!/usr/bin/env bash
# The Sound Match dialog's settings, the studio against Python, in one command:
#   every row of matrix.mjs through the dialog of the built studio (headless Chromium, the studio's worker, WebGPU),
#   the same feeds through the pinned bundle in onnxruntime and through the pinned carve's torch path, on the CPU,
#   event columns compared at settings.json's bound, silence flagged, one folder per row, an index and a zip.
# Local only: it needs a GPU, the built studio (npx turbo build --filter=@opendaw/app-studio), the model and plugin
# bundles the opendaw checks load (sound-match/bundle.sh, sound-match/plugin.sh <archive>), gh, uv, and Node.
#   e2e/settings/run.sh             [OUT=<dir>] [ZIP=<file>] [BROWSER_SHARDS=4] [PYTHON_SHARDS=14]
#   ONLY=<row,row> runs those rows alone
#   PYTHON=0 runs the studio stage alone (no carve, no comparison): what the studio fed, rendered and told the user
#   FULL=<checkout> adds the full repository's own prediction for the rows its sketch path supports (full.py)
# Exit code 0 only if every row completed, matched Python and is not silent. A shard's log is in <out>/logs.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
studio="$(cd "$here/../../../packages/app/studio" && pwd)"
OUT="${OUT:-$here/out}"
ZIP="${ZIP:-$OUT/settings-samples.zip}"
started=$SECONDS
compare="${PYTHON:-1}"
if [ "$compare" != 0 ]; then
  carve="$("$here/carve.sh")" || exit 2
  bundle="$(node "$here/../../bundle/fetch.mjs")" || exit 2
  python="$carve/.venv/bin/python"
fi
[ -f "$studio/dist/index.html" ] || { echo "no built studio in $studio/dist" >&2; exit 2; }
rm -rf "$OUT/rows" "$OUT/tensors" "$OUT/logs"
mkdir -p "$OUT/logs"
# this build, on 127.0.0.1 and a port nothing listens on at either address; openDAW's asset host allows 8080 to 8089
port=""
for candidate in 8085 8087 8088 8089 8081 8082; do
  if ! ss -ltnH | grep -q ":$candidate "; then port=$candidate; break; fi
done
[ -n "$port" ] || { echo "no free port" >&2; exit 2; }
# vite itself, not npx: the pid is the server's, so the trap ends it
(cd "$studio" && exec node "$here/../../../node_modules/vite/bin/vite.js" preview --host 127.0.0.1 --port "$port" --strictPort) > "$OUT/logs/server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null' EXIT
origin="http://127.0.0.1:$port"
for _ in $(seq 60); do curl -sf -o /dev/null "$origin/" && break; sleep 0.5; done
[ "$(curl -sf "$origin/" | shasum -a 256 | cut -d' ' -f1)" = "$(shasum -a 256 < "$studio/dist/index.html" | cut -d' ' -f1)" ] \
  || { echo "$origin does not serve $studio/dist" >&2; exit 2; }
echo "server $origin pid $server serves $studio/dist${carve:+; carve $carve at $(git -C "$carve" rev-parse HEAD); bundle $bundle}"
browser="${BROWSER_SHARDS:-4}"
count="${PYTHON_SHARDS:-14}"
[ "$compare" != 0 ] || count=0
pids=()
for ((k = 0; k < browser; k++)); do
  STUDIO_URL="$origin" node "$here/dialog.mjs" --out "$OUT" --shard "$k/$browser" ${ONLY:+--only "$ONLY"} > "$OUT/logs/browser-$k.log" 2>&1 &
  pids+=($!)
done
# the Python stage follows: each shard takes a row when the studio stage has finished it
followers=()
for ((k = 0; k < count; k++)); do
  "$python" "$here/python.py" --carve "$carve" --bundle "$bundle" --out "$OUT" --follow "$browser" > "$OUT/logs/python-$k.log" 2>&1 &
  followers+=($!)
done
dialog=0
for pid in "${pids[@]}"; do wait "$pid" || dialog=1; done
kill "$server" 2>/dev/null
# a studio shard that died wrote no list: the followers would wait for it
for ((k = 0; k < browser; k++)); do [ -f "$OUT/rows/browser-$k.json" ] || echo '{"rows": []}' > "$OUT/rows/browser-$k.json"; done
grep -h '^FAIL' "$OUT"/logs/browser-*.log
echo "studio stage: $(cat "$OUT"/logs/browser-*.log | grep -c '^PASS') checks passed, $(cat "$OUT"/logs/browser-*.log | grep -c '^FAIL') failed, $((SECONDS - started)) s so far"
if [ "$compare" = 0 ]; then [ "$dialog" -eq 0 ]; exit; fi
for pid in "${followers[@]}"; do wait "$pid" || echo "python shard failed: see $OUT/logs"; done
echo "python stage done, $((SECONDS - started)) s so far"
if [ -n "${FULL:-}" ]; then
  # the optional third leg: the full repository's own prediction (full.py), against the carve under RK4
  pids=()
  for ((k = 0; k < count; k++)); do
    "$FULL/.venv/bin/python" "$here/full.py" --checkpoint "$carve/local/demo/original.ckpt" --stats "$carve/local/demo/stats.npz" --out "$OUT" --shard "$k/$count" > "$OUT/logs/full-$k.log" 2>&1 &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do wait "$pid" || echo "full shard failed: see $OUT/logs"; done
  pids=()
  for ((k = 0; k < count; k++)); do
    "$python" "$here/python.py" --carve "$carve" --out "$OUT" --full --shard "$k/$count" > "$OUT/logs/full-compare-$k.log" 2>&1 &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do wait "$pid" || echo "full comparison shard failed: see $OUT/logs"; done
  echo "full repository $FULL at $(git -C "$FULL" rev-parse HEAD)"
fi
"$python" "$here/python.py" --out "$OUT" --index --zip "$ZIP"; verdict=$?
echo "took $((SECONDS - started)) s"
[ "$dialog" -eq 0 ] && [ "$verdict" -eq 0 ]
