#!/usr/bin/env bash
# Where the match collapses as guidance is raised: the rows of settings.json `guidance` through the dialog of the built
# studio (headless Chromium, WebGPU, the bundle's default steps, the render's clock pinned at seed 0), then a table.
# A measurement: nothing here is judged but that every row completed. Needs what run.sh needs, without Python.
#   e2e/settings/guidance.sh        [OUT=<dir>] [TABLE=<file.md>] [BROWSER_SHARDS=4] [SOUNDS=first,second] [STEPS=<n>]
#   SOUNDS: the sounds of this run. At the default steps one sound is one run: two take over ten minutes
#   STEPS: typed into the Steps row instead of the default
# Runs add up: the rows are kept in <out>/steps-<count>/, a run replaces its own, and the table is written from all.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
studio="$(cd "$here/../../../packages/app/studio" && pwd)"
OUT="${OUT:-$here/out-guidance}"
TABLE="${TABLE:-$OUT/guidance-range.md}"
started=$SECONDS
[ -f "$studio/dist/index.html" ] || { echo "no built studio in $studio/dist" >&2; exit 2; }
run="$OUT/steps-${STEPS:-default}"
IFS=, read -r -a sounds <<< "${SOUNDS:-$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).guidance.sounds.join(","))' "$here/settings.json")}"
for sound in "${sounds[@]}"; do rm -rf "$run/rows/guidance-$sound-"* "$run/tensors/guidance-$sound-"*; done
rm -rf "$OUT/logs"
mkdir -p "$OUT/logs" "$run"
port=""
for candidate in 8085 8087 8088 8089 8081 8082; do
  if ! ss -ltnH | grep -q ":$candidate "; then port=$candidate; break; fi
done
[ -n "$port" ] || { echo "no free port" >&2; exit 2; }
(cd "$studio" && exec node "$here/../../../node_modules/vite/bin/vite.js" preview --host 127.0.0.1 --port "$port" --strictPort) > "$OUT/logs/server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null' EXIT
origin="http://127.0.0.1:$port"
for _ in $(seq 60); do curl -sf -o /dev/null "$origin/" && break; sleep 0.5; done
[ "$(curl -sf "$origin/" | shasum -a 256 | cut -d' ' -f1)" = "$(shasum -a 256 < "$studio/dist/index.html" | cut -d' ' -f1)" ] \
  || { echo "$origin does not serve $studio/dist" >&2; exit 2; }
echo "server $origin pid $server serves $studio/dist"
browser="${BROWSER_SHARDS:-4}"
pids=()
for ((k = 0; k < browser; k++)); do
  STUDIO_URL="$origin" SM_RENDER_SEED=0 node "$here/dialog.mjs" --guidance --sounds "$(IFS=,; echo "${sounds[*]}")" ${STEPS:+--steps "$STEPS"} --out "$run" --shard "$k/$browser" > "$OUT/logs/browser-$k.log" 2>&1 &
  pids+=($!)
done
for pid in "${pids[@]}"; do wait "$pid"; done
node "$here/guidance.mjs" --out "$OUT" --table "$TABLE"; verdict=$?
echo "took $((SECONDS - started)) s"
exit "$verdict"
