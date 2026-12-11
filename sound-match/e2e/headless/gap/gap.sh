#!/usr/bin/env bash
# The gap measurement: where the worker on WebGPU and the Python prediction part (README.md). Asserts nothing.
#   CARVE=<steerable-synth-setter checkout with .venv, wclap/module.wasm> [CARVE_DIR=<the checkout bundle.sh build keeps>]
#     [OUT=<dir>] [ZIP=<samples.zip>] e2e/headless/gap/gap.sh <stage>...
# Stages, each under ten minutes on the GPU box, in this order:
#   inputs    the declared sounds (inputs.py)
#   webgpu    (a) the worker on WebGPU: the six samples at 5, 20 and 200 steps
#   wasm      (b) the worker on WASM at 5 and 20 steps
#   wasm200   (b) at 200 steps, one browser per sample
#   ort       (c) onnxruntime on the CPU, the probe graph: state, events and the solver's trajectory
#   torch     (d) the carve's Solve under torch on the CPU
#   probe     the probe graph under onnxruntime-web on WebGPU at 5, 20 and 200 steps (the solver's trajectory)
#   probewasm the same on WASM at 5 and 20 steps
#   first     the sketch front end's tensors at 5 steps, WebGPU against CPU, in graph order (OUT/first.md)
#   repro     the minimal reproduction: one LayerNormalization, one Softmax, one magnitude (OUT/repro.md)
#   versions  the reproduction on WebGPU under onnxruntime-web $VERSIONS, fetched from npm (OUT/versions.md)
#   mended    the graph with the two causes mended, WebGPU against CPU at 5 steps (OUT/mended.md)
#   audio     every side's events rendered at the pinned seed against (c)'s (OUT/audio.json, ZIP)
#   table     OUT/gap.md, OUT/gap.json and results.md here
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
headless="$(dirname "$here")"
: "${CARVE:?set CARVE to the steerable-synth-setter checkout}"
OUT="${OUT:-$headless/out/gap}"
# the checkout bundle.sh build keeps: the export code at carve.pin, its environment, local/demo
EXPORT="${CARVE_DIR:-$headless/../../.carve}"
python="$EXPORT/.venv/bin/python"
# the four that fail `events` and two that pass it
SAMPLES="${SAMPLES:-surge-draw-1001,surge-draw-1005,surge-draw-1006,noise-burst,sine-220,surge-draw-1004}"
STEPS="5 20 200"
# the latest release and a development build, on 2026-12-10; the studio ships 1.29.0 (public/sound-match/ort)
VERSIONS="${VERSIONS:-1.31.1 1.33.0-dev.20261112-74f861c52}"
bundle="$(node -e "import('$headless/artifacts.mjs').then((a) => console.log(a.fetchBundle()))")"
probe="$OUT/solve-probe.onnx"
# the sketch front end from the audio to the tokens: the loudness, centroid and pitch paths
SKETCH='^(mean|conv1d_1|conv1d_2|mul_2|amax_2|maximum_1|clamp_min_3|mean_1|sub_5|conv1d_3|sqrt|sum_1|sum_2|div_2|where|sub_6|cat_1|conv1d_4|mul_9|layer_norm_16|leaky_relu_6|conv1d_12|softmax|stack_1|where_1|stack_2|cat_2|where_4|linear_33|linear_34|linear_35|add_25)$'
# a run directory per backend and step count, holding the inputs
folder() {
  local run="$OUT/$1-$2" name
  for name in ${SAMPLES//,/ }; do mkdir -p "$run/$name"; cp "$OUT/inputs/$name/input.wav" "$OUT/inputs/$name/input.json" "$run/$name/"; done
  echo "$run"
}
for stage in "$@"; do
  echo "=== $stage ==="
  case "$stage" in
    inputs) "$CARVE/.venv/bin/python" "$headless/inputs.py" --carve "$CARVE" --out "$OUT/inputs" ;;
    webgpu) for steps in $STEPS; do node "$headless/host.mjs" --run "$(folder webgpu "$steps")" --backend webgpu --steps "$steps" --only "$SAMPLES"; done ;;
    wasm) for steps in 5 20; do node "$headless/host.mjs" --run "$(folder wasm "$steps")" --backend wasm --steps "$steps" --only "$SAMPLES"; done ;;
    wasm200)
      run="$(folder wasm 200)"; pids=()
      for name in ${SAMPLES//,/ }; do
        node "$headless/host.mjs" --run "$run" --backend wasm --steps 200 --only "$name" > "$run/$name.log" 2>&1 & pids+=($!)
        sleep 8  # each host picks a free port by looking: let the one before bind its own
      done
      for pid in "${pids[@]}"; do wait "$pid" || echo "a WASM run failed: see $run/*.log"; done
      tail -n 1 "$run"/*.log ;;
    ort)
      [ -f "$probe" ] || "$python" "$here/probe.py" --bundle "$bundle" --out "$probe"
      pids=()
      for steps in $STEPS; do "$python" "$here/sides.py" ort --bundle "$bundle" --solve "$probe" --run "$OUT/webgpu-$steps" & pids+=($!); done
      for pid in "${pids[@]}"; do wait "$pid"; done ;;
    torch)
      pids=()
      for steps in $STEPS; do "$python" "$here/sides.py" torch --carve "$EXPORT" --bundle "$bundle" --run "$OUT/webgpu-$steps" $([ "$steps" = 200 ] || echo --trace) & pids+=($!); done
      for pid in "${pids[@]}"; do wait "$pid"; done ;;
    probe)
      [ -f "$probe" ] || "$python" "$here/probe.py" --bundle "$bundle" --out "$probe"
      for steps in $STEPS; do node "$here/probe.mjs" --run "$OUT/webgpu-$steps" --solve "$probe" --backend webgpu; done ;;
    probewasm) for steps in 5 20; do node "$here/probe.mjs" --run "$OUT/webgpu-$steps" --solve "$probe" --backend wasm; done ;;
    first)
      "$python" "$here/probe.py" --bundle "$bundle" --out "$OUT/solve-probe-sketch.onnx" --main "$SKETCH"
      "$python" "$here/sides.py" ort --bundle "$bundle" --solve "$OUT/solve-probe-sketch.onnx" --run "$OUT/webgpu-5" --tag=-sketch
      node "$here/probe.mjs" --run "$OUT/webgpu-5" --solve "$OUT/solve-probe-sketch.onnx" --backend webgpu --tag=-sketch
      "$python" "$here/first.py" --run "$OUT/webgpu-5" | tee "$OUT/first.md" ;;
    repro)
      "$python" "$here/repro.py" make --out "$OUT/repro"
      for backend in webgpu wasm; do node "$here/probe.mjs" --run "$OUT/repro" --solve "$OUT/repro/repro.onnx" --backend "$backend"; done
      "$python" "$here/repro.py" table --out "$OUT/repro" | tee "$OUT/repro.md" ;;
    versions)
      # the reproduction on WebGPU under other onnxruntime-web versions: the packages from npm, served in place of the studio's
      for version in $VERSIONS; do
        mkdir -p "$OUT/ort/$version"
        [ -d "$OUT/ort/$version/package" ] || (cd "$OUT/ort/$version" && npm pack --silent "onnxruntime-web@$version" > /dev/null && tar xzf onnxruntime-web-*.tgz)
        "$python" "$here/repro.py" make --out "$OUT/repro-$version"
        node "$here/probe.mjs" --run "$OUT/repro-$version" --solve "$OUT/repro-$version/repro.onnx" --backend webgpu --ort "$OUT/ort/$version/package/dist"
        { echo; echo "### onnxruntime-web $version"; echo; "$python" "$here/repro.py" table --out "$OUT/repro-$version"; } | tee -a "$OUT/versions.md.partial"
      done
      mv "$OUT/versions.md.partial" "$OUT/versions.md" ;;
    mended)
      "$python" "$here/probe.py" --bundle "$bundle" --out "$OUT/solve-mended.onnx" --mend
      "$python" "$here/sides.py" ort --bundle "$bundle" --solve "$OUT/solve-mended.onnx" --run "$OUT/webgpu-5" --tag=-mended
      node "$here/probe.mjs" --run "$OUT/webgpu-5" --solve "$OUT/solve-mended.onnx" --backend webgpu --tag=-mended
      "$python" "$here/mended.py" --bundle "$bundle" --run "$OUT/webgpu-5" | tee "$OUT/mended.md" ;;
    audio) "$CARVE/.venv/bin/python" "$here/audio.py" --carve "$CARVE" --run "$OUT" --zip "${ZIP:-$OUT/gap-samples.zip}" ;;
    table) "$python" "$here/table.py" --run "$OUT" --results "$here/results.md" ;;
    *) echo "unknown stage $stage" >&2; exit 2 ;;
  esac
done
