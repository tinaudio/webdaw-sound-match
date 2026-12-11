# Releases

What a repository holding this code must publish as releases before its checks and its site build work, and how.
Each command creates the first free tag of its series and never overwrites one; it writes the tag into the pin it
belongs to, and that pin is then committed. In a repository with no releases every series starts at `v1`, so the
tags below are today's and the pins will name others. Commands that publish need `gh` logged in with write access.

## Order

1. `sound-match/bundle/repin.sh <commit of tinaudio/steerable-synth-setter> [branch]`: moves `carve.pin` and the model
   pins to the export code's commit, exports the three bundles and compares them with the releases the pins name.
   With no release to compare with, the exports are in `sound-match/bundle/out`.
2. The three model releases, then the render release (below).
3. Commit the pins. `sound-match/bundle.sh` then installs the models for the studio build and the checks.

## Model bundles

Read by `bundle/fetch.mjs` (the studio build, `deploy/tree.sh`, the browser checks, CI's `bundle` job). Each holds
`manifest.json`, `solve.onnx`, `events.onnx`, `state.bin`, `smoke.json` and `PROVENANCE.md`. `events.onnx`
(`a0b2ca1c32f9d6c05b76be3509183ff6c1bcc25e7d695fb1a39bf566b658d519`, 9373 bytes) and `state.bin`
(`56fd4900e1b9432c1beb2becf4a71ada5340b16248ba7e53fde8fffc61ca28a2`, 52602 bytes) are the same file in all three.

| Model | Pin | Tag today | `manifest.json` SHA-256 | `solve.onnx` SHA-256, bytes | `smoke.json` SHA-256 | Published by |
| --- | --- | --- | --- | --- | --- | --- |
| demo | `bundle/bundle.pin` | `sound-match-model-v4` | `f6c2eac10cdd2b41b876f70f504cc160d347ea9d5961113bde78a595db5a2f38` | `08973fa2b80f92d33986ec9781a638a34a1a324bcebf51b020e34a75927bd61f`, 193331968 | `3c1939cfe775f22011b40ca5a1b8ac516150a3408768be3812cc7ddd7744549f` | `bundle/bundle.sh publish` (exports, then publishes) |
| cond_mel | `bundle/models/cond_mel.pin` | `sound-match-model-cond-mel-v2` | `1f2db50bbebfe4893ca104f5b3db5445216ac08bf4118fcb18167ca7d23a11ab` | `c0bae2cd50a47a7bd9dfb3d4ed643e7c7d65f588ab3cc9c34fa9d405b0d920b5`, 193609536 | `eb6f898b76c5484d1f6b22c902137e05b9d5284d7b527c121b86be039174fad6` | `bundle/publish-model.sh cond_mel bundle/out/repin/cond_mel`, the pin's `tag` emptied first |
| joint_mel | `bundle/models/joint_mel.pin` | `sound-match-model-joint-mel-v2` | `b97cb169aa177bca1ff4b74580bcebb6420c95632b94b8488a0ebd8bb58d3e14` | `e36b0adfaddb4778aa4ef10bdcb65349c4d96f2f8006c56f3da630cbcab0484e`, 195260716 | `7403c6ad0210e246f63845bed3bb41693d12d1d3758f951b3d7a36e15097f087` | `bundle/publish-model.sh joint_mel bundle/out/repin/joint_mel`, the pin's `tag` emptied first |

The digests hold for an export on `cuda` (`BUNDLE_DEVICE`) from the checkpoints the pins name; `repin.sh` says so
when they do. If an export differs, the pin's `manifestSha256` is set to the new manifest's before publishing.

What each `PROVENANCE.md` states, written by the publishing command from the pins: the files with digest and size;
the checkpoint and its statistics as Hugging Face URIs at a revision, with their SHA-256; the export code as
`tinaudio/steerable-synth-setter`, branch and commit; the export device, command and tool versions (demo); the licence
(GPL-3.0; `solve.onnx` embeds PESTO `mir-1k_g7` weights, LGPL-3.0). `publish-model.sh` refuses a checkpoint that is not
readable from Hugging Face without credentials.

## Render-stage fixtures

Read by CI's `host` job and `RenderFixtures.ts` through `render.pin`.

| Tag today | Asset | SHA-256 | Bytes |
| --- | --- | --- | --- |
| `sound-match-render-v2` | `module.wasm` | `876694a1e5c9c1cf351eb77a11fe9d600cd76a4ba1abbbb1099f02e0bb8f1ede` | 6816740 |
| | `surge-simple.fxp` | `a711ad32d8bded0afad53f46477d09c8a284c9708cfebca099751048253be31b` | 52662 |
| | `NOTICES.md` | `9b58a8d20803744e38c79d39d8b5f26108f298d925d6599a1b2c006c713d07ea` | 6438 |
| | `surge-xt-1.3.4-wclap-licences.tgz` | not pinned: an archive made at publish time | |

Published by `sound-match/render-release.sh <surge-xt-1.3.4.wclap.tgz> <surge-simple.fxp>`: the archive is the one
`plugin.pin` names, the preset is `presets/surge-simple.fxp` of `tinaudio/steerable-synth-setter`. Its notes state the
archive's digest, the module's and the preset's.

## Listening-examples data

Read by `examples.sh install` (so by `deploy/tree.sh`) through `examples.pin`.

| Tag today | Asset | SHA-256 | Bytes |
| --- | --- | --- | --- |
| `sound-match-examples-v6` | `examples-data.tgz` | `d3b74c332be7c702514f1d4bd37a12048f00ff46456ea183e08b23cf9dd44485` | 2019657 |

Published by `sound-match/examples.sh publish <built page>`: `index.html`, `data/manifest.json` and `audio/` of a page
built from a steering-evaluation run of `tinaudio/steerable-synth-setter`. Its notes state the archive's digest and the
run (checkpoint, pairs, seed, steps) from `data/manifest.json`. The page's build is not in this repository.

## Not covered by a command

- The plugin archive `surge-xt-1.3.4.wclap.tgz` (`plugin.pin`: `350651a3ff232785a5bc00107ee4ab1d6f60932e73e9eae48f467d56bc7053c0`,
  29724406 bytes) is in no release. `surge-xt-webclap/build.sh` builds it, but its bytes depend on the build
  directory, so a new build has another digest and `plugin.pin` must be moved to it, and `render-release.sh` run on it.
- `e2e/headless/artifacts.mjs` reads `module.wasm` `1478715fcd43cf741652b795a7309534e08c9d7c37cae782b544a5c513d9dca0`
  from the tag `sound-match-render-v1`. No command here makes that file: it is the module of an earlier build of the
  plugin. The headless check needs that release recreated by hand from a kept copy, or its pin moved to `render.pin`'s
  module.
