# Assets

The v2 host. It runs any bundle that meets the contract (Part I) and
holds no model constant.

| Path | What it is | Licence |
| --- | --- | --- |
| `synths.json` | The synths Sound Match is offered for, one row for each model of each plugin: `name`, `clapId`, `plugin` (the digest file beside the plugin bundle), `modelId` (what a device keeps of the chosen model), `modelName` (its caption), `model` (the bundle's directory), `clip` (the sample rate and length a prediction is rendered to), `preset` (optional: the file format the plugin's desktop build opens as a preset, which the Sound Match menu then offers as a download), `controls` (caption, control and range of the bundle's value inputs, by input name). The one place a synth or a model is named. Rows of one `name` are one device entry whose Sound Match menu and options dialog choose among the rows of its `clapId`; the first is what a device runs until another is chosen. A row with a `name` of its own is a device entry of its own | this repository's |
| `sounds.json`, `sounds/` | The sounds a visitor can match without a file of their own, one row each: `name`, `file`, `suits` (the audio input it is listed first for), `sha256`, `bytes`, `made`. Synthesised by `sound-match/sounds/make.py` | this repository's |
| `host.mjs` | The contract as pure functions: manifest, input and event checks, the frame rule, each with its error code | this repository's |
| `host/worker.mjs` | The run: fetch and verify the bundle, run its graphs in order, check the events, render | this repository's |
| `host/audio.mjs`, `noise.mjs` | Decode a sound to an input's rate and length; seeded normal noise | GPL-3.0 (synth-setter) |
| `model/`, `models/<modelId>/` (git-ignored) | A v2 bundle each, written by `synth-setter-export`: `manifest.json`, `solve.onnx`, `events.onnx`, `state.bin`. `model/` is the row that names it (Demo); `sound-match/bundle.sh` installs them all | GPL-3.0; `solve.onnx` embeds PESTO `mir-1k_g7` weights (LGPL-3.0) |
| `ort/` | onnxruntime-web 1.29.0: the WebGPU bundle and the plain WASM bundle | MIT |
| `plugin-ui/` (git-ignored) | Surge XT 1.3.4 with its editor, built by `surge-xt-webclap/build.sh`: the bundle and its digest `surge-xt-1.3.4.wclap.json` | GPL-3.0-or-later |

## Limits

- A match cannot be interrupted: the studio cancels by terminating the worker.
- The worker holds one bundle. Choosing another model releases its sessions and loads the other from storage.
- A failure is an `error` reply with the contract's code and a message.
- The WebGPU bundle's WASM kernels have no float64, which the event columns use: CPU runs use the plain WASM bundle.
- The bridge does not re-send a parameter value equal to the one the plugin holds, and exposes one note port.
- More than 128 notes on one frame are refused.
- Storage: each graph and the state file is kept in OPFS, `sound-match/model/<sha256>`, and read from there in later
  sessions. A stored file is hashed again before every use; one that differs is removed and downloaded. A mismatch, a
  failed read or a failed write is a console warning, a progress message and an entry of `ready.notices`;
  `ready.files` says where each file came from. The manifest is always fetched. Fetches are CORS requests without
  credentials, so a server may redirect a large file to another origin that answers `access-control-allow-origin`.
- A render is not repeatable in the studio: Surge XT 1.3.4 seeds its random generator from the wall clock's second
  when it is created and starts each free-running oscillator at a random phase, as it does in any host. The studio
  renders a match with the real clock, the clock the device on the track will run with. A `run` message may carry
  `renderSeed` (an integer from 0 to 4294967295): the plugin of that render then reads a clock and random bytes that
  depend on the seed alone, and the same events give the same samples. Only the checks send it.
