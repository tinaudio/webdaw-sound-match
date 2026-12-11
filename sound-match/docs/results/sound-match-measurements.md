# Sound Match in openDAW: measurements and code-reading record

> **What this is**: every measurement, quoted assertion and line-level code
> citation that the design document
> `opendaw-integration.md` (not in this repository) carried before it
> was rewritten for design A on 2026-12-09. The design document now states
> targets and check names; the recorded values live here.
> **Source**: Part B is copied verbatim from the design document at commit
> `ba3418df` on `feat/surge-ui-sound-match`. Nothing in it was re-measured or
> edited for this file.
> **Handles**: `M1` to `M12` (measurements), `Q1` to `Q30` (questions),
> `R1` to `R8` (risks), `F1` to `F27` (failure modes) and `D1` to `D6`
> (decisions) are defined in Part B and are the handles the implementation plan
> uses. In Part B a `§N` reference points into the design document **as it was
> at `ba3418df`**, not into the current one; Part B keeps the old section
> numbers in its headings so those references resolve inside this file.

______________________________________________________________________

## Part A. How these results relate to design A

Everything in Part B was measured on the two-binary design: the worker rendered
and saved the patch with the demo's C host and a headless Surge build, and the
editor build played it on the track. Design A replaces the worker's renderer by
openDAW's bridge hosting the editor build's `module.wasm`. Nothing of design A
has been built or run.

| Result in Part B | Under design A |
| ---------------- | -------------- |
| Parity of the 89 predicted parameters and the note with the demo's record (§4, §6.5, Q8) | Still applies: the field, sampler and decode stages are unchanged |
| The apply: created device, no parameter write, untouched source, undo, persistence, accumulation, cancel (M11, M12, Q22 to Q28) | Still applies: the apply is unchanged. It must be re-run once the state comes from the bridge |
| Audio distance between the worker's render and the device on the track, 2.3 to 3.6 dB (§4, R1) | Superseded: one binary renders and plays. To be re-measured; the expected figure is the same-plugin floor, 1.00 to 2.61 dB |
| The worker's mel error and rendered audio against the demo's record | No longer comparable: the renderer is a different binary |
| M1 to M10, Q1 to Q5, Q13, Q17, §12.5 to §12.8 | Record of the in-place designs. Kept because §8.4 of the design document names the in-place write as an alternative |
| M3, M4 (parameter events for type switches and "FX Disable") | **Newly relevant.** Design A sends the 89 predictions as parameter events in the worker. Checked against the shipped manifest on 2026-12-09: all 89 are `continuous`, and no name matches `Type`, `Mode`, `Routing` or `FX Disable`, so the 89 events reach neither defect |

### Facts established after `ba3418df`, by reading and not by running

- **The CLAP parameter id is a hash of the name.** The native Surge XT 1.3.4
  CLAP and the editor build both use JUCE's string hash of Surge's storage name
  (`clap-juce-wrapper.cpp:529-533`; open-webclap `juce_webclap_bridge.h:38-42`;
  `SurgeSynthProcessor.cpp:1721`). synth-setter's committed map
  (`surge_simple_param_map.json`) holds that id as `clap_param_id` beside the
  SurgePy `synth_side_id`: 2005836581 and 320 for `a_amp_eg_attack`. The hash
  was computed by hand for `a_env1_attack`, `a_env1_decay` and `a_env1_release`
  and equals the map in all three. The other 86 are unchecked, and no id was
  read from a running editor module. This answers the id relation that Q9 in
  Part B records as unread.
- **The shipped manifest's `id` is the SurgePy number**, written by
  synth-setter's `export_browser_surge_bundle.py` from `identity.synth_side_id`.
  The headless build accepted it only because its patch reports `p->id` as the
  CLAP id (`surge-xt-wclap/patches/surge-xt-1.3.4-wasm.patch:374`).
- **The manifest names two Surge versions**: `nativeReferenceVersion` "1.3.4"
  and `wasmTargetVersion` "1.4.0". The editor build's descriptor declares
  1.3.4. Nothing compares them.
- **Sizes**: the worker's `surge-xt.clap.wasm` is 6,467,500 bytes; the editor
  bundle's `module.wasm` is 6,816,722 bytes of a 263,064,830-byte archive.
- **openDAW has one engine**, the Rust one compiled to WebAssembly; the vendored
  tree has no TypeScript engine.

### The later recorded run, on `impl/clap-event-contract` at `27e2e8db`

`e2e/opendaw/results/run-2026-12-09-euler-default.log` on that branch exited 1
with two sections failing. Every other section passed, including the headed
full match with Euler and with RK4.

- **`plugin-identity`**: 14 passed, 1 failed. The script timed out waiting for
  "Load Plugin" when adding a second device (`e2e/opendaw/lib.mjs:212`). The
  log header says the same failure was in the previous day's run. Not
  diagnosed: test fault or product fault is unknown.
- **`accumulation`**: the render-block budget check failed, mean 117.9% of a
  block with 11 instances, while other jobs loaded the machine. Rerun alone it
  passed 10 of 10 at a mean of 21.7%.

That branch also differs from Part B's text in four places, which the design
document now follows: Cancel sends a `cancel` message and keeps the worker; a
second match is queued, not rejected; no silence watchdog exists; and the
worker and its engine host are edited copies, not the demo's files.

### Measurements design A needs first

Under Node, load the editor bundle's `module.wasm` with the bridge unit test's
host, apply the base state and one recorded match's 89 events, render and save.
Compare the audio with the two-binary render of the same match and the state
with what the track device saves for it. Dump the module's reported ids and
confirm all 89 against the map. Nothing of this has been run.

______________________________________________________________________

## Part B. Verbatim record from the design document at `ba3418df`

### B.0 Citation legend


> **Path shorthand**: `app/` = `opendaw/packages/app/studio/`, `studio/` =
> `opendaw/packages/studio/`, `lib/` = `opendaw/packages/lib/`, `crates/` =
> `opendaw/crates/`, `sm/` = `app/public/sound-match/`. Everything else is
> relative to the root of a private design repository, where this was measured; this file
> is a copy from its commit `289798d1`. In `tinaudio/webdaw-sound-match` openDAW
> is at the root, so drop the `opendaw/` prefix.

