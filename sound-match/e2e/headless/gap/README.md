# Gap

Why `events` (the worker's prediction against the Python one, limit 1e-5) fails on surge-draw-1001, 1005, 1006 and
noise-burst. A measurement: it asserts nothing and changes no check. Numbers: `results.md`, written by `gap.sh table`.

## Found

The worker on WebGPU is the side that parts; WASM, onnxruntime CPU and torch CPU agree. It parts before the solver's
first step, in the sketch tokens, and is as large at 5 steps as at 200. Two causes, both on quiet frames, both in
onnxruntime-web's WebGPU backend (the studio ships 1.29.0):

1. **LayerNormalization is wrong on a row that is constant or nearly so** (a bug, `repro.py`): NaN for a constant
   row, a wrong value for a nearly constant one. The pitch network's first node normalizes each frame's log
   spectrum, which is clamped to one floor value in a silent frame. Softmax on WebGPU then returns zeros for a NaN
   row where the CPU returns NaN, so the graph's output stays finite and nothing fails. Still present in 1.31.1
   (the latest release); fixed in 1.33.0-dev.20261112. This is noise-burst.
2. **Squares below float32's normal range are zero on the GPU** and denormal on a CPU. The spectral centroid is a
   ratio of sums over the spectrum's magnitude, so a tail that has decayed to 1e-15 counts as much as a loud frame,
   and there the two sides compute it from different numbers. Present in every version tried: it is the GPU's
   arithmetic. The CPU's value in such a frame is itself made of denormals and is not the exact one either
   (`mended` moves it by up to 6e-2 in the events). This is surge-draw-1005, 1006 and 1001.

With both mended in the graph (`probe.py --mend`: each an identity in exact arithmetic) WebGPU agrees with the CPU
within 1e-5 on the four samples. sine-220 is a third, smaller thing: onnxruntime's CPU kernels (native and WASM)
sit 3e-5 from torch CPU and WebGPU there, over the limit between two CPU runtimes.

## Run

Local only: the GPU, the built studio, the carve (as `../run.sh`) and the checkout `bundle.sh build` keeps
(`CARVE_DIR`, default `sound-match/.carve`: the export code at `carve.pin`, its environment, the checkpoint).

```bash
CARVE=<steerable-synth-setter checkout> CARVE_DIR=<export code checkout> sound-match/e2e/headless/gap/gap.sh \
  inputs webgpu wasm wasm200 ort torch probe probewasm first repro versions mended audio table
```

Each stage is under ten minutes; all of them about fifty. `wasm200` starts one browser per sample.

## Files

| File | What it is |
| --- | --- |
| `gap.sh` | The stages in order |
| `sides.py` | (c) onnxruntime CPU and (d) the carve's `Solve` under torch, on the feeds the worker recorded |
| `probe.py` | solve.onnx with more outputs: the solver's state after every step, the tensors its loop reads, any named tensor; `--mend` |
| `probe.mjs` | A graph under the studio's onnxruntime-web in headless Chromium, every output; `--ort` names another version's files |
| `first.py` | The sketch front end's tensors in graph order, WebGPU against CPU |
| `repro.py` | The minimal reproduction: one LayerNormalization, one Softmax, one magnitude |
| `mended.py` | The mended graph on WebGPU against the CPU |
| `audio.py` | Each side's events rendered at the pinned seed against (c)'s; the samples zip |
| `table.py` | `gap.md` and `gap.json` |
| `results.md` | `gap.md` of the run this was written from |
