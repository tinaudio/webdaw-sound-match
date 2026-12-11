# Sound Match

Sound Match generates a Surge XT 1.3.4 preset from a reference sound and puts it on a new track. Everything in this
directory, plus the files listed below, is not upstream openDAW.

The host follows the v2 bundle contract; `../packages/app/studio/public/sound-match/host.mjs` holds its rules.

## Layout

| Path | What it is |
| --- | --- |
| `surge-xt-webclap/` | Builds Surge XT 1.3.4 with its editor as the WCLAP bundle the feature loads |
| `bundle/` | The model bundles: `fetch.mjs` downloads and verifies the release a pin names. `bundle.pin` is the first model's; every other model of the registry has `models/<modelId>.pin`, and `models.mjs` holds the registry and the pins to each other |
| `e2e/opendaw/` | The browser checks and their runner, `run.sh` |
| `examples/`, `examples.sh`, `examples.pin` | The listening-examples page the site serves at `/examples/`: its style sheets, script, fonts and figure. Its data (`index.html`, `data/manifest.json`, `audio/`) is made by the steering evaluation of `tinaudio/steerable-synth-setter` and is the release `examples.pin` names; `examples.sh publish` releases a new run, `examples.sh install` assembles the page |
| `e2e/settings/` | The dialog's settings, the studio against Python on the same feeds: `run.sh` |
| `../packages/app/studio/src/service/SoundMatch.ts` | The service: the synth registry, the start project, the plugin and model downloads, run a match, apply it |
| `../packages/app/studio/public/sound-match/synths.json` | The registry: the one place a synth or a model is named. One row for each model of Surge XT 1.3.4 |
| `../packages/app/studio/src/ui/devices/audio-effects/SoundMatchDialog.tsx` | The options dialog, generated from the bundle's inputs |
| `../packages/app/studio/src/ui/devices/audio-effects/WclapDeviceEditor.tsx` | Upstream's device editor, with the Sound Match menu and the one-click load |
| `../packages/app/studio/src/sound-match/` | The inference worker's entry and its render stage: the plugin hosted by openDAW's `WclapBridges` inside the worker; the unit tests of both (`host.unit.test.mjs`, `BridgeRender.test.ts`) |
| `../packages/app/studio/public/sound-match/` | ONNX Runtime Web and the worker's other stages; the model and plugin bundles go here and are git-ignored |

## Start

Opening the studio lands on `/create`, in a project that holds one WebCLAP instrument.

- The 30 MB plugin is not fetched at boot. The device has a **Load Surge XT 1.3.4 (Sound Match)** button; the first
  click downloads the plugin once, with megabytes shown on the device.
- A browser that stored the plugin before gets it selected at boot, with no download and no click.
- A deep link such as `/imprint` keeps its own page.

## Menu

In **Load Plugin**, the Surge XT 1.3.4 (Sound Match) entry can be chosen only on a device that has no loaded
parameters; on a device that already runs a plugin it is greyed out, so add a new instrument for it.

## Match

The device's **Sound Match** menu, for a bundle that declares two audio inputs:

- **Match an audio file...**: one file, fed to every audio input.
- **Match a reference and a control sound...**: one chooser, both files; every value at the bundle's default. The
  first file is the reference (`content`), the second the control sound, whose pitch, loudness and spectral centroid
  over time are the acoustic controls (`sketch`). The result names each file's role, and **Match again** swaps
  them. The entry is made from the manifest's `inputs` and is absent for a bundle with one audio input.
- **Match with options...**: every input of the bundle.
- **Match bundled sounds: reference, then control sound**: no file needed. The first submenu picks the reference, the
  second the control sound, each listing the sounds that suit the role first; the last click runs the match.
  **Listen to a bundled sound** plays one. The options dialog offers the same sounds under each audio row, beside
  **Choose…**, and its **Play** button plays the row's sound, bundled or the user's own. A bundled sound is fetched
  when it is first chosen.
