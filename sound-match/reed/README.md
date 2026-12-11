# Reed

The second synth of the Sound Match checks. It exists so that nothing in the host, the service or the UI can pass by
being Surge-shaped. It is not shipped: no row of the studio's `synths.json` names it.

| File | What it is |
| --- | --- |
| `reed.c`, `reed.wasm` | A CLAP instrument: 7 parameters (ids 11 to 40, five ranges that are not 0 to 1), a 96-byte binary state, 8 voices of two sines. A render repeats bit for bit. |
| `bundle.py`, `bundle/` | A v2 bundle for it: one graph (`predict.onnx`, arithmetic, no weights), `state.bin`, `manifest.json` |
| `build.sh`, `sources.json` | Regenerates `reed.wasm` and `bundle/` from pinned emsdk, CLAP headers and onnx, and records every file's SHA-256. A rebuild gives the same bytes |
| `reed.mjs` | The plugin's and the graph's arithmetic a second time, in JavaScript: what a check compares against |
| `reed.test.mjs` | Every committed file against `sources.json`; the bundle against the contract's manifest rules and its own digests |
| `samples.json`, `judge.mjs` | The sounds and thresholds the two checks below use, and the verdict on one run |
| `../../packages/app/studio/src/sound-match/HostRun.test.ts` | The bundle through the host's worker and the plugin, under Node |
| `ui.mjs` | The same through the built studio's service and UI, in a browser; needs the studio served |

## Shape

| | Surge XT 1.3.4 bundle | Reed bundle |
| --- | --- | --- |
| Graphs | 2 | 1 |
| Audio inputs | 2, stereo, 44100 Hz, 4 s | 1, mono, 16000 Hz, 1 s |
| Noise inputs | 1 | 0 |
| Value inputs | 13 | 2 (`tilt` float32, `octave` int64) |
| Parameter rows | 89, all at 0 s | 7 over 6 ids, one at 0.7 s |
| Notes | 1, channel 0, id -1 | 2, channels 0 and 2, ids -1 and 5 |
| State | Surge's XML patch | `REED`, version, rows of id and value |
| Render clip | 44100 Hz, 176400 frames | 48000 Hz, 72000 frames |

These are assertions about a made-up synth: they pass or fail and keep no audio, dataset or archive.

## Limits

The graph is not a trained model and Reed is not a product: a match here says the pipeline carried a second synth's
bundle to its plugin, not that a model matched a sound.
