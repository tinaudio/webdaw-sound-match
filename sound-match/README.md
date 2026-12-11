# Sound Match

Sound Match predicts a Surge XT 1.3.4 patch from a target sound and puts it on a new track. Everything in this
directory, plus the files listed below, is not upstream openDAW.

The host follows the v2 bundle contract; `../packages/app/studio/public/sound-match/host.mjs` holds its rules.

## Layout

| Path | What it is |
| --- | --- |
| `surge-xt-webclap/` | Builds Surge XT 1.3.4 with its editor as the WCLAP bundle the feature loads |
| `bundle/` | The published model bundle: `fetch.mjs` downloads and verifies the release `bundle.pin` names |
| `e2e/opendaw/` | The browser checks and their runner, `run.sh` |
| `../packages/app/studio/src/service/SoundMatch.ts` | The service: the synth registry, the start project, the plugin and model downloads, run a match, apply it |
| `../packages/app/studio/public/sound-match/synths.json` | The registry: the one place a synth is named. Surge XT 1.3.4 is its only row |
| `../packages/app/studio/src/ui/devices/audio-effects/SoundMatchDialog.tsx` | The options dialog, generated from the bundle's inputs |
| `../packages/app/studio/src/ui/devices/audio-effects/WclapDeviceEditor.tsx` | Upstream's device editor, with the Sound Match menu and the one-click load |
| `../packages/app/studio/src/sound-match/` | The inference worker's entry and its render stage: the plugin hosted by openDAW's `WclapBridges` inside the worker; the unit tests of both (`host.unit.test.mjs`, `BridgeRender.test.ts`) |
| `../packages/app/studio/public/sound-match/` | ONNX Runtime Web and the worker's other stages; the model and plugin bundles go here and are git-ignored |

## Start

Opening the studio lands on `/create`, in a project that holds one WebCLAP instrument.

- The 263 MB plugin is not fetched at boot. The device has a **Load Surge XT 1.3.4 (Sound Match)** button; the first
  click downloads the plugin once, with megabytes shown on the device.
- A browser that stored the plugin before gets it selected at boot, with no download and no click.
- A deep link such as `/imprint` keeps its own page.

## Menu

In **Load Plugin**, the Surge XT 1.3.4 (Sound Match) entry can be chosen only on a device that has no loaded
parameters; on a device that already runs a plugin it is greyed out, so add a new instrument for it.

## Run

```bash
sound-match/bundle.sh                          # the published v2 model bundle (268 MB, git-ignored); --build exports one
sound-match/plugin.sh <archive>               # the 263 MB plugin bundle, checked against plugin.pin; --build builds it
npm ci && npx turbo build --filter=@opendaw/app-studio
(cd packages/app/studio && npx vite preview --port 8080) &
```

Serve the studio on a port from 8080 to 8089: openDAW's asset host allows only those origins.

## Artifacts

Nothing the studio or its checks load is copied in by hand.

| Artifact | Command | Pinned by |
| --- | --- | --- |
| Model bundle | `sound-match/bundle.sh` | `bundle/bundle.pin`: a release of this repository and the SHA-256 of its manifest. `bundle.sh --build` exports one instead, with the exporter at the commit `carve.pin` names, from a checkpoint and statistics `bundle/bundle.sh` pins by SHA-256. `PROVENANCE.json` beside the bundle records which and the manifest's SHA-256 |
| Plugin bundle | `sound-match/plugin.sh` | `plugin.pin`, the SHA-256 of one build by `surge-xt-webclap/build.sh` |
| Fixture sounds | `e2e/opendaw/FIXTURES.md` | SHA-256 per file |

The browser checks refuse any other model or plugin bundle and print what they ran. They are local only: the
plugin bundle is not published, so CI runs the unit checks.