- **Download preset (.fxp)**: the device's current plugin state as a file desktop Surge XT opens, named after the
  device. The plugin is asked to save first, so an edit made in its own window is in the file. A Surge `.fxp` is a
  60-byte chunk header (`CcnK`, `FPCh`, the id `cjs3`, the patch's name, the length) and then exactly the state the
  plugin saves, which begins with `sub3`; the row's `preset` in `synths.json` names the format. The entry is greyed
  out, with the reason, while the plugin has saved no state. `e2e/opendaw/preset.mjs --out <directory>` keeps a
  matched device's file, and `e2e/opendaw/preset.py` loads it in SurgePy and holds its parameters and its sound to
  what the match predicted.
- **Steering strength** in the options dialog is the bundle's `sketch_cfg`: the classifier-free guidance applied to the
  acoustic controls. Its row names 0 to 10 as its range (`advised` in `synths.json`); up to 200 is still taken, and
  a match can come out silent well above 10, sooner at few steps. **Reference strength** is `content_cfg`, the
  classifier-free guidance applied to the reference.

## Sounds

Eight sounds come with the site, in `../packages/app/studio/public/sound-match/sounds/`, listed in `sounds.json`
beside them: `name`, `file`, `suits` (the audio input a sound is listed first for), `sha256`, `bytes` and `made`.
Each is three seconds, mono, 16 bit, 44.1 kHz, 265 kB. All are synthesised by `sounds/make.py` as sums of sine
partials from the numbers in that file; no recording, sample or preset of anyone else's is read, so they are this
repository's own work under its licence.

| Sound | Listed first as | How it is made |
| --- | --- | --- |
| Bright saw | reference | A sustained sawtooth on A3, with a quieter second voice 8 cents above it |
| Soft pad | reference | A dark tone on C4 that fades in over a second and out again: twelve partials falling as 1/k^2 |
| Pluck | reference | A plucked string on G3: every partial starts at once and the higher ones die sooner |
| Bell | reference | A bell on A4: five partials that are not whole multiples, each with its own decay |
| Rising line | control sound | One note that glides up two octaves, A2 to A4, at a steady loudness |
| Swell | control sound | One held note on A3 that swells from nothing to full and back, brightening as it grows |
| Rhythm | control sound | Short notes on E4 in a long-short-short pattern, hollow in tone (odd partials) |
| Voice | control sound | A sung-like tone: a pulse train on about D3 with vibrato, shaped by three vowel resonances that move from "ah" to "oo" |

The check fixture `e2e/opendaw/reference.wav` is not one of them: how it was recorded is not written down.
- **Model: ...**, when the registry names more than one model for the plugin: the model every entry above runs. The
  options dialog has the same selector. The choice is kept on the device and saved with the project; a device that
  never chose runs the plugin's first row. A matched device keeps the model that made it.

To offer the models as separate devices instead, give a row a `name` of its own in `synths.json`: each name gets its
own Load button and Load Plugin entry, and a device loaded from it runs that row's model.

## Run

```bash
sound-match/bundle.sh                          # the published v2 model bundle (268 MB, git-ignored); --build exports one
sound-match/plugin.sh <archive>               # the 30 MB plugin bundle, checked against plugin.pin; --build builds it
npm ci && npx turbo build --filter=@opendaw/app-studio
(cd packages/app/studio && npx vite preview --port 8080) &
```

Serve the studio on a port from 8080 to 8089: openDAW's asset host allows only those origins.

## Fuzz

```bash
STUDIO_URL=https://<host> node sound-match/e2e/opendaw/fuzz.mjs --seed 1 --minutes 60 --bundled
```

A seeded fuzzer of a served studio: odd input files (`fuzz-files.mjs` makes them from their names), every row of the
options dialog at random, each model, both backends, and misbehaviour around a match (cancel, undo, reload, two tabs,
a dropped download, a corrupted stored file). One JSON line per case with its outcome class and the command that
replays it. Nothing is judged.

## Artifacts

Nothing the studio or its checks load is copied in by hand.

| Artifact | Command | Pinned by |
| --- | --- | --- |
| Model bundles | `sound-match/bundle.sh` | One pin per model. `bundle/bundle.pin` (the first row's): a release of this repository and the SHA-256 of its manifest. `bundle/models/<modelId>.pin`: the same, and what the bundle was made from. `bundle/publish-model.sh <modelId> <directory>` releases a bundle another repository exported and writes the tag into its pin; a pin without a tag reads its files from `$SOUND_MATCH_LOCAL_MODELS/<modelId>` and checks them against the manifest's SHA-256. For the first: `bundle.sh --build` exports one instead, with the exporter at the commit `carve.pin` names, from a checkpoint and statistics `bundle/bundle.sh` pins by SHA-256. `PROVENANCE.json` beside the bundle records which and the manifest's SHA-256 |
| Plugin bundle | `sound-match/plugin.sh` | `plugin.pin`, the SHA-256 of one build by `surge-xt-webclap/build.sh` |
| Fixture sounds | `e2e/opendaw/FIXTURES.md` | SHA-256 per file |
| Bundled sounds | `uv run --no-project --python 3.12 --with numpy==2.2.6 python sound-match/sounds/make.py` | `sounds.json`: SHA-256 and length per file; `make.py --check` holds the files to what it writes |

A new plugin build is compared with the one it replaces before `plugin.pin` moves: the plugin's id and version, its
parameter list, its saved state, and the clips both render (bounds in the two files).

```bash
(cd packages/app/studio && PLUGIN_OLD=<archive> PLUGIN_NEW=<archive> SURGE_BASE_PRESET=<surge-simple.fxp> \
    npx vitest run --config vitest.config.ts src/sound-match/PluginCompare.test.ts)
node sound-match/e2e/opendaw/compare-records.mjs <old> <old again> <new>   # records of v2-match.mjs --out
```

The bundle carries Surge's factory patches and wavetables, not `patches_3rdparty` and `wavetables_3rdparty`
(2371 patches, 573 wavetable files): those are absent from the editor's patch browser and wavetable menu. A patch
holds its wavetable, so a saved one that used a third-party wavetable still plays.

The browser checks refuse any other model or plugin bundle and print what they ran. They are local only: the
plugin bundle is not published, so CI runs the unit checks.
