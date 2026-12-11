#!/usr/bin/env bash
# The measurement behind the clock seed (samples.json "amended3"): how far each check moves with the plugin's clock.
# Nothing is asserted. Needs what run.sh needs, and a run of run.sh in OUT first (the worker's events and the trusted
# prediction of every sample).
#   CARVE=<checkout> [OUT=<dir>] e2e/headless/spread.sh
# In Chromium: reference.wav on WASM at 5 steps and on WebGPU at 20, each rendered 10 times on the real clock, once
# per seed 0 to 9 and twice more at seed 0 (8 and 4 minutes). Under Node: every sample's 200-step prediction, 10
# times on the real clock and once per seed (7 minutes). Writes OUT/spread/spread.md and spread.json.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${CARVE:?set CARVE to the steerable-synth-setter checkout}"
OUT="${OUT:-$here/out}"
renders="real,real,real,real,real,real,real,real,real,real,0,1,2,3,4,5,6,7,8,9,0,0"
node "$here/host.mjs" --run "$OUT" --backend wasm --steps 5 --only demo-reference --renders "$renders"
node "$here/host.mjs" --run "$OUT" --backend webgpu --steps 20 --only demo-reference --renders "$renders"
"$CARVE/.venv/bin/python" "$here/spread.py" --carve "$CARVE" --run "$OUT" --node-renders 10
