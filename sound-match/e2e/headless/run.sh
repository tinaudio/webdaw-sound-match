#!/usr/bin/env bash
# The headless real-bundle run on the production path: declared sounds -> the built studio's worker in headless
# Chromium (WebGPU) -> the real Surge XT 1.3.4 module -> audio, judged against the trusted prediction and render.
# Local only: it needs a GPU, the built studio (npx turbo build --filter=@opendaw/app-studio), gh, uv, and a
# steerable-synth-setter checkout ("the carve": its environment, wclap/module.wasm, make wclap-bridge) for the Surge
# draws and the trusted render. The bundle and the module come from this repository's releases (artifacts.mjs).
#   CARVE=<checkout> [OUT=<dir>] [LANCE=<x.lance>] [ZIP=<x.zip>] [BACKEND=webgpu] e2e/headless/run.sh
# Three stages, about 9, 1 and 3 minutes on the GPU box. The plugin's clock is pinned on both sides (README, Clock).
# Exit code 0 only if every declared sample passes every threshold in samples.json and every failure case fails as it must.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${CARVE:?set CARVE to the steerable-synth-setter checkout}"
OUT="${OUT:-$here/out}"
python="$CARVE/.venv/bin/python"
mkdir -p "$OUT"
bundle="$(node -e "import('$here/artifacts.mjs').then((a) => console.log(a.fetchBundle()))")" || exit 2
echo "=== inputs ==="
"$python" "$here/inputs.py" --carve "$CARVE" --out "$OUT" || exit 2
echo "=== host: the studio's worker in headless Chromium, ${BACKEND:-webgpu} ==="
node "$here/host.mjs" --run "$OUT" --backend "${BACKEND:-webgpu}" --cases; host=$?
echo "=== trusted prediction: onnxruntime, CUDA ==="
uv run --quiet --with 'onnxruntime-gpu[cuda,cudnn]' --with numpy python "$here/trusted.py" --bundle "$bundle" --run "$OUT" || exit 2
echo "=== trusted render, verdict ==="
"$python" "$here/report.py" --carve "$CARVE" --bundle "$bundle" --run "$OUT" \
  --lance "${LANCE:-$OUT/headless-e2e.lance}" --zip "${ZIP:-$OUT/headless-e2e-samples.zip}"; report=$?
[ "$host" -eq 0 ] && [ "$report" -eq 0 ]