> **Three branches, three citation forms.** All implementation branches are
> local, in one worktree.
>
> | Prefix | Branch | Holds |
> | ------ | ------ | ----- |
> | none | `feat/surge-ui-sound-match` (this document's branch) | The first code: a two-step write into the existing device |
> | `impl:` | `impl/sound-match-design` at `a87b11f3` | The former design (§12.5) and the suite that measured it. **Suite log**: `impl:e2e/opendaw/out/suite-2026-12-08.log` (git-ignored). **Run log**: `impl:e2e/opendaw/results/run-2026-12-08.log` (commit `fe96bf38`), cited with line numbers |
> | `dpm:` | `impl/device-per-match` at `8c69e90e` | This design's apply step (commit `bc015a88`) and its suite. **DPM log**: `dpm:e2e/opendaw/results/run-2026-12-08-device-per-match.log` (commit `39c4b8c2`), cited by check name |
>
> **Report** means the implementer's written report on
> `impl/sound-match-design`, which is in no repository; the addendum lists
> every claim that rests on it. A quoted string after a test citation is the
> assertion as the log printed it.


### B.1 Goals with their recorded values (former §4)

##### Goals and success metrics

One row per goal. "Recorded" quotes the DPM log: one run on 2026-12-08, one
target sound. Patch comparisons cover the 557 parameter elements the patch XML
holds (M6), with a tolerance of 1e-4 on floats and none on integers
(`impl:e2e/opendaw/lib.mjs:195-205`).

| Goal | Target | Measured by | Recorded |
| ---- | ------ | ----------- | -------- |
| **Same numbers as the demo.** Given the same audio, settings and seed, the 89 predicted parameters and the note equal the demo's | At 200 steps, seed 17, WASM: max abs error 0, equal note, same checkpoint hash. WebGPU: within 1e-4 | `run.sh full` (`sound-match full`, `inference`) | WASM: "max abs error against the published record <= 0 [max 0, mean 0]"; "predicted note window equals the published record". WebGPU, 200 steps: max 0.0000031068921089172363 (§6.5) |
| **The matched device holds the model's patch, and nothing else.** Its plugin state, its parameter boxes and the sounding plugin describe the patch the worker rendered: the base preset with the 89 predictions laid over it. No automation, modulation or binding acts on it, because it did not exist before the match | The plugin's own saved patch equals the FXP in every element; each of the 89 predictions is on its box as float32; a second device from the same FXP has the same 775 box values | `matched-device.mjs`, `accumulation.mjs` | M11. "all 10 devices created from the same patch hold the same 775 box values, ranges and state bytes [0 differ from the first]" |
| — *sounds as the model rendered it* | No numeric target. Asserted: the played note is nearer the worker's render than the source device's is, in a third-octave band profile of the speaker tap (`impl:e2e/opendaw/lib.mjs:238-257`). Measured, not listened to | `sound-match.mjs` | New device 2.35 dB from the worker's render against 33.91 dB for the source (20 steps); 3.59 dB against 33.67 dB (200 steps). For scale, the same patch played twice on the same plugin differs by 1.00 to 2.61 dB in this measure |
| **Nothing is overwritten.** A match adds a device. The device it was started from, with its parameters, state, automation and bindings, is as it was | The source's 775 boxes, its `plugin-state` bytes, its unit's tracks, regions, mute, solo and volume are identical to before | `matched-device.mjs` | "source: plugin-state bytes are identical before and after [52585 bytes]"; "source: all 775 parameter boxes are identical before and after (value, range, default, flags, name) [0 differ]"; "source: its plugin's own saved patch is still the base preset [0 of 557 elements differ]" |
| **One undo step.** One undo removes the device the match added | It removes the new audio unit, its track, its device and all of its parameter boxes and leaves every other box as it was; redo brings back a device that again holds the matched patch | `undo.mjs` | "ONE undo removes the device, its audio unit, its track and all 775 parameter boxes: every box count is back"; "redo: all 775 boxes hold the matched values again"; "after redo the plugin's own saved patch equals the worker's FXP chunk [0 of 557 elements differ]" |
| **Survives save and reopen.** The project file alone reproduces the matched patch | After match, save, page reload and open: the new device's boxes, state field, plugin patch and sound are the matched ones, and the source's are what they were | `persistence.mjs` | 13 of 13, among them "reopened: the new plugin's own saved patch equals the worker's FXP chunk [0 of 557 elements differ]"; "reopened: no parameter box value was written after the project opened [0 writes]" |
| **Audio never blocks.** Inference runs off the audio thread | 0 new underrun events on the audio context while a match runs with a note sounding, and while the new device is instantiated | **No check exists** (§10 Q11) | Not measured. M12 gives the render-block cost of added instances, not underruns |
| **Small footprint in vendored code.** The design modifies one upstream file, `WclapDeviceEditor.tsx`, for the UI. Everything else is added files; nothing in openDAW's engine, bridge or box layer changes (plan §2) | 1 modified upstream file | `git diff --diff-filter=M --numstat 2fa5bbb8 <branch> -- opendaw` | `WclapDeviceEditor.tsx` only: 77 added, 1 removed on this branch; 90 added, 1 removed on `impl/device-per-match`. `impl/sound-match-design` also carries one line in `wclap-bridge.ts`, for the former design |


### B.2 Plugin build matrix and environment matrix (former §5)

##### Plugin build matrix

Three Surge binaries from one Surge commit. The first is not built here and
must not change: the worker and everything it imports are the demo's files
(`sm/README.md:3-5`; D3).

| Property | Demo render engine (`sm/engine/`) | Editor build (`surge-xt-webclap/`) | Headless module (`surge-xt-wclap/`) |
| -------- | --------------------------------- | ---------------------------------- | ----------------------------------- |
| Surge source | `f7b97c68`, tag `release_xt_1.3.4` (`sm/engine/manifest.json:5-6`) | Same commit (`build.sh:21-22`) | Same commit (`build.sh:11`) |
| Built by | synth-setter's `surgewasm/build.mjs`, emsdk 6.0.9; not in this repository (`sm/engine/SOURCE.md:7`, `:12`) | `build.sh`: emsdk 3.1.51, open-webclap `b6635fbe`, JUCE `a8c7c714` (`build.sh:18-20`) | `build.sh`: emsdk 6.0.9 (`build.sh:12`) |
| Output | `surge-xt.clap.wasm`, 6,467,500 bytes, driven through `surge-host.wasm` | `surge-xt-1.3.4.wclap.tgz`, 263 MB, git-ignored (`.gitignore:11`) | `surge-xt.wclap.wasm`, 6,619,566 bytes, committed |
| SHA-256 | `7bd7c8ae…7c7c6d31`, pinned and checked before use (`sm/engine/manifest.json:20-21`, `runtime.mjs:217-221`) | `055804bc…736801cb` for the bundle built on 2026-12-08, recorded in its digest file | `d6102b33…dbbb76fd` |
| Editor | None | Surge's JUCE editor as a web page | None (`README.md:67`) |
| Factory content | Not read by this design | Surge's `resources/data` (`port/build-surge-xt-134.sh:27-41`) | None (`README.md:68`) |
| Parameter ids | The model manifest's ids; the render fails on an id it lacks or whose name differs (`runtime.mjs:153-161`) | Assigned by open-webclap's JUCE wrapper, fetched at build time; relation to the manifest's ids unread and not used (§7.2) | Surge synth-side ids (`README.md:69-70`) |
| CLAP id | Carries `org.surge-synth-team.surge-xt` but is loaded by file path, never by id (`runtime.mjs:229`, `:234`). Cannot change: the file is hash-pinned | `com.tinaudio.surge-xt-134` (`impl:surge-xt-webclap/port/dsp_main.cpp:116`) | The committed binary carries `org.surge-synth-team.surge-xt`; the source patch on the implementation branches names the new id, without a rebuild (report §1) |
| Role | Renderer inside the inference worker | The plugin on the track | None in the product; a standalone module with its own browser checks (`README.md:43`, `:75-78`) |

The two headless files are different builds that share a Surge commit and an
emsdk version and nothing else. Nothing in the app loads the `surge-xt-wclap/`
build: there is no fallback to it and no `sm/plugin/` (plan §2 step 4; "nothing
was fetched from the headless fallback", `plugin-identity`). The new CLAP id in
its source patch has no effect on the product.

##### Environment matrix

| Environment | Plugin source | Inference backend | Display | Trigger |
| ----------- | ------------- | ----------------- | ------- | ------- |
| Dev server | Vite serves `sm/plugin-ui/` (port 8080, COOP/COEP headers: `app/vite.config.ts:61-71`) | `auto`: WebGPU if an adapter exists, else WASM (`SurgeSoundMatch.ts:167-173`) | The user's | `npm run dev:studio` |
| Headless Chromium test | Same | WASM; WebGPU is hidden unless the check asks for it (`dpm:e2e/opendaw/lib.mjs:40-41`). The WebGPU checks need a hardware adapter and are listed as skipped without one (`dpm:e2e/opendaw/run.sh:7`) | None needed | Most checks of `e2e/opendaw/run.sh` |
| Headed Chromium test | Same | WASM | **Required**: `$DISPLAY`, or a virtual one from `xvfb-run` (`dpm:e2e/opendaw/run.sh:14-16`) | `e2e/opendaw/run.sh headed` |
| Deployed build | Not defined (§10 Q7) | — | — | — |

The suite's machine has no display, so every "headed" run rendered to Xvfb:
nobody saw or heard it. A headed run on a real screen has not been recorded.

`auto` is the default backend (`SurgeSoundMatch.ts:68`); what it does when
the WebGPU run fails is in §8.6.


### B.3 Verify: the recorded runs, parity, wall time and limits (former §6.5)

The stage is the asserting suite on `impl/device-per-match`. Every check
asserts its pass criteria and exits non-zero on a failed assertion or an
uncaught error (`dpm:e2e/opendaw/lib.mjs`); exit code 77 marks a skipped check.

| Property | Value |
| -------- | ----- |
| **Command** | `e2e/opendaw/run.sh`, `run.sh headed`, `run.sh full` (`dpm:e2e/opendaw/run.sh:4-6`) |
| **Input** | A cross-origin isolated dev server on :8080, checked first (`run.sh:12-13`); the editor bundle and its digest file; `e2e/opendaw/reference.wav`; `e2e/opendaw/reference-expected.json` (the demo's record: 200 steps, seed 17) |
| **Output** | Exit 0 only if every check that ran passed; 2 without a server. One `PASS` or `FAIL` line per assertion |
| **Compute** | Chromium 153 via Playwright. `sound-match.mjs` runs in a visible-mode Chromium, on `$DISPLAY` or under `xvfb-run`; the rest run headless. WASM unless the check names WebGPU |

The recorded run, 2026-12-08 (DPM log): every check that ran passed, exit 0.

| Check | Passed | What it asserts |
| ----- | ------ | --------------- |
| `sound-match.mjs fast` (headed) | 32 | The UI flow of §2 end to end: gate, progress, dialog text, parity within 0.01, the new device on its own track, which device a key plays (new, source, both), the sound against the worker's render, the plugin's own patch, Surge's editor window opens (904 by 569) |
| `sound-match.mjs fast` on WebGPU (headless) | 33 | The same on a hardware WebGPU adapter |
| `inference.mjs`, 20 steps | 29 | WebGPU and the worker's WASM threads against single-threaded WASM; hardware adapter, not a fallback |
| `plugin-identity.mjs` | 19 | Digest file equals the bundle's SHA-256; own CLAP id on the device and in `module.wasm`; the storage id of §3.8; the gate hides the button for upstream's id; one download, none on a later load; a missing bundle is an error with no fallback |
| `matched-device.mjs` | 37 | M11: the created device's position, fields and boxes; no parameter write; the untouched source; readiness order; rollback on cancel; the disabled Load entry |
| `undo.mjs` | 17 | One Ctrl+Z removes the device, its unit, its track and all 775 boxes; redo loads the plugin again with the matched patch; twice |
| `persistence.mjs` | 13 | Match, save, reload, reopen: both devices hold what was saved, in boxes, state, plugin patch and sound |
| `accumulation.mjs` | 10 | Ten matches: M12, and that devices created from one patch hold equal boxes and state |
| wclap unit tests | 106 | `npx vitest run test/wclap` in `studio/core-wasm` |
| `inference.mjs`, 200 steps, WebGPU | 11 | WebGPU against the published record |
| `sound-match.mjs full` (headed) | 33 | As `fast`, at 200 steps, with max abs error exactly 0 and the note window equal to the published record |
| `cancel.mjs` (run on its own, after the run above) | 8 | The Cancel button: nothing created, no undo step, no failure message, and the next match runs on a new worker |

The suite on `impl/sound-match-design` measured the former design: 10 check
runs, 128 assertions passed (25, 19, 13, 10, 8, 7, 9, 5, 6 and 26), 0 failed
(suite log; the report says 109, and which run that describes is not known).
For scale in its audio figures, the same patch played twice on the same plugin
differed by 1.28 to 2.01 dB. Its checks `apply-transaction.mjs`,
`base-values.mjs`, `state-reset.mjs`, `state-routes.mjs` and `type-switch.mjs`
do not exist on `impl/device-per-match`; they remain at `a87b11f3` as the
record behind M1 to M10 and §12.5.

**Inference parity and wall time.** One target sound,
`e2e/opendaw/reference.wav`, seed 17, compared with the demo's published
record, which is a 200-step run. All runs are on one host (AMD Ryzen
Threadripper 7980X, 128 CPUs, no display, so "headed" means Chromium on Xvfb),
except that the 2026-12-02 files name no host.

| Run | Backend | Steps | Max abs error vs the published record (89 parameters) | Wall time (the dialog's figure) |
| --- | ------- | ----- | ------------------------------------------------------ | ------------------------------- |
| 2026-12-02, this branch's scripts, headless | WASM, 1 thread | 200 | 0 | 278.1 s (276.0 s) |
| same | WASM, 1 thread | 20 | 0.0023829066194593906 | 30.1 s (28.5 s) |
| 2026-12-08, `impl:` suite, headed | WASM, 1 thread | 200 | 0 | 465.8 s (462.7 s) |
| same | WASM, 1 thread | 20 | 0.0023829066194593906 | 50.1 s (46.9 s) |
| 2026-12-08, `dpm:` suite, headed | WASM, 4 threads | 200 | 0 | 142.2 s (138.7 s) |
| same | WASM, 4 threads | 20 | 0.0023829066194593906 | 17.1 s (13.7 s) |
| 2026-12-08, `dpm:` suite, headless | WebGPU | 200 | 0.0000031068921089172363 | 17.02 s whole run, 15.83 s neural |
| same, two runs | WebGPU | 20 | 0.0023832288570702076; 0.0000033490359783172607 against single-threaded WASM at 20 steps | 2.03 s and 2.75 s whole run; 2.8 s in the dialog |

Sources: `docs/results/sound-match-full-2026-12-02.json:5-6`, `:11`;
`docs/results/sound-match-fast-2026-12-02.json:5-6`; suite log; DPM log
(`sound-match fast`, `sound-match full`, `inference`). Conditions that go with
the numbers:

- **WASM parity is exact; WebGPU parity is not.** The 200-step WASM run
  reproduces all 89 published values and the note with error 0, three times.
  WebGPU differs by about 3e-6 and passes the suite's bound of 1e-4.
- **WebGPU** ran on a hardware adapter (NVIDIA RTX PRO 6000 Blackwell, not a
  fallback or software renderer) in headless Chromium 153. A visible Chromium
  on Xvfb reaches the same adapter but samples about ten times slower, 17 s
  against 1.7 s (`dpm:e2e/opendaw/run.sh:26`).
- **Threads.** The worker ran one WASM thread until `90bb5476`
  (`worker.mjs:9`); on `impl/device-per-match` it runs `min(4, cores / 2)`
  (`dpm:sm/surge/worker.mjs:9-12`). The per-count timings are **not in any
  committed log**: they rest on the message of commit `90bb5476` alone, which
  says, for Chromium 153 at 200 steps: 1 thread 423 s, 2 threads 242 s, 4
  threads 135 s, all bit-identical to the published record; 8 threads 89 s
  but 5.9e-7 off; 16 to 64 threads slower again. The DPM log holds only the
  four-thread runs of the table (138.0 s neural at 200 steps, error 0), which
  agree with the message. That commit edits the copied worker (D3, Cost).
- **The single-thread spread is unexplained**: the second single-thread run
  took 1.7 times as long as the first at both step counts (§10 Q14).
- The 2026-12-02 files compare predicted parameters only; the later suites
  also compare the plugin's own saved patch and the played note (the checks
  above).

Limits of the suite:

- **One target sound, one machine, one run**, on Xvfb; "hears" is a level and
  a third-octave profile of the speaker tap, and nobody watched or listened.
- **Patch comparisons see 557 elements, not 775** (M6). The box comparisons of
  M11 cover all 775.
- **The UI steps click fixed pixel coordinates**
  (`impl:e2e/opendaw/lib.mjs:101-116`), so a layout change in openDAW breaks
  them; **the audio comparison plays one hard-coded key**, MIDI 67, the note
  the model predicts for the reference sound.
- **Not covered:** the options dialog end to end; any input other than one
  stereo WAV; a worker that fails to load, dies or goes silent; a digest
  mismatch; the `auto` fallback; dropouts during a match (Q11); migration of
  old devices (Q12); a plugin restarted after a trap (Q29); an automation lane
  on a matched device across undo and redo (Q23).


### B.4 Measurements M1 to M12 (former §6.6)

##### 6.6 What the suites measured about the editor build

One target sound, one machine. M1 to M10 are from the suite on
`impl/sound-match-design`; M11 and M12 from the suite on
`impl/device-per-match` (§6.5). Patch comparisons cover the parameter elements
the patch XML holds, not the 775 boxes (M6).

| #   | Observation | Evidence | Where it matters |
| --- | ----------- | -------- | ---------------- |
| M1  | **Values sent with a state load win.** With state = patch A and boxes = patch B in one transaction, the plugin ends on B in all 89 differing elements, 3 rounds of 3. Recorded, not asserted: the check asserts only that three outcomes were written | `impl:e2e/opendaw/state-routes.mjs:50-64`: "the plugin differs from A (state) in 89 elements and from B (boxes) in 0". The opposite of the comment at `SurgeSoundMatch.ts:184-185` | §8.4 (reopening); §12.5 |
| M2  | **No parameter is flagged stepped.** Bit 0 of the flags (`CLAP_PARAM_IS_STEPPED`) is clear on every box, so type switches look like continuous knobs to openDAW. 53 of the 775 labels match `/Type\|FX Disable/` | `impl:e2e/opendaw/base-values.mjs:55-56`: "0 of 775 boxes carry CLAP_PARAM_IS_STEPPED"; again in DPM log, `matched-device` | §9; §12.5 |
| M3  | **Switching a type by parameter event resets the parameters that depend on it.** With all 775 perturbed and the base values written back as events only, the plugin does not return to the preset | `impl:e2e/opendaw/base-values.mjs:83-90`: "4 of 557 elements differ", among them `a_osc3_param0 0.5 (preset 1)` | §7.2; §12.8 |
| M4  | **A parameter event for "FX Disable" corrupts it.** The same run leaves `fx_disable -2147483648 (preset 0)` in the saved patch. A state load repairs it | `impl:e2e/opendaw/base-values.mjs:89-90`; repair at `:69-81` | §9; §10 Q15 |
| M5  | **Reading the plugin's state changes the undo history.** A requested save is written with `editing.modify(write, false)`, an unmarked edit that is folded into the next marked step | `studio/core/src/wclap/WclapStates.ts:31`; `lib/box/src/editing.ts:258-291`; `impl:e2e/opendaw/undo.mjs:43` | §9; any test or feature that reads state between user actions |
| M6  | **The patch XML holds fewer parameter elements than there are boxes.** `sm/model/preset.fxp` has 558 elements under `<parameters>`; the suites compare 557 after leaving out their sentinel; with every FX type switched on the count is 765. There are 775 boxes | `impl:e2e/opendaw/lib.mjs:181-193`, `:289`, `:315`; suite log | §6.5, §7.3, §8.2 |
| M7  | **`instanceZoomFactor` differs per build**: 125 in `preset.fxp`, -1 in states the editor build saves. Bytes of states from different builds cannot be compared; elements can | `sm/model/preset.fxp`; `impl:e2e/opendaw/lib.mjs:320-324` | §8.2 |
| M8  | **A requested save after a host load reports nothing.** The bridge saved silently right after the load and drops a later save whose bytes equal it (`wclap-bridge.ts:484`, `:502`). To read what the plugin holds, a test first nudges a parameter the model does not predict | `impl:e2e/opendaw/lib.mjs:285-317` | Every "the plugin's own saved patch" below |
| M9  | **A fresh device comes up holding the state it was created with, in the plugin and in its boxes**, for the base preset | Run log `:141-142`: "the fresh plugin's saved state equals preset.fxp [0 of 557 elements differ]" | §6.2 |
| M10 | **A state load on a running device moves no box.** The plugin ends on the patch and the boxes stay where they were | Run log `:168`, `:171`: "a state-only write moved 0 of 775 parameter boxes" | §6.2; §12.6, §12.7 |
| M11 | **A device created with a matched patch as `plugin-state` holds that patch, in the plugin and in its boxes, with no parameter write.** 775 boxes from one report; the 89 predictions on their boxes to within 5.7e-8; 83 of 775 boxes differ from the source's; the plugin's own saved patch equals the worker's FXP; all 775 reported ranges are [0, 1] | DPM log, `matched-device`: "every created box holds the value, range, default and name the plugin reported [0 differ]"; "no parameter box value was written after its creation, on either device [0 writes]"; "0 of 557 elements differ" | D4; §6.4; §7.2 |
| M12 | **What an added instance costs.** Ready in 99 to 231 ms; 43 MB resident per instance; 0.050 ms per render block with a key held on all (1.9% of the 2.667 ms a 128-frame block has), 0.019 ms idle. With 11 instances sounding: mean 22.4%, p99 43.3%, worst 44.6% of the block | DPM log, `accumulation (ten matches)` | §6.4; §10 Q27; R8 |


### B.5 From prediction to parameters, with line citations (former §7)

#### 7. From Prediction to Parameters

A match is 89 predicted numbers that have to end up on the right parameters of
a Surge instance, beside a value for every other parameter of the patch. The
studio maps none of them. The worker renders the predictions into a patch file,
a new plugin instance loads that file, and the plugin itself reports all of its
values, from which the host creates the parameter boxes (§5, diagram). The 89
numbers and the note go to the result dialog and the parity checks and are
written nowhere.

##### 7.1 What the model emits

| Item | Value | Code |
| ---- | ----- | ---- |
| Encoded vector | 92 floats in [-1, 1] | `sm/model/manifest.json` `encodedWidth` |
| Manifest entries | 91: 89 synth parameters (continuous, width 1), `pitch` (integer, 48–72), `note_start_and_end` (2 floats, 0–4 s) | `sm/model/manifest.json` `parameters` |
| Decoding | `(x + 1) / 2` clamped to [0, 1], then scaled to the entry's `min`..`max` | `sm/surge/decode.mjs:6-8`, `:25-26` |
| Synth parameter | `{id, name, value}`: `id` = the render engine's parameter id, `name` = Surge's parameter name, `value` in the entry's `min`..`max`, which for all 89 entries lies inside [0, 1] | `decode.mjs:39-44`, `runtime.mjs:73-75` |

The 89 values are predictions **over the base preset**: every other parameter
is assumed to hold the value in `sm/model/preset.fxp`. The same record carries
the predicted patch as an FXP, saved from the demo's render engine after the
base preset was loaded, the 89 predictions were set and the audio was rendered
(`sm/engine/runtime.mjs:237`, `:243`, `:248-249`; `worker.mjs:254`), so the
patch and the 89 numbers describe the same sound.

A manifest entry reads `{ "name": "a_amp_eg_attack", "offset": 0, "width": 1,
"target": "synth", "id": 320, "nativeName": "A Amp EG Attack", "kind":
"continuous", "min": 0.0, "max": 0.77 }` (`sm/model/manifest.json:2-16`). The
manifest also pins the SHA-256 of each model file and of `preset.fxp`, and the
worker refuses one whose `schemaVersion`, `paramSpecName`, `encodedWidth`,
`channels`, `frames`, `sampleRate` or `sketch` shape differ from what it
expects (`worker.mjs:59-71`, `:80-88`). Decoding gives `record.patch`: 89
entries such as `{ id: 320, name: "A Amp EG Attack", value: 0.566… }` and
`note: { pitch: 67, note_start_and_end: [0.2268…, 2.3390…] }` for the
reference sound (`e2e/opendaw/reference-expected.json:9`, `:101-108`). The
studio uses neither key of a prediction and writes no value.

##### 7.2 How the host populates the boxes

The match sets three fields (§6.4). Everything else is openDAW's own behaviour
for a new WCLAP device, and it is the whole reason no parameter write is
needed:

1. **The engine forwards `plugin-state` whether or not a plugin is loaded.**
   It observes the field from the device's creation and passes the bytes to
   the bridge (`crates/wclap-common/src/lib.rs:34-37`, `:48-52`).
2. **The bridge keeps the bytes as `pendingState`**, loading them at once only
   if a plugin is already up (`wclap-bridge.ts:460-467`). On a new device none
   is.
3. **`#load` starts an asynchronous instantiation** (`:394-405`, `:413-420`).
   Its `#destroy` call returns early when nothing is loaded, before the line
   that would overwrite `pendingState` (`:1331` against `:1333`). So **the
   order of `url`, `clap-id` and `plugin-state` inside the transaction does
   not matter for a fresh device.**
4. **`#instantiate` loads the state before the plugin is activated**: after
   `plugin.init` (`:643`) it calls `#loadState` (`:663`), which consumes
   `pendingState` and calls the plugin's `state.load` (`:470-479`); `activate`
   follows (`:670`).
5. **The parameters are published only after that** (`:425`), each read with
   `get_value` from the plugin (`:569-571`), with no `process` call in between.
6. **`reconcile` creates each missing box with the reported value**,
   `paramBox.value.setValue(info.value)`
   (`studio/core/src/wclap/WclapParameters.ts:54-66`). This is the only place
   where openDAW takes a parameter value from the plugin without a gesture, and
   it applies to new boxes only (§3.6), which is why the design creates a
   device.

Nothing is sent back. The engine forwards the new boxes' values to the bridge,
and the bridge drops a value equal to the one it last read for that id,
compared as float32 (`wclap-bridge.ts:571`, `:1275`). So the plugin receives no
parameter event for its own report. That matters: an event for a type switch
makes Surge reset the parameters that depend on it, and an event for "FX
Disable" corrupts it (M3, M4).

What this removes from the studio's side. **No mapping**: the box's `clap-id`,
label and range are the plugin's own, from the same report as the value; how
the editor build's ids relate to the manifest's stays unread and does not
matter. **No unit assumption**: the box holds what `get_value` returned beside
the `min` and `max` the plugin declared (`:565-570`); for the record they are 0
and 1 for all 775 (M11), set by open-webclap's JUCE wrapper
(`juce_webclap_clap.cpp:811-812`, `:444`, in the untracked build input pinned
by `surge-xt-webclap/build.sh:19`). **No base value table**: the parameters the
model does not predict hold what the patch says, because the plugin loaded the
patch and reported them too.

The path is measured end to end for a matched patch (M11).

##### 7.3 The parameters the patch omits

The patch XML holds 557 to 558 parameter elements against 775 boxes; the
parameters of inactive FX slots are absent from it (M6). The boxes of those
roughly 218 parameters are created like the rest: `#readParams` iterates the
plugin's own parameter count, whatever the state held (`wclap-bridge.ts:554`).
Each holds the value the plugin holds after the load, which for a parameter the
patch does not mention is the value a fresh instance has for it. Boxes and
plugin agree by construction, since the one is a reading of the other, and
reopening keeps it so: the boxes equal what the fresh instance reports, so no
event goes out. Ten devices created from one patch hold the same 775 values
(`accumulation`), so the fresh instance's values are the same each time.

##### 7.4 The note

`pitch` is an integer MIDI note, 48 to 72, at offset 89 of the encoded vector.
`note_start_and_end` is two times in seconds, 0 to 4, at offsets 90 and 91,
**in no guaranteed order**; each consumer sorts the pair. The worker renders
the note at **velocity 100**, a constant; velocity is not predicted and is not
in the record (`worker.mjs:209-211`, `:218`). `run` returns `pitch`,
`noteStart` and `noteEnd` (§6.4). They are shown in the result dialog and
nowhere else: nothing is written to the timeline, no box holds them, and they
are not in the project file.

##### 7.5 Failure behaviour

| Condition | What happens |
| --------- | ------------ |
| `record.fxp` is not a valid patch file | The match fails in `run`, before `apply`: `validateFxp` rejects it and nothing is created |
| The new plugin reports that it rejected the state | `apply` rolls its checkpoint back and the match fails. **Surge does not report this for arbitrary bytes**: with 4096 bytes of garbage as state the plugin came up `ready` and the device stayed (`matched-device`, "OBSERVED: Surge does not reject a state that is no patch"). `validateFxp` is therefore the guard that matters |
| The new plugin fails to load, or is not `ready` in 30 s | Rollback, "Sound Match failed: …" |
| The plugin's report does not hold the predictions | Not detected at run time. The studio does not compare the report with `record.patch.parameters`; the suite does (M11). A run-time comparison would need the name lookup this design removed |
| A parameter the patch omits | Its box holds the fresh instance's value (§7.3) |

The conditions the former design had to detect cannot arise: a predicted name
on no box or on two, a base table that does not cover the boxes, a box whose
range is not 0..1. They are in §12.5 with the design they belong to.


### B.6 Contracts as measured: state blob and bundle identity (former §8.2, §8.3)

##### 8.2 Plugin state blob

| Item | Value | Code |
| ---- | ----- | ---- |
| FXP file | `CcnK` … `FPCh` … `cjs3`; big-endian chunk length at byte 56; chunk starts at byte 60 | `sm/engine/runtime.mjs:21-27` |
| Chunk | Starts with `sub3`; XML patch at byte 92 with `<patch revision="N">`, N ≤ 24 for 1.3.4 | `runtime.mjs:26-38`, `:5` |
| State blob | The chunk: the FXP minus its first 60 bytes. This is what the plugin is handed as state | `SurgeSoundMatch.ts:56-57`, `:95-96` |
| Base preset | `sm/model/preset.fxp`, 52662 bytes → 52602-byte blob; SHA-256 pinned in the model manifest | `worker.mjs:78-88` |
| Matched patch | `record.fxp` from the worker. Format verified by test, since its writer is not in this repository: for the reference sound 52,665 bytes, `CcnK` / `FPCh` / `cjs3`, chunk length 52,605 at byte 56, chunk starting `sub3`, XML at byte 92, revision 24 | `worker.mjs:254`; `impl:e2e/opendaw/apply-transaction.mjs:31-35` |
| Parameter elements | One per *active* parameter, not one per box: 558 in the base preset, 765 with every FX slot on, against 775 boxes (M6) | §7.3 |
| Not comparable across builds | `<instanceZoomFactor>` (M7): compare elements, not bytes | — |

##### 8.3 Bundle identity in OPFS

| Item | Value | Code |
| ---- | ----- | ---- |
| Storage id | A UUID made from the first 16 bytes of the archive's SHA-256 (§3.8), not the SHA-256 | `WclapStorage.ts:16`; `lib/std/src/uuid.ts:17-21`, `:96-101` |
| Is it stored? | `WclapStorage.exists(id)` takes that id; the service converts the digest's hash first, repeating the two private lines | `WclapStorage.ts:65`; `impl:app/src/service/SurgeSoundMatch.ts:100-106` |
| Path | `wclap/<id>/bundle.tar.gz` plus `meta.json` | `WclapStorage.ts:14`, `:30-33` |
| Device `url` | `opfs:<id>` | `WclapStorage.ts:13` |
| Plugin in bundle | The descriptor whose id equals the device's `clap-id` | `wclap-bridge.ts:637` |
| Written by | `SurgeSoundMatch.storePlugin` | `impl:app/src/service/SurgeSoundMatch.ts:108-119` |

**The digest file.** The build writes `surge-xt-1.3.4.wclap.json` beside the
archive (`impl:surge-xt-webclap/build.sh:95-97`), and `storePlugin` reads it.
The format checks on `file` and `sha256` are **Proposed**; plan §1.1 (row 23)
says what is accepted without them.

| Field | Written by the build | Role | Contract |
| ----- | -------------------- | ---- | -------- |
| `file` | The literal `surge-xt-1.3.4.wclap.tgz` | Load-bearing: the archive is fetched from `plugin-ui/<file>` | A file name with no path separator |
| `sha256` | `sha256sum` of the archive | Load-bearing: the storage id is made from its first 32 characters, and the download's hash is compared with it as lowercase hex | Exactly 64 characters of `[0-9a-f]`; anything else is an error before any fetch |
| `clapId` | Read from `port/dsp_main.cpp` | Load-bearing: must equal `ClapId`, else "rebuild it" | Equal to `ClapId` |
| `bytes` | `stat` of the archive | Informative; never read | If kept, compared with the download's length |
| `version` | The literal `"1.3.4"`, not read from the binary | Informative; gates nothing | None |

A field that is absent or not a string stops the load with "… has no <key>".
The file counts as missing on a 404 **or** a `text/html` response, which is how
the dev server answers for a file that does not exist
(`impl:SurgeSoundMatch.ts:83-93`).

**What is trusted.** The digest file is trusted as served. A **downloaded**
archive is checked against it in full. A **stored** archive is not: if a file
exists at the storage id's path, `storePlugin` returns at once, without hashing
it (`impl:SurgeSoundMatch.ts:113`), so a stored copy is identified by its path
alone, which carries 122 bits of the hash (§10 Q19). The Sound Match button is
gated on `clap-id` (§6.3); the content hash only avoids re-downloading.


### B.7 Match lifecycle as then designed, with its check quotes (former §8.6)

##### 8.6 Match lifecycle

A match is one call to `run` followed, if it resolves, by one call to `apply`,
which creates the device and waits for its plugin (§6.4). The mechanism is the
inference-side design's, `onnx-inference.md` §7.2 D12, adopted as it stands;
D12 is the reference where the two differ in detail. What the other branches
do without it is in plan §1.1 (row 19).

| Element | Contract | Status |
| ------- | -------- | ------ |
| Success | A `complete` reply resolves the exchange; `apply` runs; a result dialog | Built |
| Failure | An `error` reply, or a throw on the main thread, rejects `run`; a notification; nothing written | Built |
| Cancel | `run` and `apply` take one `AbortSignal`. The progress dialog's Cancel button and Escape abort it; the dialog closes on the click; no failure message follows | Built (`dpm:WclapDeviceEditor.tsx:282-291`); `cancel`, 8 of 8 |
| Teardown | One function, `discard(reason)`, used by cancel and by every worker failure: `worker.terminate()`, clear `session.worker` and `session.manifest`, reject every pending exchange. The next match builds a new worker | Built (`dpm:SurgeSoundMatch.ts:85-92`); "on a new worker: the cancelled one was terminated" |
| Worker failure | `error` and `messageerror` listeners, added where the worker is created, call `discard`. The user reads "Sound Match failed: the inference worker stopped (…). Run it again." | Built (`dpm:SurgeSoundMatch.ts:174-179`); no check kills the worker |
| Timeout | A **silence watchdog**, not a limit on duration: 120 s without any message from the worker during a run calls `discard`. A duration limit would be wrong, because a healthy match has taken 466 s and the step count goes to 20000; the worker posts progress at least once per step, so silence is the detectable signal | **Proposed** (D12 step 6) |
| No retry | After an abort or a `discard`, the `auto` backend does not start its WASM run | Built (`dpm:SurgeSoundMatch.ts:227`) |
| The copied worker | Unchanged by all of the above, which works by terminating it from outside. D12's flag between sampling steps, which would keep the loaded model across a cancel, may only arrive by a re-copy (D3) | — |

What holds in every ending:

- **A match that does not complete leaves nothing.** `apply` is called only
  after `run` resolves, and an `apply` that fails, times out or is aborted
  rolls its checkpoint back: "the cancelled match created nothing: every box
  count is unchanged, apply never ran"; "and left no undo or redo step"
  (`cancel`).
- **The session is reusable**: `session.busy` is false and either the worker is
  alive and idle or the session holds none. A cancelled match costs the next
  one its model load, 203 MB requested again unless the browser's HTTP cache
  holds the files.
- **The dialog is modal** (`showModal`, `dialogs.tsx:262`). The match checks
  its source device again before it creates anything, so the modal is not what
  protects a write; it does keep the history quiet between `apply`'s
  checkpoint and its commit. Its cost: the user cannot work in the studio
  during a match. Audio is not blocked; whether the transport and a held note
  go on under the dialog was not observed (§10 Q11, Q20).

**Backend fallback.** Under `auto`, with an adapter present, the run is sent
with `neuralBackend: "webgpu"`; when that exchange rejects, the studio reports
"WebGPU failed (…), running on WASM" and sends the whole run again
(`dpm:app/src/service/SurgeSoundMatch.ts:224-231`). The worker's `error` reply
is a string with no class, so the catch cannot tell a GPU failure from any
other, and a WebGPU run that fails late costs its whole duration first. Nothing
is retried after an abort or a `discard`. Validating inputs before dispatch, so
that a contract error is never run twice, is **Proposed** (§8.7). No run has
exercised the fallback. Whether `auto` stays the default is argued in
`onnx-inference.md` D9; this document does not decide it separately.


### B.8 Failure modes F1 to F27 (former §9)

#### 9. Failure Modes

What can go wrong at run time, what the user sees, and what the design does.
Every match failure reaches the user as the notification "Sound Match failed:
…" and every load failure as "Failed: …" on the device plus a notification;
the table names only what differs. Unless a row cites a check, it is read from
the code and not reproduced. Failure modes of the rejected apply options stay
with those options (§12.5 to §12.8).

| #   | Failure | Consequence and handling |
| --- | ------- | ------------------------ |
| F1  | The editor bundle is not built, or its digest file is missing | The load fails: "the Surge XT 1.3.4 bundle is not built (surge-xt-webclap/build.sh)". No fallback to another build (`plugin-identity`). Build it (§6.1) |
| F2  | The digest file is malformed, names another CLAP id, or disagrees with the archive | "… has no <key>", "rebuild it", or "<file> does not match its digest"; nothing is stored. A `sha256` of the wrong shape is caught before any fetch only once §8.3's check exists (**Proposed**). A build interrupted between archive and digest leaves the two disagreeing: a browser that stored the earlier bundle keeps loading it silently, a fresh one fails. Not handled |
| F3  | A stored bundle is incomplete (suspected) | Every later load would find it, skip the download and fail on that browser profile, since a stored copy is never re-hashed (§8.3). No handling (§10 Q19) |
| F4  | Storing the bundle fails, or a fetch of the archive or of `preset.fxp` fails | The rejection reaches the load's error path; nothing is written to the device |
| F5  | Load Plugin is clicked on a device that already holds a patch | Cannot be done: the entry is disabled on a device with parameter boxes (§6.2; `matched-device`) |
| F6  | A model file cannot be downloaded, or does not match its digest | "Unable to download <file>: HTTP <status>", "Download stalled for 60 seconds: <file>" or "model digest mismatch: <file>" (`worker.mjs:17-46`, `:86-87`). Nothing is created; the failed load is dropped, so the next match tries again. **The likeliest trigger of a mismatch is a checkout without `git lfs pull`**; the message names the file and not the cause |
| F7  | The target file cannot be read, cannot be decoded, or is empty | In the options dialog a failed read is shown in its error line. In the two quick entries it is an unhandled rejection with no message (reporting it is **Proposed**; plan §1 row 25). A decode failure rejects inside `run`, after the model has loaded, with the browser's own text |
| F8  | A drawn note ends before it starts | The worker rejects it with "invalid authored sketch range", after the model load and, under `auto`, a second run. Checking it in the dialog is **Proposed** (§8.7) |
| F9  | The inference worker fails to load, dies or goes silent | The `error` and `messageerror` listeners end the run with "the inference worker stopped (…). Run it again." and the next match builds a new worker. A worker that stays alive and silent is not detected until the watchdog exists (**Proposed**, §8.6); Cancel is the way out |
| F10 | The WebGPU run fails under `auto` | "WebGPU failed (…), running on WASM"; the whole run is sent again and the dialog names `wasm` (§5). Not exercised by any check |
| F11 | A second match is started while one runs | `run` rejects with "A sound match is already running"; the first is unaffected. The protocol has no request ids, so one run at a time keeps replies unambiguous. |
| F12 | A match blocks the studio while it runs | Not a malfunction: the progress dialog is modal and has Cancel. Accepted as a cost (§10 Q20) |
| F13 | The source device changes or disappears during a match | The match is refused before it runs, or again before the device is created, with the failed precondition named; nothing is created (§6.4) |
| F14 | The worker's FXP is not a valid patch file | The match fails in `run`, before `apply`; nothing is created (§7.5) |
| F15 | The new plugin does not become ready, or reports a rejected state | `apply` rolls its checkpoint back; the new track disappears; the source is untouched (§6.4). Left alone, a rejected state would give a device that looks matched and holds defaults, since the bridge still publishes parameters and sends `ready` (`wclap-bridge.ts:425-427`, `:481`). Surge itself accepts bytes that are no patch (§7.5) |
| F16 | The created device's boxes do not hold the predictions | Not detected at run time; the device holds what the plugin reported, which is also what it plays. The suite asserts it (M11) |
| F17 | Crash or project save while the new device loads | The saved project holds the new device with its `plugin-state` and no parameter boxes. On open the plugin loads the state and reports, and the boxes are created then. There is no state in which the device holds part of a patch |
| F18 | Both devices are armed, or regions are copied to the new track | Not a malfunction: a note reaches two Surge instances and both sound (`sound-match`, "with both armed, both instances are audible at once"). After a match exactly one unit is armed and the new track is empty, so this takes a deliberate step |
| F19 | Matched devices accumulate | Each match adds an instance (M12) and 775 boxes and about 52.6 KB of state to the project. Nothing bounds it (R8) |
| F20 | Project saved after a knob move on a matched device | State and boxes part: the saved bytes describe the patch as it was (§8.4). On reopen the box values follow the state and win (M1), so the project reopens on what its boxes hold. Anything that reads `plugin-state` alone gets the older patch |
| F21 | A host parameter write reaches "FX Disable" | The plugin's patch then holds `fx_disable -2147483648` (M4) until the next state load. A match sends no parameter event, so it does not cause this; a user's knob move or automation can, on any device (§10 Q15) |
| F22 | The plugin's state is read between user actions | A requested save comes back as an unmarked edit that joins the next undo step (M5). Nothing in the product requests a save around a match; the suite reads the plugin's patch last and once |
| F23 | A plugin is restarted after a trap | The bridge keeps the last known state for the next instance (`wclap-bridge.ts:1345-1357`), but values queued and never sent survive the teardown and are written into it (`:164`, `:1327-1342`, `:1265`). A defect in vendored openDAW on the reload and retry paths; a match does not meet it, since a new device has an empty queue (§10 Q29) |
| F24 | Another bundle with upstream Surge XT's id is on the device | The button is hidden, and switching between the two builds changes the `clap-id`, so `plugin-state` is cleared and not handed over (§3.7). The case is real: openDAW's catalogue serves such a bundle (§10 Q6). "Sound Match is hidden when the device names upstream Surge XT's id" (`plugin-identity`) |
| F25 | A device saved before the id change | Its `clap-id` fails the gate, so the button is silently gone; the device keeps playing from the old bundle. `Load Plugin` is not a way back, since the device has boxes. No handling (§10 Q12) |
| F26 | A project file is opened where the bundle is not stored | The plugin cannot load. openDAW's project-bundle export carries the archive (§8.4); a bare project file is not covered |
| F27 | No display for the headed check | The runner wraps it in `xvfb-run` when `$DISPLAY` is unset. A pass under Xvfb does not show that a person saw or heard anything |


### B.9 Open, resolved and retired questions; risks (former §10)

#### 10. Open Questions & Risks

##### Open questions

Each is closed by a test or a decision. Unless a row says otherwise, the
unknown is a behaviour read from the code that no test has exercised.

| #   | Unknown | Impact if unfavourable | Test that closes it | Status |
| --- | ------- | ---------------------- | ------------------- | ------ |
| Q6  | Which Surge version does openDAW's cloud catalogue serve under upstream's CLAP id? | Decides whether 12.2 is viable | The index has no version field; remaining: load the served bundle and read its descriptor | **Answered in part.** Index fetched 2026-12-08 (`"updatedAt": "2026-12-05T06:00:54.846Z"`): entry "Surge XT", `clapId` `org.surge-synth-team.surge-xt`, 45,780,095 bytes, built from open-webclap `06d42b73…`, `ports/surge-xt`, whose `dsp_main.cpp:119` declares `"1.4.0"` and whose `NOTICES.md.in:10` cites Surge commit `4f425b0`. The id collision is confirmed: D6 is a correctness fix, and 12.2 would put a 1.4.0 synth under a 1.3.4 model |
| Q7  | Can the 263 MB bundle be made deployable, and where is it hosted? | No deployed build; if it cannot be hosted, D2 is reversed in favour of 12.3 | Build once without `ui/factory/` and check that the editor opens and the base preset sounds the same (not attempted) | **Answered in part: size only.** 263,064,830 bytes, unpacking to 411.9 MB, of which `ui/factory/` is 384.7 MB (93%): `patches_3rdparty` 193.2 MB, `wavetables_3rdparty` 150.0 MB. `module.wasm` is 6,816,722 bytes. Hosting is undecided |
| Q11 | Does a running match, or the instantiation of the new device, cause audio dropouts? | "Audio never blocks" has no evidence either way | "With a note held" cannot be done through the UI, since the modal dialog swallows keys. Either hold the key as the suite's `playNote` does and call `run` directly, or loop a note region and start the match from the menu, which also shows whether the transport runs under the modal. Read `AudioContext.playbackStats.underrunEvents` (`app/src/global.d.ts:20-24`; the counter `studio/core/src/BufferUnderrunDetector.ts:27-36` polls) before and after, on WASM and WebGPU, and across a device creation | Open. M12 measures render-block time, not underruns |
| Q12 | Where is a device saved under the old CLAP id migrated? Nothing does it on any branch | Such a project keeps loading the old bundle and silently loses the button (F25), with no way back on that device | Choose: (a) a rewrite at project open, which must also store the new bundle and replace `url`; (b) a gate that accepts the old id for devices whose `url` is a known Sound Match bundle; (c) no migration, stated to the user. Then save a project on this branch and open it on an implementation branch | Open |
| Q14 | Why did the same single-thread match take 1.7 times as long on 2026-12-08 as on 2026-12-02 (466 s against 278 s; 50 s against 30 s)? | The single-thread cost of a match is not known to better than that factor | On one machine, run the 200-step check headless and headed, three times each, recording host and Chromium version. The two runs differ at least in headless against headed under Xvfb | Open. A third single-thread figure exists, 423 s (§6.5). The product path no longer runs one thread on `impl/device-per-match` |
| Q15 | Why does a host parameter write leave `fx_disable -2147483648` in the plugin's patch (M4), and does a single write do it? | Any host write to that parameter corrupts the patch until the next state load. A match is not exposed; a user's own write is | Send one event for the "FX Disable" box, at its current value and at another, and read the plugin's saved patch after each | Open |
| Q19 | Can an interrupted write leave a partial bundle in OPFS that passes `WclapStorage.exists`? A suspicion; the atomicity of the OPFS worker's write was not read | A browser profile on which the plugin can never load, with no message pointing at the stored file | Read the write path in `lib/fusion/src/opfs/OpfsWorker.ts`; abort a store mid-write and load again. Decide whether to re-hash a stored copy or check its length against the digest's `bytes` | Open |
| Q20 | Should the match's progress dialog stay modal? | Under a non-modal display the user can edit the project between `apply`'s checkpoint and its commit, and the checkpoint would fold those edits into the match's undo step | A product decision, then a test of the preconditions with the source device edited, reloaded and deleted during a match | Open |
| Q21 | Are the options dialog's wide ranges intended: a drawn pitch of 0 to 127 where the model's is 48 to 72, and all control signals off? | Outside what the model was trained on, the match returns a patch with no warning | Run a drawn note at pitch 20 and at 110, and a match with no control signal; then narrow the inputs or state the behaviour in §8.7 | Open |
| Q29 | Are queued parameter values written into a plugin instance they were not meant for (F23)? | A reloaded or retried plugin starts from its restored state and is then moved by stale values. A match is not exposed | A bridge unit test: queue values while the plugin is torn down, start it again, assert what the first `process` writes. Then decide whether to report it upstream | Open |
| Q30 | Does an openDAW device preset (`.odp`) carry a matched WCLAP device: saved from the matched device and applied to the source device, does the device that replaces it come up holding the match in the plugin and in its boxes, with the old device's automation gone and not re-bound? D4's second reason reads it so. Nothing in the format is WCLAP-specific, and **no preset test covers a WCLAP device** (`studio/adapters/src/preset/*.test.ts`). Also unread: whether the Preset menu resolves a WCLAP instrument as a save target (`app/src/ui/devices/menu-items.ts:317`, `:321`), and whether the existing boxes' values, replayed over the state, agree with it as they do on a project reopen (`persistence`) | D4's second reason has no tool behind it, and the in-place design (§12.5) has a use this one does not cover | On a matched device choose "Save … as Preset"; apply the preset to the source device; compare its boxes and the plugin's saved patch with the match (as `matched-device` does) and list the unit's automation tracks. Repeat through an exported `.opb` after a page reload | Open, **narrowed**: the mechanism is now openDAW's presets, read from the code. The earlier form, Surge's own save and load, is dropped unanswered: the bridge gives a plugin no filesystem (`studio/core-wasm/src/wclap/wasi-shim.ts:1`, `:70`) |

##### Resolved questions

Kept with their handles and their evidence. Q2 to Q4 were asked of the former
apply and their answers describe it (§12.5); their counterparts for this
design are Q22, Q28 and Q23.

| #   | Question | Answer and evidence | Not run |
| --- | -------- | ------------------- | ------- |
| Q1  | Is `record.fxp` an FXP in the base preset's format, and does the editor build accept a patch saved by the demo's render engine? | **Yes.** Header as in §8.2. "state only: the plugin's own saved patch equals the worker FXP [0 of 557 elements differ]" (`impl:e2e/opendaw/state-routes.mjs:22-40`). Sound, state alone: 2.80 dB from the worker's render against 35.59 dB for the base preset (suite log); 2.74 dB against 32.35 dB (run log `:170`); 2.22 dB against 35.21 dB in the run the report quotes | Nobody listened; no run-to-run noise floor was established |
| Q2  | (Former apply) With state and boxes written in one transaction, does the plugin always end on the predicted patch? | **Yes, 20 of 20**: "plugin holds the applied patch after each of 20 alternating applies [20 of 20 equal, worst 0 differing]" (`impl:e2e/opendaw/apply-transaction.mjs:51-91`), two predictions, seeds 17 and 18; every round differed from the other patch in 89 elements. Across type switches only with the bridge line (§12.5). The plugin must be read through a sentinel nudge (M8); a first probe "passed" by comparing the field with the bytes it had just written | — |
| Q3  | (Former apply) Are the 775 values of the base value table the values `preset.fxp` holds? | **Yes**, checked by perturbing first, since comparing the table with the boxes it was read from is a tautology: "721 non-type parameters: the table values alone bring the plugin back to preset.fxp [0 of 557 elements differ, rest equal true]" ; "all 775 parameters: apply (base state + table values, one transaction) brings the plugin back to preset.fxp [0 of 557 elements differ, rest equal true]" (`impl:e2e/opendaw/base-values.mjs:59-81`) | 54 boxes, the type-like labels and the sentinel, are checked only together with a state load (M3) |
| Q4  | (Former apply) Does one undo restore the previous sound? | **Yes.** "one undo: all 775 boxes are back at their pre-match values"; "after undo the plugin's own saved patch equals the pre-match patch [0 of 557 differ from pre-match (83 differ from the match)]"; "one undo: plugin-state is back at its pre-match bytes [52585 vs 52585 bytes]". Sound after undo: 2.01 dB from the pre-match sound and 32.64 dB from the matched one (suite log); 2.90 dB and 33.63 dB in the run the report quotes (`impl:e2e/opendaw/undo.mjs:14-52`) | — |
| Q5  | Does a saved project reopen with the matched patch? | **Yes.** Former apply: 8 of 8, with the reopened device 1.95 dB from the matched sound and 32.28 dB from the base preset (`impl:e2e/opendaw/persistence.mjs:14-47`). Created device: 13 of 13 (`persistence`). This branch's code reopens correctly too, although it saves the base preset as state: the boxes win at load; its one failing assertion is "at save time the plugin-state field holds the predicted patch [83 of 557 elements differ]" (report §3 Q5) | — |
| Q8  | Is WebGPU inference numerically equivalent? | **Not bit-identical; within 3.1e-6.** 200 steps: "max abs error against single-threaded WASM at 200 steps <= 0.0001 [max 0.0000031068921089172363]", the same against the published record. 20 steps: 0.0000033490359783172607 against WASM. Pitch 67 in every run. Hardware adapter, verified not a fallback, headless Chromium 153. 200 steps took 15.83 s of sampling, 17.02 s whole run, against 462.7 s logged on one WASM thread and 423 s in the commit message of §6.5 (`inference`; §6.5) | One adapter, one sound. The `auto` fallback itself. Whether `auto` stays the default is `onnx-inference.md` D9 |
| Q10 | Does the editor build apply a state load before `state.load` returns? | **Yes, on the path the design uses.** A created device's boxes, read with no `process` call after the load, hold the matched patch, which differs from the source's in 83 boxes (M11). The Surge patch forces the load inside `setStateInformation` (`surge-xt-webclap/patches/surge-1.3.4-webclap.patch:290-294`) | The direct probe in the browser test host: `state.load`, then `get_value` |
| Q22 | Does a device created with a matched patch as `plugin-state` come up holding that patch, in the plugin and in its boxes? | **Yes** (M11). This was the test that gated D4 | A second target sound |
| Q23 | What does undo do to a match? | **One undo removes everything the match added; redo restores it.** "ONE undo removes the device, its audio unit, its track and all 775 parameter boxes: every box count is back"; "redo: it is the same device (uuid), on the same position, with the same label"; "redo: the plugin loaded again and reported again; the boxes were created from that report"; a second undo and redo behave the same (`undo`) | An automation lane on a parameter of the new device across undo and redo (`lib/box/src/graph.ts:520-523` cascades the delete) |
| Q24 | How long does `apply` wait, and what does a failure leave? | **About 0.1 s; a rollback leaves nothing.** "instantiation took less than the 30 s limit [103 ms]"; 99 to 231 ms for instances 2 to 11; "a match cancelled while its device loads leaves no device and no redo step" (`matched-device`, `accumulation`) | A deleted bundle; a state the plugin rejects (Surge rejected none, §7.5); the underrun counter across a creation (Q11) |
| Q25 | Where does the new device go? | **Directly after the source's unit.** "the new device was created by this match, directly after the source's audio unit [source unit 0, new unit 1]"; "each match went directly after the source: the newest is at position 1" | The source inside a group; the source as the last unit |
| Q26 | Do both devices sound after a match? | **No.** The new unit is armed and the source disarmed; a key plays the new device alone; with the source armed instead it plays the source; with both armed both sound; after an undo no unit is armed (§6.4) | Playback of a region on the source track with the new device's meter read |
| Q27 | What do matched devices cost as they accumulate? | **Measured for 1 to 11 instances** (M12). Renderer RSS 1336 MB before the model's first load, 2144 MB with two instances, 2532 MB with eleven; "with 11 instances all sounding, the mean render block stays inside its budget [mean 22.4%, p99 43.3%, worst 44.6% of 2.667 ms]" (`accumulation`). **Nothing bounds it** (R8) | The project file's size; underruns; whether the engine can skip an idle instance |
| Q28 | What do the boxes of parameters the patch omits hold? | **The fresh instance's values, the same every time.** "all 10 devices created from the same patch hold the same 775 box values, ranges and state bytes [0 differ from the first]"; after reopening, "no parameter box value was written after the project opened [0 writes]" | The comparison with the former design's base value table |

##### Retired questions

The design change removed the subject of five questions. Each keeps its handle.

| #   | Asked about | Where it went |
| --- | ----------- | ------------- |
| Q9  | How many boxes the editor build creates, whether labels repeat, and how its ids relate to the manifest's | Name mapping is gone (§7.2). Measured as a fact about the build: "775 parameter boxes with unique labels [775 boxes, 775 labels]" (`impl:e2e/opendaw/apply-transaction.mjs:36-37`). The id relation is unread |
| Q13 | Whether emptying `plugin-state` before writing it was needed beside the bridge line | §12.5. It was not: with the line, "also when apply does not clear the field first [0 of 557 elements differ]" (run log `:211`); 107 unit tests pass (`:380`) |
| Q16 | What `Load Plugin` leaves on a device that already has parameter boxes | Closed by design and built: the entry is disabled there (§6.2). What the earlier code does there is in plan §1.1 (row 17) |
| Q17 | Whether, with the bridge line, a restarted plugin gets its state back | §12.5. Without the line the bridge keeps `knownState` across host values. What a restart does with queued values is Q29 |
| Q18 | Whether all 775 boxes have `min` 0 and `max` 1 | Not a dependency of this design (§7.2). The answer is yes: "ranges the plugin reports for its 775 parameters: {"[0, 1]":775}" (`matched-device`) |

##### Risks

Things that may go wrong with the approach even if every question closes
favourably. Likelihood is the author's judgement; none is measured.

| #   | Risk | Likelihood | Impact | Mitigation |
| --- | ---- | ---------- | ------ | ---------- |
| R1  | The patch is rendered by one binary and played by another: two builds of the same Surge commit, from different toolchains and wrappers (§5), may not sound identical for every patch | Medium | The user hears something other than what the model scored; invisible in any parameter comparison | The audio comparison reads 2.3 to 3.6 dB for `reference.wav` (§4). More targets are not done. The fallback is the headless module, nearer to the render engine's toolchain but still another binary (12.3) |
| R2  | A vendored-openDAW update changes behaviour the design relies on. §7.2's six steps are read from the source at `f53850a`, not from a documented contract | Medium, at each update | A created device may come up with boxes that are not the patch, with no change in this repository's code | The tree is pinned and updated by hand (`opendaw/UPSTREAM.md`). `matched-device.mjs` fails on exactly this regression; re-run the suite after every update. The design carries no diff in the bridge, so an update cannot drop one |
| R3  | The 263 MB bundle and the ~203 MB of model files make the feature unusable outside a local dev server. The model is requested again each page session | High for a deployed build; none locally | No deployment (Q7), or a first match that takes minutes before sampling starts | The bundle is fetched once per browser profile (§6.2). Q7 has sized it: 93% is factory content. For the model: 12.4's OPFS store, or HTTP caching, neither designed here |
| R4  | A 200-step match is slow on WASM: 278 s and 466 s on one thread, 139 s on four (§6.5) | High on machines without WebGPU | The default menu entry is too slow to use; users pick the 20-step entry, whose result differs from the demo's record by up to 0.0024 | The fast entry exists. WebGPU takes 17 s at 200 steps and is within 3.1e-6 (Q8) |
| R5  | The copied demo files fall behind the demo. `sm/` is a snapshot of one site build and may not be edited (D3) | Medium over time | "Same numbers as the demo" stays true only against the stored record, not against the live site | The parity check compares the checkpoint hash as well as the values. A re-copy replaces the demo's directories under `sm/` and the expected record together. **It must not replace `sm/` wholesale**: `sm/README.md` and `sm/plugin-ui/` are not the demo's. The copy is made by hand; there is no script |
| R6  | The UI lives in one upstream file, `WclapDeviceEditor.tsx` (D1 cost) | Medium, at each update | The diff must be re-applied by hand and may conflict | Keep the diff confined to that file; 12.1 is the way out if it grows |
| R7  | The verification is narrower than it reads: one target sound, one run, a virtual display, nobody listening; the options dialog, other inputs and a dying worker are untested (§6.5) | Medium | A defect outside that envelope passes a green suite | State the limits wherever a result is quoted. Add targets; run once on a real display |
| R8  | Matched devices accumulate. Every match adds a Surge instance and the design removes none | High for anyone who uses the feature repeatedly | Rising memory and audio-thread load (M12), a growing project file, a track list full of near-identical devices | None designed. Undo removes the last match, and deleting a track is an ordinary openDAW action. Whether the result dialog should say how many matched devices the project holds is undecided |


### B.10 Decisions D1 to D6 as then written (former §11)

#### 11. Design Decisions

This section and §12 are the rationale; §1 to §10 do not depend on them. Five
decisions in three groups: what sits on the track (11.1), how the prediction is
produced (11.2), and how the result reaches the project and from which devices
it is offered (11.3). The handles are the order the decisions were first
written in. D5 is retired. D4 keeps its handle and changed its content: it was
"state blob and parameter values in one transaction", now §12.5.

"On the record" says whether the repository records the original reasoning, in
a commit message or a code comment. This branch has four commits and no
decision log, so little is; where nothing is recorded, the reasoning given is
**reconstruction**, written afterwards.

##### 11.1 Hosting

###### D1. Reuse openDAW's generic WCLAP instrument device

**Decision.** Sound Match operates on a `WclapInstrumentBox`, the device
openDAW already ships for any WCLAP instrument
(`studio/adapters/src/factories/InstrumentFactories.ts:124-141`). No new box
type, adapter or engine device. Added: `SurgeSoundMatch.ts` and
`SoundMatchDialog.tsx`. Edited: `WclapDeviceEditor.tsx`, for a menu entry and a
button, and nothing else in openDAW.

**Goal and reason.** "Small footprint in vendored code"; undo and persistence
come with the box graph. Everything a match needs to set already exists on that
box. A dedicated device type (12.1) adds no behaviour a match needs today and
edits at least two upstream registries; a UI outside the device's editor needs
an upstream hook for per-plugin actions, which does not exist.

**Cost.** The UI is injected into openDAW's own `WclapDeviceEditor.tsx` (R6),
and match settings are not persisted on the device; the way out is 12.1.

**On the record.** Reconstruction: commit `4335bfb6` names no reason.

###### D2. Ship one pinned Surge XT 1.3.4 build, with its editor

**Decision.** The plugin on the track is the editor build from
`surge-xt-webclap/build.sh`. The app does not fall back to the headless module,
and `sm/plugin/` is deleted (plan §2 step 4). `surge-xt-wclap/` has no role in
the product; it remains as a standalone module and as the start of 12.3.

**Goal.** Two halves, and only one has a goal. *Pinned 1.3.4* serves "The
matched device holds the model's patch": the model was trained on 1.3.4
(`surge-xt-webclap/build.sh:5`), and the base preset and the worker's renderer
are 1.3.4 (`sm/engine/runtime.mjs:3`, `:5`). *With its editor* serves **no goal
in §4**. The missing goal would read: the user can open the matched patch in
Surge's own interface and edit it.

| Alternative | What it breaks | What it gives |
| ----------- | -------------- | ------------- |
| openDAW's cloud Surge XT (12.2) | The 1.3.4 half: the catalogue serves a port that declares 1.4.0 (Q6); the feature then depends on openDAW's servers | No build, no hosting, 45.8 MB |
| The headless module (12.3) | No goal as §4 is written. Loses the Surge window and the factory content. Its state load is not forced, which this design cannot tolerate until it is patched (§7.2, step 5) | 6.6 MB, committed, one toolchain |
| The editor build with the headless module as fallback (this branch) | Predictability: a device silently has no editor | Nothing to do |
| The editor build without Surge's factory content | Not built (Q7); by the sizes it would unpack to 27.2 MB. Untried, not rejected | Keeps the editor |

**Why this one.** Against 12.2 the version decides it, and the evidence is
confirmed (Q6). Against the fallback, one build means one behaviour. Against
12.3 the editor is the only argument, and "a user who gets a matched patch
will want to open the synth and edit it" is this document's assertion: no user
was asked.

**Cost.** A 263 MB bundle built locally with a second toolchain, against 6.6
MB committed (Q7; R3). The patch is rendered by one binary and played by
another (R1). If the size became unacceptable, the order of retreat is the
factory-less build first, because it keeps the editor, then 12.3.

**On the record.** Half recorded: the 1.3.4 pin has its reason in the build
script; the editor has none (commit `17ed045f`). This is the decision the
evidence supports least. On §4's goals as they stand, 12.3 gives up nothing, is
a fortieth of the download, and is the only option with a path to a deployed
build today. So either the editor goal is added to §4, or D2 should be 12.3.
The factory-less build is the cheapest experiment not yet run.

###### D5. Retired: map model outputs to parameter boxes by Surge parameter name

D5 matched a prediction `{id, name, value}` to the `WclapParameterBox` whose
`label` equals `name`, because the former apply wrote 89 values into boxes and
had to find them. This design writes no value into any box (§7.2), so there is
nothing left to map. D5's content is in §12.5, requirement 1.

##### 11.2 Inference

###### D3. Run inference in a Worker, reusing the website's worker unchanged

**Decision.** `sm/surge/worker.mjs` and everything it imports, including the
render engine in `sm/engine/`, are byte-for-byte the demo's files
(`sm/README.md:3-5`). The studio speaks its message protocol (§8.5).

**Goal and reason.** "Same numbers as the demo" and "Audio never blocks". The
worker is off the audio thread by construction (§3.3), and unchanged code is
why parity is exact: same ONNX Runtime build, same RK4 integrator, same seeded
noise, same decoding (§6.5). It is the only option in which parity costs
nothing to keep. A task in openDAW's inference package (12.4) has to re-prove parity
and replace the source of the FXP, on which D4 rests entirely. An edited copy
of the worker breaks byte-for-byte equality: parity is re-proved after each
edit, and re-copying the demo (R5) becomes a merge.

**Cost.**

- ~203 MB of model files are requested again in each page session: the worker
  uses plain `fetch` and keeps the bytes in memory (`worker.mjs:28`, `:43`,
  `:88`). Whether a repeat request hits the network depends on the browser's
  HTTP cache and is not measured. HTTP caching is the first remedy; 12.4 the
  second.
- A second copy of ONNX Runtime ships next to openDAW's own (`sm/ort/`), and
  the render engine cannot be given a new CLAP id or be rebuilt here (D6).
- The worker cannot be told to stop and answers only by message, so the studio
  supplies a run's lifecycle from outside, by terminating it (§8.6).
- **`impl/device-per-match` does not keep this decision.** It edits the copied
  worker twice: the thread count (`90bb5476`) and a sampler choice
  (`9910ec14`, which adds `sm/samplers.mjs`). The four-thread result is still
  bit-identical to the published record (§6.5). This document records the
  difference and does not decide it.

**On the record.** Partly recorded: that the files are unchanged is stated
where they are used (`SurgeSoundMatch.ts:6`, `sm/README.md:3-5`); why not
`lib/inference` is reconstruction. The render the studio did not ask for
became the whole of what D4 applies, which strengthens the choice.

##### 11.3 Applying the result

###### D4. A match creates a new device; it does not write into an existing one

**Decision.** A match creates a new WCLAP instrument device whose
`plugin-state` is the worker's FXP, on a new track beside the device it was
started from. The studio writes no parameter value: the new plugin instance
loads the patch and reports its values, and the parameter boxes are created
from that report. The source device is not written. §6.4 has the steps and
openDAW's own precedent for them; §7.2 has the six host steps.

**Goal.** "The matched device holds the model's patch, and nothing else",
"Nothing is overwritten", "One undo step" and "Survives save and reopen". It
also returns "Small footprint in vendored code" to one upstream file.

**Why this one.** Three reasons, in the order of their weight.

1. *The model's output is the whole intent, and only a fresh device can hold
   exactly that.* The FXP is everything the model specified. A device that
   already exists holds more: automation lanes, modulation and MIDI-learn
   bindings point at its parameter boxes, and an automated value overrides the
   stored one whenever a curve covers the playback position
   (`crates/engine/src/param_automation.rs:127`, `:141`). Writing the
   predictions into such a device leaves every binding in force, and the user
   hears the model's patch as bent by automation the model never saw, reported
   as "matched". A device that did not exist a moment ago has no bindings.
   That is a guarantee by construction, not by a check.
2. *Putting a patch on an existing track is a solved problem, and it is
   openDAW's.* The device menu has "Save '<device>' as Preset" and "Overwrite
   Preset" (`app/src/ui/devices/menu-items.ts:324-337`, `:385`); §3.10 has
   the calls. No load path writes into a device: each creates the preset's
   boxes anew under new UUIDs. Applied to an existing instrument, a preset
   deletes that device and puts the new one in its unit, keeping the effects
   and the timeline. So the user's regions play
   the match, on a device as fresh as reason 1 asks. *Inferred, not tested*
   (Q30): the format has nothing WCLAP-specific, so `url`, `clapId`,
   `pluginState` and the parameter boxes travel as box fields and dependents;
   no preset test covers a WCLAP device. The `url` names a bundle in this
   browser's OPFS (§3.8), which a preset does not contain.
3. *Two devices are what a comparison needs.* Arming one track or the other
   makes the same key play either (§6.4). With an in-place write the old sound
   exists only in the undo history.

**No change to openDAW is needed.** The former design required one line in
`wclap-bridge.ts`, for one sequence on one plugin instance: match, a type
switched by knob, the same match again (§12.5, "The type-switch failure"). With
a new device per match that sequence cannot be formed: `knownState` belongs to
the bridge's plugin object (`wclap-bridge.ts:143`), a new device box gets a new
one (`:380-391`), and it receives host state exactly once, during instantiation
(`:663`). Nothing in the design delivers state to a running plugin; the Load
entry is offered only on a device with no boxes. On `impl/device-per-match` the
bridge and its test equal upstream's again (commit `bc015a88`). The skip is
worth reporting upstream (plan §2); this design does not depend on the answer.

| Alternative | In one line |
| ----------- | ----------- |
| State plus 775 box values, in place (12.5) | The former design: built, measured, works. Keeps one device; needs a mapping, a table, a unit assumption and a bridge line; leaves bindings acting on the match |
| State only, plus a rescan (12.6) | Rejected on measurement: a state-only write moves 0 of 775 boxes (M10), and openDAW refuses the fill on purpose |
| Reload the same device in place (12.7) | Rejected on reading: `reconcile` reuses boxes by id and never writes their value |
| Values only; state then values in two steps (12.8) | The earlier in-place variants, both measured wrong or weaker than 12.5 |

**Cost.**

- **Devices accumulate** (M12; R8).
- **The arrangement does not play the match.** The new track has no regions;
  the user moves or copies regions, or applies a preset of the matched
  device to the source track (reason 2).
- **`apply` is asynchronous** and needs a rollback path (§6.4).
- **Two tracks where there was one**, and an arm state undo does not restore.
- **The predictions are not checked against the device at run time**, only by
  the suite (M11). Parity of the applied patch rests on the FXP alone: the 89
  numbers the parity check compares are not what is applied.

If the accumulation or the empty track became unacceptable, the change is
12.5, which is built and tested; its price is listed there.

**On the record.** D4 is this document's own decision, and the second D4. The
first was not replaced because it failed: every check written for it passes.
It answers a question the user did not ask, how to put a match into an existing
device, at the cost of a mapping, a table, a unit assumption and a change to
the host, and it cannot give the guarantee of reason 1. The mechanism is
measured for a matched patch (Q22). Reason 2 is read, not tested (Q30): if it
fails, reasons 1 and 3 stand, and that would be an argument for offering 12.5
beside this design, not in place of it.

###### D6. Gate the feature on plugin identity, with an id of our own

**Decision.** The editor build declares a distinct CLAP id,
`com.tinaudio.surge-xt-134` (`impl:surge-xt-webclap/port/dsp_main.cpp:116`),
and the Sound Match button is shown when the device's `clap-id` equals it
(`impl:app/src/ui/devices/audio-effects/WclapDeviceEditor.tsx:673`). The id is
the whole gate; `apply` checks it again before it creates anything (§6.4). The
created device copies the gated device's `url` and takes the id, so the gate
decides which build the new device runs. No other binary is re-identified.

**Goal.** **No goal in §4 covers it.** What D6 enforces is a non-goal, "Synths
other than Surge XT 1.3.4". The missing goal would read: Sound Match is offered
only on the build the model was trained on.

**Why this one.** On this branch the gate is upstream Surge XT's id,
`org.surge-synth-team.surge-xt` (`WclapDeviceEditor.tsx:667`), kept on purpose
"so hosts see the same plugin" (`port/dsp_main.cpp:113`). openDAW's cloud
catalogue serves a bundle under that id whose port declares 1.4.0 (Q6). So the
collision is confirmed: a user who loads the catalogue's Surge XT gets the
button, and a match hands it a 1.3.4 patch. Sharing an id also means openDAW
keeps `plugin-state` when the user switches between such builds (§3.7). An id
of its own removes both consequences with the one comparison the host already
makes.

| Alternative | Needs | Result |
| ----------- | ----- | ------ |
| Keep upstream's id (this branch) | Nothing | Breaks on the confirmed case above |
| Keep upstream's id and gate on the bundle: show the button when the device's `url` is the storage id of a known Sound Match bundle | The gate knows the id of every build it accepts; the digest file carries the current one | Fixes the button; does not fix the state hand-over; needs no migration for saved devices |
| Gate on the version | — | Not possible: the host never sees one (`studio/adapters/src/protocols.ts:19`) |
| An own id, with the old id still accepted for known bundles | A migration rule | D6 plus option (b) of Q12; open |

**The version string gates nothing.** The build also declares `1.3.4` in place
of the `1.4.0` it inherited (`impl:surge-xt-webclap/port/dsp_main.cpp:120`),
which corrects a wrong label and protects nothing.

**Cost.** Hosts no longer treat this build as "Surge XT": state saved by a
stock Surge XT device is cleared, not migrated, when the user switches
(`WclapStates.ts:48-51`). **Migration is unspecified**: a project saved before
the change keeps its old `url` and `clap-id`, goes on playing, and silently
loses the button (F25; Q12).

**On the record.** The repository records the reasoning for the opposite
choice; the alternatives above are reconstruction. Against keeping upstream's
id, D6 is right, and Q6 made it a correctness fix. Against gating on the bundle
it is not settled: that would have fixed the confirmed consequence and left
saved devices working. The state hand-over D6 also removes was never observed.


### B.11 Alternatives, including the in-place designs (former §12)

#### 12. Alternatives Considered

##### 12.0 Comparison

The first row of each group is this design's choice. Vocabulary: none / low /
high for effort; **unverified** = no evidence in this repository; — = this
option does not change that property.

| Option | Build effort | Upstream files edited | Download | Editor | Surge = 1.3.4 | Predictions = demo | Undo steps; state = boxes | To re-measure |
| ------ | ------------ | --------------------- | -------- | ------ | ------------- | ------------------ | ------------------------- | ------------- |
| **D1: device** | | | | | | | | |
| Generic WCLAP device (D1) | none | 1 (the editor) | — | — | — | — | —; settings not saved | none |
| Dedicated device type (12.1) | high | 2 or more | — | — | — | — | —; settings saved | D4's measurements again |
| **D2: plugin on the track** | | | | | | | | |
| Editor build (D2) | high | — | 263 MB | yes | yes | — | — | Q7 |
| Cloud Surge XT (12.2) | none | — | 45.8 MB | unverified | no: its port declares 1.4.0 (Q6) | — | — | Q1 and Q22 again |
| Headless module (12.3) | low | — | 6.6 MB | no | yes | — | — | Q1, Q22; its state load forced first |
| **D3: inference** | | | | | | | | |
| Demo worker unchanged (D3) | none | 0 | ~203 MB, not stored | — | — | yes, measured | — | none |
| `lib/inference` task (12.4) | high | 1 or more | ~203 MB, stored in OPFS | — | — | unverified | — | full parity run; D4's FXP source |
| **D4: apply** | | | | | | | | |
| New device per match (D4) | low: built | 0 | — | — | — | — | 1; agree by construction (measured, M11) | none |
| State + 775 values, in place (12.5) | none: built | 1 (the bridge, 1 line) | — | — | — | — | 1; agree (measured) | none |
| State only + rescan (12.6) | high | 2 behaviour changes | — | — | — | — | 2, or 1 fragile; today 0 of 775 boxes move (measured) | all of it |
| Reload the same device (12.7) | low | 0, but needs an identity change | — | — | — | — | state step only; plugin and boxes disagree (read) | the test in 12.7 |
| Values only (12.8) | low | 0 | — | — | — | — | 1; disagree; patch wrong after type changes (measured) | Q15 |
| State, wait, values (12.8; this branch's code) | none | 0 | — | — | — | — | 1, in 2 deliveries; disagree until the plugin re-saves | type switch untested |

D6's alternatives are in its own section. D5 is retired; the alternatives it
was chosen against are in 12.5.

##### 12.1 to 12.4 Hosting and inference alternatives

| #    | Option | What it is | What it costs | Prefer it when |
| ---- | ------ | ---------- | ------------- | -------------- |
| 12.1 | A dedicated "Surge Sound Match" device type (vs D1) | A device of its own kind, with its own box, instead of a button on the generic WCLAP device. Gives box fields for match settings and returns `WclapDeviceEditor.tsx` to upstream's version | A box schema, a Rust device crate beside `crates/stock-devices/device-wclap-instrument/`, an adapter registered in `studio/adapters/src/BoxAdapters.ts:394`, a factory entry and an editor component. It duplicates the WCLAP hosting path for no behaviour the generic device lacks, and every upstream change to WCLAP hosting needs porting | Match settings must persist per device, or a match must be re-runnable from project data alone |
| 12.2 | openDAW's cloud Surge XT (vs D2) | The Surge XT openDAW's plugin catalogue serves, loaded through the existing cloud path (`WclapDeviceEditor.tsx:184-188`). No build, no hosting, updates through the catalogue | The catalogue is fetched at runtime (`app/src/opendaw-api/OpenWclapAPI.ts:9-10`) and serves a port that declares 1.4.0 (Q6); nothing measures how a 1.3.4 patch sounds there. The feature would depend on openDAW's servers, which the tests already stub because they "may be down" | A model trained on the served version ships, or a measured comparison shows the 1.3.4 patch sounds the same there |
| 12.3 | The headless module on the track (vs D2) | `surge-xt.wclap.wasm` from `surge-xt-wclap/build.sh`: 6.6 MB, committed, one toolchain, 774 parameters under Surge's synth-side ids (`README.md:69-70`) | No Surge window: the patch can be edited only through openDAW's flat parameter list. No factory wavetables or presets (`README.md:67-68`). Its state loads are asynchronous (`README.md:72-73`), so a created device's boxes would be read before the load; it needs the forcing patch the editor build has. It is still not the binary the worker renders with (R1) | The product is "apply and play" only, or the 263 MB bundle blocks deployment (Q7) |
| 12.4 | openDAW's inference package (vs D3) | The model as a task in `lib/inference`: a task registry, a shared worker, and model downloads cached in OPFS with SHA-256 checks (`lib/inference/src/ModelStore.ts:32-50`). Model files stored once; one ONNX Runtime | A new task re-implementing `sm/rk4.mjs`, `sm/guidance.mjs`, `sm/sketch_groups.mjs` and `sm/surge/decode.mjs` against `onnxruntime-web ^1.25.1` instead of the worker's bundled 1.29.0 (`sm/README.md:12`). Parity is no longer true by construction. It loses the render, and with it `record.fxp`, unless `sm/engine/` is kept and called separately | The feature is contributed upstream, or the per-session 203 MB request becomes the main complaint and HTTP caching does not solve it |

##### 12.5 State plus 775 box values, in the existing device (the former D4)

Built on `impl/sound-match-design`; every check written for it passes. It was
not rejected for failing.

**What.** `apply` is one synchronous `editing.modify` on the device the match
was started from: `plugin-state` is set to the predicted patch, every parameter
box whose label is in a base value table is set to its base value, and the 89
predicted names are set to the predictions
(`impl:app/src/service/SurgeSoundMatch.ts:216-238`). State and boxes then
describe one patch, in one undo step and one delivery to the engine.

**What it requires**, each of which D4 does without:

| # | Requirement | What it is | Its weak point |
| - | ----------- | ---------- | -------------- |
| 1 | Name mapping (the former D5) | A prediction is matched to the box whose `label` equals its `name`; the `id` is ignored, because the editor build's ids are assigned by a wrapper fetched at build time; each of the 89 names must resolve or nothing is written (`impl:SurgeSoundMatch.ts:217-222`). Recorded reason: "Sound Match maps predictions by Surge name, since the editor build numbers its parameters differently" (commit `17ed045f`). Measured: 775 unique labels, 89 of 89 resolved (Q9) | A label the plugin changes at run time is missed; a duplicated name is tested only by the suite; a hidden box resolves and its value never reaches the plugin (`WclapParameters.ts:31-38`) |
| 2 | A base value table, `sm/model/surge-base-values.json`, 775 keys | The boxes are authoritative and win over a state load (M1), so a box left at an earlier value would overwrite the patch; all 775 are therefore written (`impl:SurgeSoundMatch.ts:127-130`) | Read off a fresh device's boxes as a side effect of a test (Q3). It would need a contract it never had: key set equal to the label set, values in [0, 1], the bundle's SHA-256 recorded, a location outside the directories copied from the demo, and a regeneration stage after every bundle rebuild |
| 3 | A unit assumption | The model's 0..1 number is written into the box unconverted (`impl:SurgeSoundMatch.ts:232-235`), which is right only if every box has `min` 0 and `max` 1 | True (Q18), but by an untracked build input, so it needs a precondition or a suite assertion |
| 4 | An order of arrival it does not control | State is loaded on delivery; values are queued, at most 128 per process call, so 775 take up to 7 calls. It works because values sent with a state load win (M1) and both describe the same patch. The state load is still needed for what events cannot set (M3, M4) | This branch's code sleeps 250 ms between the two on the opposite belief; the sleep was never what made it work (plan §1 row 1) |
| 5 | One line in openDAW's bridge | `plugin.knownState = null` where the bridge writes a host parameter value (`impl:studio/core-wasm/src/wclap/wclap-bridge.ts:1277`) | Below |

**The type-switch failure.** The `knownState` skip is real host behaviour, and
any future in-place design meets it again. Sequence: match; switch an
oscillator type with a knob; match the same sound again. The second `apply`
writes the same bytes, the bridge finds them equal to `knownState` and skips
the load (`wclap-bridge.ts:463`), and the type event re-initialises the
oscillator (M3): "without the reset exactly the parameters of the
re-initialised oscillator are off the prediction [6 of 557 elements differ]",
with `a_osc1_param0` at 0.5 where 0.121… was predicted, while the dialog
reports success (run log `:191-193`). With the line: "0 of 557 elements differ"
(`:201`); a bridge unit test of the sequence is in `18847641`.

**Every reader of `knownState`.** The line has a cost the check cannot see:
after a host value `knownState` is null, so a plugin torn down for a reload or
after a trap is handed no state by the bridge (`impl:…/wclap-bridge.ts:1334`,
`:1353`; Q17), and a save requested after a host value is no longer dropped
(`:502`), so it enters the undo history (M5).

**The measured evidence**, on one target sound in one run (suite log): 20 of 20
alternating applies end on the applied patch, the write taking 2 to 17 ms (Q2);
a second match after nudging unpredicted parameters leaves "no box differs from
the first match" (`impl:e2e/opendaw/state-reset.mjs:25-48`); one undo restores
boxes, state bytes, the plugin's patch and the sound (Q4); reopen 8 of 8 (Q5);
sound 2.41 dB (20 steps) and 2.66 dB (200 steps) from the worker's render,
against 32.83 dB and 34.37 dB for the base preset.

- **Buys.** One device: the track's existing regions play the matched patch at
  once, and its mixer settings and effects stay. A synchronous apply with no
  failure after the write. No accumulation. A missing parameter name fails the
  match before anything is written.
- **Costs.** The five requirements above, each a contract to keep true, one of
  them a change in vendored openDAW. It also needed preconditions on the
  written device (plugin `ready`, non-hidden boxes, table coverage) of which
  only the name check was built. **The result is not what the model specified
  whenever the device carries automation, modulation or MIDI-learn bindings**
  (D4, reason 1); no check runs a match on such a device. The previous patch
  survives in the undo history only.
- **Prefer it when** applying in place matters more than fidelity to the
  model's intent: the arrangement must play the match without moving regions,
  the devices must not multiply, and the device is known to carry no bindings.
  It is also the complement if Q30 fails, since it is then the only way to put
  a match into an existing device.

##### 12.6 to 12.8 The other in-place applies

| #    | Option | What it is | Why it is rejected, and what it would cost | Prefer it when |
| ---- | ------ | ---------- | ------------------------------------------ | -------------- |
| 12.6 | State only, plus a rescan to fill the boxes | Write only `plugin-state` on the existing device and let the plugin's `params.rescan` after the load bring the boxes up to date. No names, no table, no value writes | **Measured:** "a state-only write moved 0 of 775 parameter boxes" (M10). The fill path is closed on purpose. The host cannot force a rescan: none of the engine's WCLAP commands does (`studio/adapters/src/protocols.ts:71-82`), and `#rescan` is reached only from the plugin's own call (`wclap-bridge.ts:744-745`). `reconcile` writes `value` only when it creates a box (§3.6). A rescan during the host's own load reports nothing (`wclap-bridge.ts:440`), which openDAW pins with a test, "reports nothing for the rescan of a state the host loads, the host's values stay" (`studio/core-wasm/test/wclap-bridge.test.ts:1634`). It would take two behaviour changes in vendored openDAW, both against a stated intent, and a way to fold an asynchronous fill into the match's undo step. A missing fill is silent and sounds right until the project is reopened, when the stale boxes are replayed over the state (M1) | openDAW itself changes so that a host state load refreshes the boxes |
| 12.7 | Reload the same device in place | D4's mechanism on the existing device: write the FXP to `plugin-state`, force the plugin to be instantiated again, and let the parameter read after the load set the boxes | **Read from the code.** The boxes already exist, and `reconcile` reuses boxes by `clapId` and never writes their value (`WclapParameters.ts:26-52`): the plugin would hold the match while the boxes showed the previous patch. Forcing the reload needs an identity change: `#load` returns early when `url` and `clap-id` are unchanged (`wclap-bridge.ts:399`), and changing `clap-id` wipes `plugin-state` (`WclapStates.ts:48-50`). Deleting the boxes first cascades away every automation lane and binding on them (`lib/box/src/graph.ts:520-523`; `studio/forge-boxes/src/schema/std/timeline/TrackBox.ts:11`). Either way the instance is destroyed, so sounding voices and the open plugin window go. The test that would confirm it: on a matched device, write a different FXP as `plugin-state`, blank and restore `url`, wait for `ready`, and compare the boxes with the plugin's saved patch | `reconcile` gains a mode that overwrites existing values on a reload, which is an openDAW behaviour change |
| 12.8 | Values only | The base values and 89 predictions through adapters; no state write | `plugin-state` still holds the previous patch, and anything Surge stores outside its automatable parameters is not reset. **Measured:** after type changes, values alone do not restore the patch: "4 of 557 elements differ", including `fx_disable -2147483648 (preset 0)` (M3, M4) | The state route becomes unusable. Q1 passed, so not today |
| 12.8 | State, then values, in two steps | This branch's code: base state, a 250 ms wait, then predictions (`SurgeSoundMatch.ts:203-214`) | State and boxes disagree in the project until the plugin re-saves; the timer is dead weight (M1). By reading `wclap-bridge.ts:463` it should meet the `knownState` skip too; not tested | Never: 12.5 is the same idea with the defects removed (plan §1 rows 1 to 3) |


### B.12 Primer text with line citations: the bridge, parameter boxes, plugin state, OPFS ids, device presets (former §3.5 to §3.10)

##### 3.5 The bridge

The **bridge** (`wclap-bridge.ts`, class `WclapBridges`) is the JavaScript CLAP
host. It lives in the worklet next to the engine. The engine's generic WCLAP
device (`crates/stock-devices/device-wclap-instrument/src/lib.rs`, shared code
in `crates/wclap-common/src/lib.rs`) is a thin Rust shim that forwards to it.

| Direction | What crosses | Code |
| --------- | ------------ | ---- |
| Engine → bridge | `load(url, clap-id)`, `process`, `note`, `param(id, value)`, `state_bytes(bytes)`, `reset`, `release` | `wclap-bridge.ts:192-211` |
| Box field → engine call | A `url` or `clap-id` change reloads the plugin; a `plugin-state` change calls `state_bytes` | `crates/wclap-common/src/lib.rs:47-69` |
| Bridge → plugin | Queued parameter values as CLAP events in `process`, or through `params.flush` before a requested save | `wclap-bridge.ts:1241-1282`, `:340`, `:350-356` |
| Plugin → bridge → boxes | A value the plugin changed: an output event, a `params.rescan`, or a polling sweep | `wclap-bridge.ts:882-894`, `:437-448`, `:1183-1200` |
| Bridge → main thread | Parameter list, the changes above, saved state bytes, load status, bundle fetch | `wclap-bridge.ts:15-31`, `EngineWorklet.ts:289-306` |

Four timing facts the design depends on:

- **At start, state is loaded before the parameters are read**, with no
  `process` call in between, and `ready` is sent only after the parameter list
  (`wclap-bridge.ts:663`, `:425-426`). §7.2 walks the sequence.
- **On a running plugin, state is applied on delivery, then read back.** The
  bridge calls `state.load` at once (`:460-467`, `:470-479`), then `state.save`
  silently, and keeps the plugin's re-serialisation as `knownState` (`:484`,
  `:487-504`). A later delivery whose bytes equal `knownState` is skipped
  (`:463`), also after host parameter values have moved the plugin away from
  that state. A match never delivers state to a running plugin, so this design
  does not meet the skip; the design it replaces did (§12.5).
- **Parameter values are queued** in `pendingParams` (`:1226-1238`) and written
  as CLAP events at the start of the following `process` calls, at most 128
  per call (`:40`, `:1265-1266`); a value equal to the last one known for that
  id is skipped (`:1275-1276`).
- **The plugin can write boxes.** Each plugin-side change reaches
  `WclapParameters.apply`, which writes the box in an `editing.modify` of its
  own unless the box already holds that value
  (`studio/core/src/wclap/WclapParameters.ts:85-106`). A rescan is ignored
  during a host state load, while host values are queued
  (`wclap-bridge.ts:440`), and inside `process` (`:745`).

##### 3.6 Parameter boxes and adapters

After loading a plugin, the bridge sends its parameter list to the main thread,
where `WclapParameters.reconcile` creates one `WclapParameterBox` per
automatable parameter. **`value` is written in exactly one place, when a box is
created, from the value the plugin reported** (`WclapParameters.ts:54-66`). For
a box that exists, reconciling updates label, module, flags, range and default
and nothing else (`:41-52`): "existing boxes keep their value and links, the
host is the source of truth" (`:9`). The boxes are created outside the undo
history (`:71-83`), and undo takes them along: undoing a step deletes every
`WclapParameterBox` that points at a box the step created
(`lib/box/src/editing.ts:30-41`; `studio/core/src/project/Project.ts:218`). The
engine forwards every `value` change to the bridge
(`device-wclap-instrument/src/lib.rs:43-45`, `:87-91`).

An **adapter** is the object the UI holds for a box: `WclapInstrumentBoxAdapter`
for the device, and per parameter box an `AutomatableParameterFieldAdapter`,
which knobs, automation lanes and MIDI-learn write through
(`studio/adapters/src/devices/WclapParameterAdapters.ts:11-27`).

##### 3.7 Plugin state as bytes

Field 14, `plugin-state`, holds whatever the plugin's CLAP `state.save` wrote.
openDAW never interprets it. A host write loads it into the plugin (§3.5); when
the plugin reports its state dirty, the bridge saves it and `WclapStates.store`
writes the bytes back into the box
(`studio/core/src/wclap/WclapStates.ts:13-34`). A value the *host* writes, from
a knob or automation, does not make the plugin report itself dirty: three
seconds after three knob writes "the plugin-state field still holds the
predicted bytes (the plugin did not re-save)"
(`impl:e2e/opendaw/type-switch.mjs:32-35`). The field can therefore describe a
patch the plugin no longer holds. Selecting a plugin with a different `clap-id`
clears the bytes; another build with the **same** `clap-id` is handed them
(`WclapStates.ts:46-54`).

A file of these bytes alone exists, for interchange only: `ClapPreset` is
Bitwig's `.clap-preset`, the magic `clap`, the plugin id, then the raw state
(`lib/dawproject/src/ClapPreset.ts:3-29`), written on DAWproject export
(`studio/core/src/dawproject/DawProjectExporter.ts:260-268`) and read on
import (§6.4). It has no standalone UI and this design does not use it.

##### 3.8 OPFS bundle storage

OPFS (Origin Private File System) is a browser-provided private disk per
origin, which openDAW reaches from a dedicated worker
(`studio/core/src/Workers.ts:66`). Imported plugin bundles are stored at
`wclap/<id>/bundle.tar.gz` and referenced from the device's `url` field as
`opfs:<id>` (`studio/core/src/wclap/WclapStorage.ts:13-16`, `:24-28`).

The id is **not** the SHA-256, although the source comment writes `<sha256>`
(`WclapStorage.ts:4`). It is a UUID made from the hash: the first 16 of the 32
hash bytes (`lib/std/src/uuid.ts:17-21`) with the UUID version and variant bits
forced (`uuid.ts:96-101`). Measured on the bundle built for the tests
(`impl:e2e/opendaw/plugin-identity.mjs:29-40`):

```
SHA-256 of the archive   055804bcf96700b9 1d9a5006b34b6c41 429207bf…736801cb
first 16 bytes           055804bc f967 00b9 1d9a 5006b34b6c41
version and variant set  055804bc f967 40b9 9d9a 5006b34b6c41
device url               opfs:055804bc-f967-40b9-9d9a-5006b34b6c41
```

The function that sets the bits is not exported (`uuid.ts:96`), so code that
wants the id from a known hash repeats its two lines (§8.3).

##### 3.9 Threads and what flows between them

| Thread | Holds | Exchanges |
| ------ | ----- | --------- |
| Main | The box graph (source of truth), adapters, `WclapStates`, `WclapParameters`, the UI, the plugin's editor page in an iframe | Sends graph updates to the worklet, one batch per transaction; receives the parameter list, plugin-side changes, saved state bytes and load status |
| Audio worklet | The Rust engine with its mirror of the box graph, the bridge, and one wasm instance of the plugin per device | Inside it: engine → bridge → plugin, and back |
| Inference worker | `sm/surge/worker.mjs`: ONNX Runtime Web, the RK4 sampler, the demo's Surge 1.3.4 renderer (`sm/engine/`, not either plugin build from this repository) | Receives audio, noise and settings by `postMessage`; sends progress and the record |
| OPFS worker | `wclap/<id>/bundle.tar.gz` and `meta.json` (§3.8) | Bundle bytes, to and from the main thread |

##### 3.10 Device presets: save and apply

A **preset** is a copy of one audio unit's boxes, kept outside any project. A
match does not use presets. D4 (reason 2) points the user at them, and whether
they carry a WCLAP device is untested (§10 Q30).

**The file.** An `.odp` is two 32-bit integers, the magic `OPRE` and format
version 1, then a serialised box graph: an otherwise empty project holding the
one unit (`studio/adapters/src/preset/PresetHeader.ts:2-3`;
`studio/adapters/src/preset/PresetEncoder.ts:15-18`, `:44`). The user's
presets are OPFS files, `presets/user/<uuid>.odp`, listed in
`presets/user/index.json` (`studio/core/src/presets/PresetStorage.ts:12-18`).
Exported, a preset is an `.opb`: a zip of `version`, `meta.json` and
`preset.odp` (`studio/core/src/presets/PresetBundle.ts:6-23`;
`app/src/ui/browse/PresetService.ts:602`).

In the table, `PresetService.ts` and `PresetApplication.ts` are in
`app/src/ui/browse/`, `PresetEncoder.ts` and `PresetDecoder.ts` in
`studio/adapters/src/preset/`.

| Operation | The call | It takes | What it does to the box graph |
| --------- | -------- | -------- | ----------------------------- |
| **Save** | `PresetService.saveAsInstrumentPreset(deviceKey, sourceUuid, options)` (`PresetService.ts:402-443`), from the device menu's "Save '<device>' as Preset" (`app/src/ui/devices/menu-items.ts:324-327`). It calls `PresetEncoder.encode(audioUnitBox, options)` (`PresetEncoder.ts:10-45`), then `PresetStorage.save(meta, bytes)` (`PresetStorage.ts:61-77`). "Overwrite Preset" is the same pair under an existing preset's UUID (`PresetService.ts:505-531`) | The instrument's audio unit box. From a dialog: a name, a description, tags, and whether to include the timeline (`PresetService.ts:414-434`). The menu passes `excludeEffects`, which leaves the unit's effect chains out (`menu-items.ts:326`; `PresetService.ts:435-441`) | **Nothing in the project changes.** `encode` collects the unit and its dependencies (`graph.dependenciesOf`), without tracks unless asked for and without ephemeral boxes and aux sends (`PresetEncoder.ts:23-32`; `studio/adapters/src/transfer/TransferUtils.ts:44-46`), copies them under new UUIDs into an empty project skeleton (`PresetEncoder.ts:18`, `:39-41`; `TransferUtils.ts:211-220`) and returns the header plus that graph (`:44`). `save` writes the file and replaces the preset's entry in the index (`PresetStorage.ts:61-72`) |
| **Apply to an existing device** | `PresetService.applyPresetTo(adapter, entry)` (`PresetService.ts:178-257`), from the preset list in the device's header (`app/src/ui/devices/DeviceEditor.tsx:203`). For an instrument preset it is one `editing.modify` around `PresetDecoder.replaceAudioUnit(bytes, audioUnitBox, {keepMIDIEffects: true, keepAudioEffects: true, keepTimeline: true})` (`PresetService.ts:206-216`; `PresetDecoder.ts:133-248`) | The device's adapter and the preset's index entry. The bytes are read from OPFS, or downloaded for a stock preset (`PresetApplication.ts:8-19`) | **It replaces the device; it does not write into it.** The preset is decoded into a scratch graph (`PresetDecoder.ts:139-147`), and one whose capture type differs from the unit's is refused (`:155-159`). The unit's instrument box is **deleted** (`:168`); `delete` also removes the boxes the graph lists as its dependencies and detaches the pointers at it (`lib/box/src/box.ts:185-196`). The unit box stays: the preset's unit is mapped onto its UUID (`:212-216`). Every other box of the preset is created anew under a new UUID, all its fields read in one call (`:218`, `:237-244`); only sample files, soundfont files, modulators and grooves keep their UUID, and are shared when the project already has them (`:210-211`, `:220-227`). With the three `keep` options the unit's own effects and tracks stay and the preset's are dropped (`:160-162`, `:170-188`, `:198`). One undo step (§3.2) |
| **Apply as a new track** | `PresetService.activatePreset(entry)` (`PresetService.ts:759-778`; called at `app/src/ui/spotlight/SpotlightCreate.ts:69`), which for an instrument preset calls `PresetApplication.createNewAudioUnitFromInstrument(service, uuid, deviceKey, source, insertion)` (`PresetApplication.ts:43-61`) | The preset's UUID and device key, and where to insert: by default after the unit being edited (`:47`) | One `editing.modify`: `project.api.createInstrumentAt(factory, insertion)` makes a new unit with a default device of that type, then the same `replaceAudioUnit` swaps that device for the preset's (`:51-55`). A rack preset (category `audio-unit`) goes through `project.api.importAudioUnitsAt` instead, where `PresetDecoder.decode` copies whole units into the project (`PresetApplication.ts:27-41`; `studio/core/src/project/ProjectApi.ts:231-238`; `PresetDecoder.ts:41-117`) |

So no path writes a preset's values into a device that exists: every apply
creates boxes, and applying to a device deletes it first.

### B.13 Typical workflow with the recorded dialog texts (former §2)

#### 2. Typical Workflow

From a clean checkout to a matched patch, as built on `impl/device-per-match`.
Terms such as *device*, *box* and *bundle* are defined in §3.

```bash
### 1. One-time setup (README.md:14-16)
git lfs pull                       # the model's four .onnx files, ~203 MB
rustup target add wasm32-unknown-unknown
rustup toolchain install nightly --profile minimal \
  --component rust-src --target wasm32-unknown-unknown

### 2. Build the plugin with Surge's editor (surge-xt-webclap/build.sh:91)
surge-xt-webclap/build.sh
### → sm/plugin-ui/surge-xt-1.3.4.wclap.tgz   263 MB, git-ignored
###   sm/plugin-ui/surge-xt-1.3.4.wclap.json  its digest file (§8.3)
### Required: a missing bundle is an error, not a fallback (§6.2).

### 3. Build openDAW's packages, start the dev server (README.md:17-18)
cd opendaw && npm install && npm run build
npm run dev:studio
### → http://localhost:8080 with the COOP/COEP headers the audio engine
###   needs (app/vite.config.ts:61-71). After editing packages/studio/ or
###   crates/, rerun `npm run build`; only the app hot-reloads.
```

Then, in the browser. The headed check clicks through these same steps
(`dpm:e2e/opendaw/sound-match.mjs`):

| #   | The user does | The user sees |
| --- | ------------- | ------------- |
| 1   | Opens `http://localhost:8080`, clicks `New Project`, adds an instrument and picks `WebCLAP` | A new track holding an empty plugin device with a `Load Plugin` button |
| 2   | On the device: `Load Plugin > Surge XT 1.3.4 (Sound Match)` | "Loading…" on the device while the archive is fetched and stored, then the vendor, "Surge Synth Team", and a `Sound Match` button. On failure: "Failed: …" on the device and a notification |
| 3   | Arms the track, opens the on-screen keyboard (Ctrl+K) and presses A | Surge plays a C with the base preset, the patch the model predicts over (§7.1) |
| 4   | Clicks `Sound Match` and picks one of three entries, then a target sound | "Match an audio file... (200 steps, as on synth.tinaudio.com)", "Match an audio file... (fast, 20 steps)", "Match with options... (source, target, guidance, steps, seed)". The last opens the options dialog (§8.7) |
| 5   | Waits, or clicks `Cancel` | A **modal** progress dialog "Sound Match": "Loading the model…", "Downloading velocity.onnx: …" (first match of a page session), "Sampling 7/20", "Rendering predicted Surge preset", then "Loading the matched device…". Audio keeps running; the rest of the studio cannot be clicked (§8.6) |
| 6   | Reads the result, clicks `Ok` | A new track directly under the source's: a Surge XT named "Match reference", armed, shown in the device panel. The dialog reads "Created Match reference on a new track from reference.wav, with all 89 predicted parameters (200 steps, wasm, 138.7 s, device ready in 0.1 s). The model plays it as MIDI note 67 from 0.23 s to 2.34 s. The new track is armed, the source device is unchanged." On an error: "Sound Match failed: …" and no new track |
| 7   | Presses A again | The key plays the matched patch, on the new device alone. The source device is as it was; arming its track plays the old sound again. One undo removes the new track. The predicted note is shown in step 6 only |

Code: `WclapDeviceEditor.tsx:250-305`, `:451-454`, `:547`;
`dpm:app/src/ui/devices/audio-effects/WclapDeviceEditor.tsx:274-317`;
`worker.mjs:38`, `:93`, `:196`, `:212`; `app/src/ui/components/dialogs.tsx:262`.

**Automated check.** `e2e/opendaw/run.sh`, with the dev server running, clicks
through the same steps and asserts them (§6.5).

**Deployed build.** Not defined. Nothing in this repository builds or hosts the
studio with the 263 MB bundle, which unpacks to 411.9 MB (§10 Q7).

### B.14 Stages build, load, match and apply, with their measured rows (former §6.1 to §6.4)

#### 6. Stage Definitions

##### 6.1 Build the plugin bundle

| Property | Value |
| -------- | ----- |
| **Command** | `surge-xt-webclap/build.sh` |
| **Input** | Pinned commits of Surge, open-webclap, JUCE, CLAP, ghc-filesystem, simde (`build.sh:18-26`); `port/`; `patches/surge-1.3.4-webclap.patch` |
| **Output** | `sm/plugin-ui/surge-xt-1.3.4.wclap.tgz` (`build.sh:91`) and its digest file `surge-xt-1.3.4.wclap.json` (`impl:surge-xt-webclap/build.sh:92-97`; §8.3) |
| **Compute** | CPU; network on first run (clones and emsdk install) |
| **Contract** | Engine source is exactly Surge `f7b97c68`; the script fails if the tag resolves elsewhere (`build.sh:76`) |
| **Fails when** | The tag resolves to another commit; no CLAP id is found in `port/dsp_main.cpp` (`impl:build.sh:93-94`). **Not handled:** the archive is copied before the digest is written, so an interrupted build leaves a new archive beside the previous digest (§9) |

`surge-xt-wclap/build.sh` is not part of this pipeline, and the render engine
in `sm/engine/` is never built here.

##### 6.2 Load the device

| Property | Value |
| -------- | ----- |
| **Trigger** | Device menu `Load Plugin > Surge XT 1.3.4 (Sound Match)`, selectable only on a device with no parameter boxes (`dpm:app/src/ui/devices/audio-effects/WclapDeviceEditor.tsx:463-467`) |
| **Input** | The bundle archive; `sm/model/preset.fxp` |
| **Output** | Bundle in OPFS, and **a device at the base preset**: one `editing.modify` sets `url`, `clap-id`, `plugin-state` and the label (`impl:WclapDeviceEditor.tsx:251-266`); the plugin loads the state and reports, and the boxes are created holding the preset's values (M9) |
| **Compute** | Main thread: fetch, SHA-256, OPFS write. Worklet: instantiate, `state.load` |
| **Contract** | The fetch is skipped when the bundle is already stored: the digest file's hash is converted to the storage id (§3.8) and looked up (`impl:app/src/service/SurgeSoundMatch.ts:100-113`). After a download the archive's SHA-256 is compared with the digest (`:115`). "a later load fetches the digest only, not the 263 MB bundle" (`plugin-identity`) |
| **Fails when** | The digest file is missing, malformed or names another CLAP id; the download does not match it; a fetch fails; the OPFS write rejects. Each shows "Failed: …" on the device plus a notification (`impl:WclapDeviceEditor.tsx:267-272`). **Not detected:** a stored copy is trusted without re-hashing (§8.3) |

This is the mechanism a match uses (§6.4), with the base preset in place of the
predicted patch. The entry is disabled on a device that has parameter boxes
because state loaded there leaves the boxes where they were (M10), and the
boxes then win when the project is reopened (M1). There is no in-place reset; a
second device at the base preset is a new WebCLAP instrument and the same
click.

##### 6.3 Run a match

| Property | Value |
| -------- | ----- |
| **Trigger** | The device's `Sound Match` button and its three menu entries (§2, step 4). The button is shown only on an instrument device whose `clap-id` equals `com.tinaudio.surge-xt-134` (`impl:WclapDeviceEditor.tsx:673`; D6) |
| **Command** | `SurgeSoundMatch.run(settings, progress, signal)` (`dpm:app/src/service/SurgeSoundMatch.ts:202-244`) |
| **Input** | Source audio; target controls (the source, a second sound, or a drawn note); control groups; mode; two guidance weights; steps; seed; backend (§8.7) |
| **Output** | `record`: 89 `{id, name, value}`, note pitch and start/end, FXP bytes, timings (§8.5) |
| **Compute** | Dedicated Worker. Velocity network: 4 evaluations per step (`sm/rk4.mjs:22-25`). Recorded durations in §6.5 |
| **Contract** | Defaults equal the demo's: seed 17, both guidances 2, all three groups, mode `both`, 200 steps (`SurgeSoundMatch.ts:59-69`). One run at a time (`:149`). Model files are SHA-256-verified against the manifest before use (`worker.mjs:80-88`). The preconditions of §6.4 are checked before the run starts, so a match that could not be applied does not run for minutes first (`dpm:WclapDeviceEditor.tsx:276-280`). The run is cancellable (§8.6) |
| **Fails when** | See the phases below. Every failure reaches the user as "Sound Match failed: …" (§9) |

| Phase | Where | What it does | Fails when |
| ----- | ----- | ------------ | ---------- |
| Acquire the target | Main thread, before `run` | The picker returns a `File`, read with `arrayBuffer()`. It offers `.wav`, `.mp3`, `.flac`, `.ogg`, `.m4a`, `.aif`, `.aiff` | The read rejects. The options dialog shows the reason (`SoundMatchDialog.tsx:133-136`); the two quick entries leave it unreported (reporting it is **Proposed**; plan §1 row 25) |
| Load the model | Worker, first match of a page session | Fetches the manifest, the four graphs (~203 MB) and the preset; checks each SHA-256; creates the sessions (`worker.mjs:14-50`, `:80-88`) | HTTP error; no bytes for 60 s; digest mismatch, likeliest from files that are still Git LFS pointers; manifest shape (`worker.mjs:59-71`); the worker script or an import does not load (§8.6) |
| Decode and fit | Main thread | `decodeStereo` renders the file into a 2-channel, 44.1 kHz, 176400-frame offline context, then clamps to [-1, 1] (`sm/surge/audio.mjs:72-89`) | `decodeAudioData` rejects a file the browser cannot decode or an empty one. Whether Chromium decodes every offered extension was not tested |
| Sample and render | Worker | Mel, controls, conditioning, RK4 over the velocity graph, decode, render in `sm/engine/`, FXP | "invalid audio contract" (`worker.mjs:139-145`); steps or noise out of contract (`:147-152`); "invalid authored sketch range" (`author.mjs:4-13`); a WebGPU failure, which under `auto` starts a second run (§5); the worker dies (§8.6) |
| Validate the patch | Main thread | `Uint8Array.from(record.fxp)`, `validateFxp`, cut the 60-byte header (`dpm:SurgeSoundMatch.ts:234-239`) | The FXP is not in the format of §8.2 |

##### 6.4 Apply the result: create the matched device

**A match creates a new WCLAP instrument device on a new track and sets three
fields on it in one `editing.modify`: `url`, `clap-id` and `plugin-state`, the
worker's FXP. It writes no parameter value and writes into no existing
device.** D4 has the reasons; §7.2 has what the host then does on its own.

This is what openDAW itself does when it imports a CLAP plugin from a
DAWproject file: `DawProjectImporter.createClap` creates the box with
`InstrumentFactories.Wclap.create` and sets `url`, `clapId` and `pluginState`
in the same setup (`studio/core/src/dawproject/DawProjectImporter.ts:351-360`;
the state only when the file's plugin id matches, `:355`). A preset load does
the same generically: each box is created and all its fields read in one
call (`studio/adapters/src/preset/PresetDecoder.ts:243`, `:349-350`). The
plain catalogue path sets only `url` and `clapId`
(`app/src/ui/browse/DeviceCatalog.ts:287-291`), so a match is the
state-carrying variant of an existing operation.

| Property | Value |
| -------- | ----- |
| **Command** | `SurgeSoundMatch.apply(project, source, result, name, signal)`, asynchronous: it resolves when the new plugin has reported `ready` (`dpm:app/src/service/SurgeSoundMatch.ts:260-318`) |
| **Input** | `result.state`: `record.fxp` without its 60-byte header (§8.2). The source device, read for its `url`, its `clap-id` and the position of its audio unit. The target's file name. An abort signal (§8.6) |
| **Output** | One undo step: a new audio unit holding one empty note track and one `WclapInstrumentBox`. Then, outside the history, that device's parameter boxes, created from the plugin's report. No other box of the project is written. Measured: `{"WclapParameterBox":775,"CaptureMidiBox":1,"AudioUnitBox":1,"WclapInstrumentBox":1,"TrackBox":1}` (`matched-device`) |
| **Compute** | Main thread: one transaction. Worklet: a second instance of the plugin, from the module the bridge already compiled for that `url` (`wclap-bridge.ts:507-518`). Ready in about 0.1 s (M12) |
| **Contract** | The steps below. The studio writes no parameter value, resolves no name and reads no table. `record.patch.parameters` is not an input: the 89 predictions reach the device inside the FXP |
| **Preconditions** | `blocked(source)` (`dpm:SurgeSoundMatch.ts:247-252`), checked before `run` and again in `apply`, because minutes pass between the two: the source device is still attached, its `clap-id` equals `ClapId`, and its `url` is not empty. The source plugin's status and its parameter boxes are not preconditions: nothing is written to them |
| **Fails when** | A precondition fails; the new plugin's status becomes `failed`; it rejects the state; it is not `ready` after 30 s; the match is cancelled while it loads. In each case the checkpoint is rolled back and no device remains |

The steps:

1. **Checkpoint.** `editing.checkpoint()` (§3.2). Everything from here on
   commits as one undo step or is rolled back.
2. **One `editing.modify`.** A new instrument unit is created directly after
   the source device's unit, in the same group: `api.createInstrumentAt(
   InstrumentFactories.Wclap, api.insertionAfter(sourceUnit))`
   (`studio/core/src/project/ProjectApi.ts:207-229`;
   `studio/adapters/src/factories/InstrumentFactories.ts:124-141`). That makes
   the audio unit, its capture, one note track with no regions and the device
   box (`ProjectApi.ts:165-185`). The device box is given the source device's
   `url`, the `clap-id`, `plugin-state` = `result.state`, and a label: "Match "
   and the target's file name without its extension, made unique among the
   project's instrument names (`dpm:SurgeSoundMatch.ts:254-255`, `:274-282`).
   The order of the three fields inside the transaction does not matter
   (§7.2, step 3).
3. **The engine starts a new plugin instance** and loads the state during
   instantiation, before the parameters are read (§7.2, steps 1 to 5).
4. **Boxes.** `reconcile` finds no box on the device and creates one per
   reported parameter, holding the reported value (§7.2, step 6).
5. **Ready.** `apply` listens with `engine.subscribeWclapStatus(uuid, …)`
   (`studio/core/src/EngineWorklet.ts:465`). On `ready` with parameter boxes
   present it commits the checkpoint, arms the new unit and resolves; checking
   for the boxes removes a dependence on the order in which the parameter list
   and the status arrive. It rolls the checkpoint back and rejects on status
   `failed`, on a status message ending "rejected its saved state"
   (`wclap-bridge.ts:481`), on the abort signal, and after 30 s without
   `ready` (`dpm:SurgeSoundMatch.ts:284-316`).

Three decisions the steps contain:

| Decision | What | Why | Cost | Measured |
| -------- | ---- | --- | ---- | -------- |
| **Readiness** | `apply` cannot return finished: the bridge sends `ready` only after the plugin has been instantiated and its parameters published (`wclap-bridge.ts:419-427`). The caller waits on that status, with boxes present. The progress dialog stays open and reads "Loading the matched device…"; Cancel keeps working | The new track appears as soon as step 2 commits and disappears again on a rollback. A failure after the state write is not data loss, since nothing that existed was written | An asynchronous `apply` with a rollback path. The 30 s limit is three hundred times the measured time and was not tuned | "loading status 49 ms, parameter report 53 ms, ready status 100 ms, apply resolved 102 ms"; "a match cancelled while its device loads leaves no device and no redo step" (`matched-device`) |
| **Placement** | A new track directly after the source device's, in the same group, selected and shown in the device panel as any new instrument is (`ProjectApi.ts:183`, `:225-227`) | Not the same track: an audio unit's `input` accepts one instrument (`exclusive: true`, `studio/forge-boxes/src/schema/std/AudioUnitBox.ts:36-40`), so that would mean replacing the device there, the overwrite this design exists to avoid. Not the user's choice: that would put a question between a wait of minutes and its result, about something a drag changes afterwards. Adjacent is where a comparison wants it | Two tracks where there was one | "source unit 0, new unit 1"; after ten matches from one source the newest is at position 1 (`matched-device`, `accumulation`) |
| **Which device sounds** | Nothing is muted or soloed, and the user still hears one device at a time. The arrangement keeps playing the source: the new unit's note track has no regions (`ProjectApi.ts:177-182`) and the match copies none. Live input plays the new device: notes from the keyboard or a MIDI device reach armed units (`studio/core/src/capture/CaptureMidi.ts:80-90`), and on `ready` the match arms the new unit exclusively, disarming every other, as a plain click on its arm button does (`studio/core/src/capture/CaptureDevices.ts:55-63`). Comparing is one click on the other track's arm button | Muting the source was rejected: `mute` is an automatable parameter of the audio unit (`AudioUnitBox.ts:22`), so setting it is a write into the existing track, and it would silence regions the project was playing. Soloing the new device was rejected because solo silences the rest of the project (`AudioUnitBox.ts:23`) | Disarming the other units is a change outside the new unit. Arming is not part of the undo history (`studio/core/src/capture/Capture.ts:61-71`), so after a match is undone no unit is armed. The arrangement does not play the match until the user moves or copies regions to its track | "the new unit is armed and the source is disarmed (it was armed before); nothing is muted or soloed"; with the source armed instead the key plays the source, sounding as before; with both armed both are audible; "OBSERVED: after the undo no unit is armed (arming is outside the history)" (`sound-match`, `matched-device`, `undo`) |

`run` hands `apply` a `Result` (`dpm:app/src/service/SurgeSoundMatch.ts:34-46`):
`state` (the FXP minus its header), `parameters` (the 89 predictions, shown
and tested, not written), `pitch`, `noteStart`, `noteEnd`, `backend` and
`seconds`. `apply` resolves with the created device and its load time.

### B.15 Persistence and worker messages (former §8.4, §8.5)

##### 8.4 What persists in the project file

| Persisted | Not persisted |
| --------- | ------------- |
| Each device box: `url`, `clap-id`, `plugin-state` bytes. A match adds one device | The bundle archive (it lives in OPFS) |
| Every parameter box, 775 per device: label, id, value, range | Match settings, the target audio, the predicted note |
| Automation and MIDI-learn pointers to parameter values | The model and worker state |

The project file is the encoded box graph (`Project.ts:586`). Exporting a
project bundle adds every `opfs:` archive referenced by a WCLAP box, and
importing restores them after re-checking the hash
(`studio/core/src/project/ProjectBundle.ts:38-54`, `:126-132`). A bare project
file opened on a machine without the bundle cannot load the plugin.

A matched device's `plugin-state` is neither frozen nor kept current: the
plugin's own re-serialization replaces the bytes when it reports its state
dirty, and a value the host writes does not make it re-save (§3.7), so after a
knob move the saved bytes describe the patch as it was. On reopen the boxes win
over the bytes (M1), which is why this has shown no consequence. The options
dialog's last choices are not in the project (§8.7).

##### 8.5 Worker messages

The studio and the inference worker exchange plain objects over `postMessage`.
The worker's side is fixed (D3); the studio codes against it.

```js
// main → worker (SurgeSoundMatch.ts:133, :162-166)
{ type: "load", modelId: null }   // null selects ../model/ (worker.mjs:55)

{ type: "run",
  content,        // Float32Array(352800): source audio, left then right
  sketchAudio,    // Float32Array(352800): target audio; zeros for a drawn note
  noise,          // Float32Array(92) = gaussianNoise(seed, encodedWidth)
  steps,          // integer, 1..20000 (worker.mjs:148-150)
  mode,           // "both" | "mel_only" | "sketch_only" | "unconditional"
  contentCfg,     // guidance weight, content branch; default 2
  sketchCfg,      // guidance weight, sketch branch; default 2
  sketchGroups,   // any of ["loudness", "centroid", "pitch"]
  neuralBackend,  // "wasm" | "webgpu" (worker.mjs:108-109)
  authored }      // null, or { pitch, start, end, loudness, centroid }

// worker → main (worker.mjs:269-282)
{ type: "ready",    manifest }   // answer to "load"; the parsed manifest
{ type: "progress", message }    // any number
{ type: "complete", record }     // answer to "run"
{ type: "error",    message }    // any throw; answers "load" or "run"
```

The seed never crosses: the studio turns it into `noise`. Both audio arrays
must be finite and exactly `2 × frames` long (`worker.mjs:139-145`); they are
copied, not transferred. A `run` before a successful `load` is answered with
"model is not ready". Messages carry no request id; the studio allows one run
at a time. An `error` reply carries `error.message` of whatever was thrown
(`worker.mjs:280`), which is `undefined` for a thrown non-`Error`; the user
then reads "Sound Match failed: Error". And messages are the worker's only
channel: one whose script or import failed to load, or that was killed, sends
nothing, so the studio also listens for its `error` and `messageerror` events
(§8.6).

Of the record's 27 fields (`worker.mjs:238-266`) this design reads or tests
against `patch` (§7.1), `fxp` (a plain `Array` of byte values, §8.2), `audio`
(the worker's own render), `neuralBackend`, `neuralInferenceMs`,
`checkpointSha256` and `engineCommit`.

### B.16 Match options (former §8.7)

##### 8.7 Match options

"Match with options…" opens a dialog whose fields become the `Settings` passed
to `run` (`app/src/ui/devices/audio-effects/SoundMatchDialog.tsx`, the same
file on all three branches; line numbers below are its). The two quick menu
entries bypass it and use `demoSettings`.

| Field | Type and range | Default | Validated where |
| ----- | -------------- | ------- | --------------- |
| Source sound | An audio file | None; required | Dialog, on `Match` (`:110`): "Choose a source sound." |
| Target controls | `source`, `audio` or `contour` | `source` | Radio group |
| Target sound | An audio file; only for `audio` | None; required for `audio` | Dialog, on `Match` (`:112`): "Choose a target sound." |
| Contour pitch | Integer 0–127 (`:81`) | 60 | Clamped and rounded on entry (`:67-70`); worker (`sm/surge/author.mjs:2-3`) |
| Contour start, end | Seconds, 0–4, step 0.125 (`:82-83`) | 0 and 2 | Each clamped on entry. `end > start` in the dialog is **Proposed**; today the worker rejects it with "invalid authored sketch range" (`author.mjs:4-13`), after the model has loaded |
| Contour loudness, centroid | −1 to 1, step 0.05 (`:84-85`) | −0.5 and 0 | Clamped on entry; worker (`author.mjs:9-10`) |
| Control signals | Any subset of `loudness`, `centroid`, `pitch` (`:157-162`) | All three | **Not validated: all three can be unticked** (`:101`) |
| Conditioning | `both`, `mel_only`, `sketch_only`, `unconditional` (`:167-174`) | `both` | Radio group |
| Source guidance, target guidance | 0–200, step 0.1 (`:175-176`) | 2 and 2 | Clamped on entry |
| Steps | Integer 1–20000 (`:177`) | 200 | Clamped and rounded on entry; worker (`worker.mjs:147-150`) |
| Seed | Integer 0–4294967295 (`:178`) | 17 | Clamped and rounded on entry |
| Backend | `auto`, `wasm`, `webgpu` (`:179-185`) | `auto` | Radio group |

- **Range errors are corrected, not reported.** A number outside its range is
  clamped; the user sees the value change and no message.
- **Two ranges are wider than the model's.** The contour's pitch accepts 0–127
  while the model's `pitch` entry is 48–72, and the control signals can all be
  switched off; what the model then does was not run (§10 Q21).
- **The dialog remembers.** The last choices, including the two `File` handles,
  are kept in a module-level object (`:25-37`) for the page session, shared by
  every device and project in the tab, and written on `Match` before the files
  are validated (`:131-133`).
