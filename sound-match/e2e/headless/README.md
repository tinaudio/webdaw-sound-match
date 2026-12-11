# Headless

A real v2 bundle through the v2 host into the real Surge XT 1.3.4 WCLAP module, with no studio and no UI, and a
verdict on the audio that comes out.

```
declared sound -> the studio's worker chunk in headless Chromium (onnxruntime-web, WebGPU: solve.onnx, events.onnx)
               -> checked events -> BridgeRender -> module.wasm renders -> match audio
```

Nothing is stubbed and no UI is involved: the page creates the worker the built studio ships, sends it the studio's
`load` and `run` messages (`run` with a `renderSeed`, see Clock), and decodes and draws with the studio's own `audio.mjs` and `noise.mjs`. The bundle is
the release `sound-match/bundle/bundle.pin` names, fetched and verified by `sound-match/bundle/fetch.mjs`; the module is
release `sound-match-render-v1` of this repository, by a SHA-256 pinned in `artifacts.mjs`.

## Run

Local only: it needs a GPU and a `steerable-synth-setter` checkout. CI runs `checks.py` (the declaration, the
formulas and the metric code) and no model.

```bash
npm ci && (cd sound-match && npm ci) && npx turbo build --filter=@opendaw/app-studio
CARVE=<steerable-synth-setter checkout> sound-match/e2e/headless/run.sh
```

`host.mjs` starts its own `vite preview` on 127.0.0.1, checks that the served `index.html` is the build's, and
stops it. It also runs three failure cases, which only assert: a file that differs from its digest
(`bundle/digest`), a plugin version the bundle does not list (`bundle/plugin`), audio with three channels
(`input/channels`).

## Clock

Surge XT 1.3.4 calls `srand(time(nullptr))` when it is created and starts each free-running oscillator at a random
phase, so two renders of one prediction differ: by up to 3.4 dB in band profile and 34 % in level on these samples
(`spread.sh`). The host therefore sends the worker `renderSeed`, the seed of the trusted renderer
(`trustedRenderSeed`): the plugin's clock and random bytes depend on the seed alone and the same events give the
same samples, in the worker and in the trusted renderer alike. The studio sends no seed.

What each check can then say:

| Check | Says |
| --- | --- |
| `events` | The worker's prediction is the Python one, column by column |
| `render-samples` | The worker's render stage is the trusted one: the same events and seed, sample by sample |
| `render-profile`, `render-level` | What the difference between the two predictions does to the sound |
| `match-profile` | How far the match is from the sound: the median over clock seeds 0 to 9, since one seed's value is repeatable but is that seed's |

`demo-reference-wasm5` runs on WASM at 5 steps for the first three only.

`--render-seed real` runs the host as the studio does; `render-samples` then fails, as there is nothing to compare.

## Files

| File | What it is |
| --- | --- |
| `samples.json` | The declared sounds, seeds and thresholds, committed before the first run |
| `sounds.py` | The formula sounds, the WAV files, the band profile and level metrics |
| `inputs.py` | Writes each declared sound as `input.wav` |
| `artifacts.mjs` | The bundle through `bundle/fetch.mjs`; the module by release tag and SHA-256 |
| `host.mjs` | The host stage: the built studio's worker in headless Chromium, and the failure cases |
| `trusted.py` | The trusted prediction: the bundle under onnxruntime on the same feeds |
| `report.py` | The trusted render, the thresholds, the Lance dataset, the folder and the zip |
| `spread.sh`, `spread.py` | The measurement of the clock's effect on every check; asserts nothing |
| `checks.py` | What runs without the bundle |
| `run.sh` | The steps in order |
| `gap/` | Why `events` fails on WebGPU on four samples: the measurement and what it found (`gap/README.md`) |

## Outputs

- A Lance dataset, one row per sample: the input, match and expected audio (float32, channels concatenated), the
  predicted parameters, the events, the raw columns of host and trusted side, every metric, each check's result, the
  bundle and module identity, the seed.
- `headless-e2e-samples/` and its zip: per sample `reference.wav`, `match.wav`, `expected.wav`, `params.json`,
  `metrics.json`; `index.md` and `index.csv` list every sample, failures included.

## Verdict

A sample passes when every threshold that applies to it passes; the run exits non-zero when any sample fails.
The thresholds and where each number was recorded are in `samples.json`. `expected.wav` is the trusted side: the
same bundle under onnxruntime on the same input and noise, rendered by the carve's seeded `WclapRenderer`. That
renderer runs the same `BridgeRender` source as the host, so it is independent of the host in the model runtime
and in the process around the plugin, not in the plugin or the bridge.
