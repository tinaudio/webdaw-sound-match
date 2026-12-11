# The ONNX inference path for Sound Match: measurements and code-reading record

> **What this is**: every measurement, experiment, quoted assertion, provenance
> record and line-level code citation that the design document
> `onnx-inference.md` (not in this repository) carried before it was
> rewritten on 2026-12-09. The design document now states targets and check
> names; the recorded values live here.
> **Source**: Part B is the design document at commit `23b66eb8` on
> `feat/surge-ui-sound-match`, copied verbatim and whole. Nothing in it was
> re-measured or edited for this file.
> **Handles**: `D1` to `D18` (decisions), `G1` to `G10` (goals), `Q1` to `Q41`
> (questions), `R1` to `R17` (risks), `L1` to `L4` (parity layers), `B.1` to
> `B.10` (experiments) and the `E` source keys are defined in Part B. In Part B
> a `§N` reference points into the design document **as it was at that
> commit**, not into the current one; Part B keeps the old section numbers in
> its headings so those references resolve inside this file. The proposals in
> Part B (its §5.5 arms, §7.5, §9.4, §9.5, §10, D15, D16, §15.7, §15.8) are
> also kept, on their own, in
> `onnx-contributor-path.md` (not in this repository).

______________________________________________________________________

## Part A. How these results relate to the design as it now stands

Part B describes a worker copied from the synth.tinaudio.com site that renders
its prediction through a C host and a headless Surge build. The design now has
the worker as this repository's code, rendering through openDAW's CLAP bridge
with the Surge binary that plays on the track.

| Result in Part B | Under the current design |
| ---------------- | ------------------------ |
| Export cleanliness, the graph inventory, the re-export comparisons (§7, Appendix A, B.3, B.5) | Still apply: the four graphs are unchanged |
| Parity layers L1 to L2p, against PyTorch (§8) | Still apply: field, sampler and decode are unchanged |
| L3, the studio against the site's published record: max abs error 0 over 89 parameters at 200 steps with RK4 (§1, §8) | Still applies to the 89 parameters and the note. It no longer extends to the rendered audio or the mel error: the renderer is a different binary from the site's |
| The sampler comparison, Euler against RK4 (§5.5) | Still applies; the bundle names `euler` at 200 steps |
| Host-side guidance, 1.95 times less time at the defaults (B.8) | Still applies to the graphs; not adopted in the worker |
| The event path through the C host: `ss_push_param`, `ss_push_note`, the read-back, the 1024-event queue, the 32-frame block (§5.7) | Superseded. The bridge takes `host_wclap_param` and `host_wclap_note`, writes events at offset 0 of a process call, sends 128 parameter events per call and has no read-back |
| A note in the first block against the same note after one settling block: RMS 0.00522 against 0.00601 (§5.7) | Measured on the old host. It is the reason the design now makes a settling call before the clip; not re-measured under the bridge |
| D8 "reuse the site's worker unchanged", D10 "one WASM thread", D13 "the FXP is dropped", "no cancel on this branch", "a second match is rejected" | Stale. The worker is ours; the default is `min(4, ceil(cores / 2))` threads; the patch leaves the worker as the plugin's state bytes; cancel, a serial queue and worker-death handling exist |
| "The WebGPU path has never produced a recorded result" (§6.2) | Stale. WebGPU was measured afterwards: within 3.1e-6 of single-threaded WASM at 200 steps, on one adapter and one sound (recorded in [sound-match-measurements.md](sound-match-measurements.md), question Q8) |
| Thread counts: 1, 2 and 4 threads bit-identical to the published record, 8 faster but different in the last bits | Recorded in [sound-match-measurements.md](sound-match-measurements.md) (its §6.5); the basis of the default thread count |
| Provenance of the shipped graphs and of the site (§1, §9, B.5, B.6) | Unchanged facts about the model files. The site sources copied under `sound-match/` have since been edited, so "byte-identical to the site" holds for the model files only |

### Facts established after that commit, by reading and not by running

- **The parameter ids the model emits are CLAP parameter ids.** The manifest
  gains `clapId` beside `id` on each synth parameter; the decode stage emits
  `clapId`. Part B's "CLAP `id`" in the manifest is the SurgePy parameter
  number, which only the old headless build understood.
- **The bridge fixes three note fields.** `host_wclap_note(handle, on, key,
  velocity)` carries the type, key and velocity; the bridge writes channel 0,
  port 0 and note id -1. CLAP's `events.h` defines those as valid values, and
  the editor build's wrapper ignores note id and port. So Part B's rule "the
  host supplies no field of a note event" is replaced by a load check that the
  bundle declares exactly those three values.
- **Both event lists are of unrestricted size in the contract.** Part B's
  capacity of 1024 belonged to the old host's queue.

______________________________________________________________________

## Part B. The design document at `23b66eb8`, verbatim

### Design Doc: The ONNX Inference Path for Sound Match

> **Status**: Draft
> **Created**: 2026-12-09
> **Last Updated**: 2026-12-08
> **Tracking**: Plane FUTURE-20 (`README.md:4`)
> **Revisions**: seven passes on 2026-12-08 built this document up. Revision 8
> (same day) cut it to half its length and changed no technical claim, no
> section number and no `D`, `G`, `Q` or `R` handle. Revision 9 (same day):
> the three stages of §5.0, Euler as the bundle's sampler (§5.5), Q39 closed.
> Revision 10 (2026-12-09): brought in line with `impl/clap-event-contract`,
> where the note half of the contract, its guards and cancellation are built
> (§5.7, §6.4, §13); Q41 opened.
> **Sibling**: [opendaw-integration.md](opendaw-integration.md) covers hosting
> Surge XT and applying a predicted patch. This document covers how audio
> becomes that prediction, starting at the PyTorch model.
> **Repository**: measured in a private design repository, where `opendaw/` is a
> vendored copy of openDAW at `f53850a` (`README.md:8`). This file is a copy from
> its commit `289798d1`; in `tinaudio/webdaw-sound-match` openDAW is at the root,
> so drop the `opendaw/` prefix.

> **Citation prefixes.** Paths without a prefix are relative to that repository's root
> on `feat/surge-ui-sound-match`.
>
> | Prefix | Means |
> | --- | --- |
> | `app/`, `lib/`, `sm/` | `opendaw/packages/app/studio/`, `opendaw/packages/lib/`, `app/public/sound-match/` |
> | `worker.mjs`, `SurgeSoundMatch.ts` | Only `sm/surge/worker.mjs` and `app/src/service/SurgeSoundMatch.ts` |
> | `impl:` | that repository's branch `impl/sound-match-design` (commit `a87b11f3`) |
> | `impl@27e2e8db:` | This repository's branch `impl/clap-event-contract` at `27e2e8db`, where the three stages of §5.0, the two event lists and cancellation are built. `sm/`, `worker.mjs`, `SurgeSoundMatch.ts`, `WclapDeviceEditor.tsx` and `e2e/` after it are that branch's files, and `host.c` is its `surge-xt-wclap/engine-host/host.c` |
> | `ss:` | **Public** `tinaudio/synth-setter` at `8d8bbc6a` (2026-11-14): the two-graph exporter, the public browser tool, the safetensors house pattern |
> | `ssp:` | **Private**: the full synth-setter repository's private fork, at `af62302e` (2026-11-10) unless written `ssp@<commit>:`. **The code that exported and built what is shipped and deployed** (§1) |
> | `ss:pkg/`, `ssp:pkg/` | `src/synth_setter/` in each. The two are different trees: a line number in one is not a line number in the other |
> | `ssp@a613b5e0:`, `ssp@7f042ba7:` | Heads of two ablation branches (2026-11-07 and 2026-11-08). Both left the poster line at `43c7cd58` (2026-09-10) |
> | `wasm.patch` | `surge-xt-wclap/patches/surge-xt-1.3.4-wasm.patch`, the CLAP/WASM host patch. Its SHA-256 `12c0625a…` is the `wasmBackportSha256` the engine records (`sm/engine/manifest.json:9`), so its lines are the source of the engine binary in `sm/engine/` |
> | `clap:` | The CLAP 1.2.10 C headers (`clap:version.h:23-25`), in the git-ignored checkout `surge-xt-webclap/.build/open-webclap/external/clap/include/clap/`, pinned by `surge-xt-webclap/build.sh:19` |
>
> For every file cited under `ssp:pkg/models/`, `af62302e` and `d338665d` hold
> the same blob, so a line cited at one is the same line at the other. The
> private repository was only read; this document quotes it in short excerpts.

> **Evidence, stated once.** A claim followed by `path:line` was read at that
> line. A reference to Appendix B (`B.1` to `B.10`) marks a number measured for
> this document on 2026-12-08; the conditions and scripts are there, not in
> the body. "Appendix A" marks a fact read out of the shipped `.onnx` files.
> `E`-keys are public sources outside these repositories, listed in Appendix C,
> which says for each whether it was read or taken from a research report.
> Comparisons with the live site, `https://synth.tinaudio.com/`, are by SHA-256
> on 2026-12-08 (B.6). Results cited from `impl:` and `impl@27e2e8db:` are those
> branches' tests and recorded runs, not re-run. Web-platform terms in §2 are
> defined without citation. Reasoning the
> repositories do not record is marked "inferred". Anything tagged **Proposed**
> is not built.

______________________________________________________________________

##### Index

| § | Section | What it covers |
| --- | --- | --- |
| 1 | [Context](#1-context) | The model, what runs it, which code exported and deployed it, nine findings |
| 2 | [Browser Inference Primer](#2-browser-inference-primer) | onnxruntime-web, execution providers, Workers, isolation, fetching |
| 3 | [Typical Workflow](#3-typical-workflow) | Export, verify, hand off, run, check: real commands |
| 4 | [Goals, Non-Goals & Success Metrics](#4-goals-non-goals--success-metrics) | Ten goals, the metric table, current status |
| 5 | [The Model Contract](#5-the-model-contract) | **The contract first (§5.0)**: audio in, a parameter-event list and a note-event list out, plain values, timing, the 1024-event limit. Then one model's internals: graphs, vector and decode, note constants, group mask, sampler. Then the event path |
| 6 | [The Runtime](#6-the-runtime) | The worker, backend and threads, model delivery; cancellation and worker-failure handling as openDAW does them, with three deviations |
| 7 | [Exportability](#7-exportability) | What "clean" means, verified on the private exporter; the six reformulations; what would break it; export by declaration and the contract gate (**Proposed**) |
| 8 | [Parity](#8-parity) | Seven layers of checking and the gap that remains |
| 9 | [The Handoff](#9-the-handoff) | Build pipeline, artefacts, pins, manifests, drift; the safetensors record (**Proposed**); sequencing |
| 10 | [The Contributor's Path](#10-the-contributors-path) | **Proposed**: how a person outside the team ships a different architecture against the fixed contract; what exists today at each step; the manifest schema; acceptance and stretch |
| 11 | [Failure Modes](#11-failure-modes) | One table: scenario, consequence, handling |
| 12 | [Open Questions & Risks](#12-open-questions--risks) | Q1–Q41 with impact, status, closing test; R1–R17 |
| 13 | [System Overview](#13-system-overview) | End-to-end diagram, built versus proposed, **where this branch departs from the contract, and what closed the gap**, environment matrix |
| 14 | [Design Decisions](#14-design-decisions) | Rationale only. D1–D18 in six groups; the scope as a contract (D16); two event lists (D18); the Diffusers shape |
| 15 | [Alternatives Considered](#15-alternatives-considered) | Rationale only. Runtime options, in-graph sampling (15.9), adopting an existing sampler runtime (15.10) |
| A–C | [Appendices](#appendix-a-graph-inspection) | Graph inspection; experiments B.1–B.10 with their conditions; external sources |

**How to read it.** §1 to §13 describe the system and are complete on their own;
§14 and §15 hold only the reasons. A part that is not built carries the tag
**Proposed** once, at its head, and is then written in the present tense; §13
lists every such part. Each fact has one home and is cross-referenced from
elsewhere: the contract in §5.0, the vector's counts in §5.3, timings in §1 and
§13, parity numbers in §8, measurement conditions in Appendix B.

______________________________________________________________________

#### 1. Context

Topline goal: a trained PyTorch flow model turns four seconds of audio into a
Surge XT parameter vector inside a browser tab, and the path from checkpoint to
prediction can be checked at every joint.

**The model.** synth-setter's `simple-sketch` checkpoint is a flow-matching
model over the `surge_simple` parameter spec (`sm/model/manifest.json:3`). It is
conditioned on a log-mel spectrogram of a *content* sound (timbre) and on
*sketch controls* extracted from a second sound or drawn by hand: loudness,
spectral centroid and pitch on a 32-frame grid
(`sm/model/manifest.json:1092-1102`). Sampling integrates a learned velocity
field from Gaussian noise at t=0 to a parameter vector at t=1 with classical RK4
and classifier-free guidance
(`ssp:pkg/models/vst_flow_matching_module.py:434-488`, `:337-344`). The output
is 92 numbers (§5.3). What the model owes a synth is not that vector but two
lists of CLAP events (§5.0).

**What runs it today.** A Web Worker, `worker.mjs`, loads four ONNX graphs with
onnxruntime-web 1.29.0 and runs the sampler loop in JavaScript (`worker.mjs:1`,
`:92-97`, `:192-206`). The studio starts it from `SurgeSoundMatch.ts:130` and
talks to it with `postMessage` (`:112-127`). After sampling, the same worker
renders the predicted patch in its own Surge XT engine and returns the audio and
an FXP file (`worker.mjs:213-223`, `:254-255`).

**Where the code came from.** Everything under `sm/` except `plugin/`,
`plugin-ui/` and `model/surge-base-values.json` is a copy of the built
synth.tinaudio.com site: the private fork of synth-setter, its site branch,
commit `af62302e`, directory `build/site`, kept in its original layout because
the worker imports by relative path (`sm/README.md:3-5`). The eleven
site-derived source files compared are byte-identical between `sm/`, the live
site and `ssp@af62302e` (B.6). Of the sampler helpers, `sm/sketch_groups.mjs` is
byte-identical to `ss:pkg/web/sketch_groups.mjs`, and `sm/rk4.mjs` differs from
`ss:pkg/web/rk4.mjs` only in its step cap, 20000 against 1000 (`:14` in each).

**Three revisions are involved, and they should not be confused.**

| What | Revision | How it is known |
| --- | --- | --- |
| The export of the four graphs | A checkout directory named after a work branch, `HEAD` = `d338665d`, **uncommitted changes present**. The like-named branch has `d338665d` three commits below its head | `gitRevision` (`sm/model/manifest.json:1139`); the checkout's absolute path on the export machine, embedded in the graphs' node metadata (B.5) |
| The site sources copied into `sm/` | `af62302e`, head of the site branch, 139 commits after `d338665d` | `sm/README.md:3-5`; byte comparison (B.6) |
| The site as served on 2026-12-08 | The tree of the site branch **with one poster-figure label still present**. Three commits have exactly that content in the files the site ships: `366db0aa` (the commit before that branch's head), `136cc0ca` (head of a second site branch) and `af49e39b` (head of a fix branch, which is `af62302e` plus a commit restoring the label) | All 33 files compared match each of the three; `af62302e` differs in one file, `figures/browser-artifact-path.svg`. The deployment records no revision, so content cannot say which was deployed (B.6) |

For inference the three agree: every file the worker loads is the same in all of
them, and the live `model/manifest.json` is byte-identical to
`sm/model/manifest.json` (B.6). The model files were exported once, after
`d338665d` was committed (2026-11-08 16:19 −0500), and carried forward unchanged
while the site's pages moved on.

**Recorded results.** Two result files, both on the WASM backend
(`docs/results/sound-match-full-2026-12-02.json:7`, `:8`, `:11`;
`docs/results/sound-match-fast-2026-12-02.json:7`, `:8`, `:11`). No file names
its host; §13 has a second host's timings.

| Run    | Steps | Max abs error vs the site's published record | Neural time | Per velocity call |
| ------ | ----- | -------------------------------------------- | ----------- | ----------------- |
| `full` | 200   | 0                                            | 275.16 s    | 343.9 ms          |
| `fast` | 20    | 0.0023829066194593906                        | 27.62 s     | 345.2 ms          |

The last column is derived: neural time divided by `4 × steps` calls, since RK4
evaluates the field four times per step (`sm/rk4.mjs:22-25`). The two agree to
0.4 %, so cost is linear in steps.

##### Nine findings that shape the rest of the document

| # | Finding |
| --- | --- |
| 1 | **The shipped files come from the private exporter, and that can be shown from the files themselves.** The bundle is written by `export_browser_surge_bundle` (`ssp:pkg/tools/export_browser_surge_bundle.py:240-312`), which composes four exports: the two flow graphs, a *stereo* mel frontend and a sketch-extraction graph (§5.1). The public repository has only the flow graphs and a mono frontend (`ss:pkg/models/flow_onnx.py:199-226`, `ss:pkg/models/mel_frontend.py:124`): "two graphs versus four, mono versus stereo" is two repositories, not a discrepancy. The dynamo exporter records on every node the Python stack that produced it, and every recorded frame matches the private tree. What stays unprovable is the *exact* tree, because `gitRevision` ends in `-dirty`. §12 Q1 has the numbers and the boundary. |
| 2 | **The default run multiplies half of its neural compute by zero.** The velocity graph always evaluates four guidance branches; at the default strengths two of the four weights are zero. Calling one branch per non-zero weight gives the same 92 numbers bit for bit in 1.95 times less time (B.8). §5.5; D4. |
| 3 | **"Max abs error 0" is a property of running the same binary on the same decoded samples, not of the model.** The difference between native onnxruntime and the published record is mostly the audio decoder, not the runtime. A port to another runtime needs a tolerance, and so does any change to how audio is decoded; the 20-step figure of 0.00238 is the sampler's discretisation error against a 200-step record. §8 has the numbers. |
| 4 | **An ONNX file's SHA-256 identifies an export run, not a set of weights.** The exporter embeds the absolute path of the exporting checkout in node metadata, so the same code and inputs give a different digest from a different directory: a re-export of `sketch.onnx` here is deterministic run to run, has the same 307 nodes and the same 129 initializers, and is 8,015 bytes shorter than the shipped file with a different digest (B.5). Nothing in the bundle names the weights independently of the export run. The safetensors record fills that gap (**Proposed**, §9.4; D15). |
| 5 | **The exporter cannot export the architectures it is meant to compare.** The joint-sketch ablation arms are a subclass of the flow module, and the exporter on their own branch rejects any class but the base one (`ssp@a613b5e0:pkg/models/flow_onnx.py:148`). With that check removed the export still fails, inside the joint model's own noise draw (B.9). No branch holds both the joint module and the four-graph bundle exporter. §7.5; D16. |
| 6 | **A person outside the team cannot ship a model today, for four separate reasons.** (a) The exporter accepts one class by exact type, in both repositories (`ss:pkg/models/flow_onnx.py:150`, `ssp:pkg/models/flow_onnx.py:207`). (b) The four-graph bundle exporter and the engine build exist only in the private repository (§12 R1, R16); the public one has the two-graph exporter and a bundle tool for a different model family (`ss:pkg/tools/export_browser_fdn_bundle.py:36`, `:147-153`). (c) The training data sits in buckets that need credentials "from a project maintainer" (`ss:docs/getting-started.md:239-240`). (d) The worker hard-codes one model's parameter specs, files and shapes (`worker.mjs:59-79`). There is also no route in: nothing accepts, pins or lists a model from outside. (a) and (d) are the framework's to fix; (c) is an input the contributor consumes and cannot yet read. §10 describes the path that would exist (**Proposed**); G10 is the goal. |
| 7 | **Nobody drives an unknown iterative model from metadata alone, so G10 is scoped by necessity and not for want of ambition.** Every runtime surveyed that takes weights without code dispatches on a key into code it owns; what metadata alone drives is one graph and one forward pass. D16's field survey has the projects and sources. |
| 8 | **All six ablation arms fit one sampler shape, and five of the six are refused today by literals, not by shape.** The arms differ only in the run-once graph: sketch width, group count, and a sketch-noise input for the joint arms. That is data, once the exporter and the worker stop hard-coding one arm's numbers. §5.5. |
| 9 | **There is no maintained browser runtime for diffusion or flow models over ONNX to adopt, and one precedent makes in-graph sampling a real option.** Matcha-TTS, a flow-matching model, traces its whole solver into one graph, which is the "one graph, one call" contract that finding 7 says is the only one driven generically. §15.9, §15.10. |

______________________________________________________________________

#### 2. Browser Inference Primer

For a reader who knows PyTorch and has not shipped a model to a browser. Each
term is defined once.

##### 2.1 ONNX Runtime Web and execution providers

**onnxruntime-web** ("ORT Web") is the JavaScript build of ONNX Runtime: a
JavaScript module plus a WebAssembly binary that contains the operator kernels.
Here it is vendored as three files in `sm/ort/`: the module `ort.webgpu.min.mjs`
and the pair `ort-wasm-simd-threaded.asyncify.{mjs,wasm}`, 25.7 MB of
WebAssembly, version 1.29.0 (`sm/README.md:12`). The worker imports the module
and tells it where the binary lives (`worker.mjs:1`, `:10`).

An **InferenceSession** is one loaded graph, the counterpart of an
`onnxruntime.InferenceSession` in Python. The worker creates one per graph from
bytes it has already downloaded (`worker.mjs:94-96`) and calls
`session.run(feeds)`, which returns a promise of output tensors (`:159`,
`:198`).

An **execution provider** (EP) is the backend that executes a session's
operators. Two matter here:

| EP       | What it is                                                              | Used here for                                              | Citation                |
| -------- | ----------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------- |
| `wasm`   | CPU kernels compiled to WebAssembly, optionally multi-threaded          | All four graphs by default; frontend and sketch always     | `worker.mjs:94-96`, `:159`, `:171`, `:243` |
| `webgpu` | Kernels written as GPU compute shaders, run through the browser's WebGPU API | Conditioning and velocity only, when asked for        | `worker.mjs:116-120`    |

**WebGPU** is the browser API for GPU compute. It needs an *adapter*, the
browser's handle on a GPU; the worker and the studio both test for one before
choosing the EP (`worker.mjs:113-114`, `SurgeSoundMatch.ts:140-146`). The worker
creates its WebGPU sessions with `disable_cpu_ep_fallback`, so a graph with an
operator the GPU EP lacks fails to load instead of silently running that
operator on the CPU (`worker.mjs:117-120`).

##### 2.2 Workers, threads and cross-origin isolation

A **Web Worker** is a second JavaScript thread with its own globals and no
access to the page's DOM; it exchanges messages with the page through
`postMessage`. The page's own thread, the **main thread**, runs the UI, one task
at a time: a 200-step match (§1) run there would freeze the studio for its whole
duration. The studio therefore creates a dedicated module Worker
(`SurgeSoundMatch.ts:130`). The audio engine is a third thread, an AudioWorklet,
and is not involved (`opendaw-integration.md` §3.3).

ORT Web's WASM EP can itself use several threads, set by
`ort.env.wasm.numThreads`. The worker sets it to 1 (`worker.mjs:9`); openDAW's
own inference worker sets it to one less than the core count
(`lib/inference/src/workers/inference.worker.ts:119`).

WASM threads share memory through a **SharedArrayBuffer**, which browsers expose
only to a **cross-origin isolated** page: one served with the response headers
`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy:
require-corp`. openDAW already is one: its dev and preview servers send both
headers (`app/vite.config.ts:67-71`, `:90-94`), and the studio refuses to boot
otherwise (`app/src/main.ts:35`, `:44`). So multi-threaded WASM inference is
available in the studio and unused. Isolation also constrains fetching: a
cross-origin model file must opt in with CORS
(`lib/inference/src/ModelStore.ts:88-94`). The Sound Match files are same-origin
(`SurgeSoundMatch.ts:55`), so the constraint does not bite today.

##### 2.3 How model files are fetched and cached

Two mechanisms exist in this repository, and the Sound Match path uses the
first.

| Mechanism                  | Where bytes come from                             | Integrity                                                   | Persistence                                      | Citation                                              |
| -------------------------- | ------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------- |
| The worker's `bytes()`     | `fetch` of a URL next to the worker, same origin  | SHA-256 of every file against `sm/model/manifest.json`      | None. Bytes live in the worker's memory          | `worker.mjs:14-50`, `:55`, `:80-88`                   |
| openDAW's `ModelStore`     | `fetch` of the URL in a task's `ModelDescriptor`  | SHA-256 against the descriptor on download                  | OPFS, under `inference/models/<task>/<version>/` | `lib/inference/src/ModelStore.ts:19-26`, `:29-52`     |

**OPFS**, the Origin Private File System, is a per-origin disk store the page
can read and write without prompts; `ModelStore` trusts its recorded digest on a
later read instead of re-hashing (`lib/inference/src/ModelStore.ts:60-75`). The
four `.onnx` files total 202,958,480 bytes (`sm/model/manifest.json:1115-1136`).
The worker requests them again in every page session; whether that reaches the
network is up to the browser's HTTP cache, which nothing here configures or
measures (§12 Q9).

##### 2.4 The three places code runs

```
MAIN THREAD (studio UI)         INFERENCE WORKER               STATIC FILES
SurgeSoundMatch.ts              sm/surge/worker.mjs            /sound-match/
┌────────────────────┐          ┌──────────────────────┐       ┌───────────────┐
│decode audio to     │──load───►│fetch + SHA-256       │◄fetch─│model/         │
│2 × 176400 float32  │          │4 InferenceSessions   │       │ manifest.json │
│seed → noise[92]    │◄──ready──│(ORT Web, wasm EP)    │       │ 4 × .onnx     │
│                    │──run────►│frontend → sketch →   │       │ preset.fxp    │
│                    │          │conditioning →        │◄fetch─│ort/           │
│                    │          │sampler loop calls    │       │ ORT Web 1.29  │
│progress dialog     │◄─progress│velocity.run × 4N     │◄fetch─│engine/        │
│                    │          │decode → render →     │       │ Surge XT WASM │
│parameters, note    │◄─complete│FXP, record           │       │ manifest.json │
└────────────────────┘          └──────────────────────┘       └───────────────┘
   messages: postMessage, structured clone, no transfer list
```

Sources: `SurgeSoundMatch.ts:129-138`, `:152-166`; `worker.mjs:52-105`,
`:137-267`; `sm/engine/runtime.mjs:214-229`. N is the step count.

______________________________________________________________________

#### 3. Typical Workflow

The path from a checkpoint to a prediction in the studio, with the commands that
exist. Steps 1 and 2 are the public repository's two-graph path; steps 3 to 6
are the private four-graph path, the one that produced the shipped files.
Appendix B says which steps were run for this document and with what result.

##### 3.1 Export and check, in synth-setter

| # | Repo | Step | Command | Notes |
| --- | --- | --- | --- | --- |
| 1 | Public | Unit-check the two-graph exporter | `cd <synth-setter checkout> && uv run --extra cpu pytest tests/models/test_flow_onnx.py tests/models/test_mel_frontend.py` | ONNX against PyTorch at `rtol = atol = 2e-5` (`ss:tests/models/test_flow_onnx.py:133`). B.1 |
| 2 | Public | End-to-end in a real browser, real checkpoint | `uv run --extra cpu synth-setter-sketch logs/browser-demo/sketch.wav logs/browser-demo/content.wav --checkpoint "$CHECKPOINT" --checkpoint-sha256 "$CHECKPOINT_SHA" --stats "$STATS" --stats-sha256 "$STATS_SHA" --inference-runtime browser --browser-port 8765 --device cpu --content-cfg 2 --sketch-cfg 3 --sample-steps 8 --seed 17 --output-dir logs/browser-demo/evaluation --no-upload` | Needs private storage (`ss:docs/guides/surgepy-browser-evaluation.md:119-125`). Writes `conditioning.onnx`, `velocity.onnx` and `input.json` and serves them on loopback (`ss:pkg/evaluation/browser_flow.py:123`, `:138`, `:285-289`); the mel and the sketch are computed in Python |
| 3 | Private | Unit-check the four-graph exporter | `uv run --extra cpu pytest tests/models/test_flow_onnx.py tests/models/test_mel_frontend.py tests/models/test_music_frontend.py tests/tools/test_export_browser_surge_bundle.py tests/tools/test_export_browser_surge_comparison.py tests/tools/test_export_browser_surge_preset_defaults.py` | B.4 |
| 4a | Private | Build the engine | `npm ci --prefix src/synth_setter/web && node src/synth_setter/surgewasm/build.mjs --cache /tmp/surge-wasm-source --output build/surge-engine` | Steps 4a–4d: `ssp:docs/guides/surge-wasm-sketch-evaluation.md:24-31` |
| 4b | Private | Export the bundle | `uv run python -m synth_setter.tools.export_browser_surge_bundle --output build/surge-model` | Writes four `.onnx`, `preset.fxp`, `manifest.json` (`ssp:pkg/tools/export_browser_surge_bundle.py:349-391`). The default pins (`ssp:pkg/configs/browser_surge.yaml:1-4`) name checkpoint `d20cd4c3…`; the shipped bundle records `87a0fcb2…` (`sm/model/manifest.json:1137`), so it was **not** made by this default command |
| 4c | Private | Export every catalogued model, one directory each | `uv run python -m synth_setter.tools.export_browser_surge_comparison --output build/surge-models` | `87a0fcb2…` is the `simple-sketch` row of `ssp:pkg/configs/browser_surge_comparison.yaml:13-23`. Which of 4b and 4c made the shipped directory is not recorded; both call the same function (`ssp:pkg/tools/export_browser_surge_comparison.py:146-194`) |
| 4d | Private | Assemble the site | `node src/synth_setter/web/surge/export-site.mjs --model build/surge-model --engine build/surge-engine --output build/surge-site` | Copies; edits nothing (§9.1) |
| 5 | Private | Deploy | `cp -R build/surge-site build/surge-site-deploy && rm build/surge-site-deploy/model/{sketch,conditioning,velocity}.onnx && rm build/surge-site-deploy/ort/ort-wasm-simd-threaded.{asyncify,jsep}.wasm && npx wrangler pages deploy build/surge-site-deploy --project-name synth-surge-sketch --branch main` | `…/surge-wasm-sketch-evaluation.md:88-93`. Three graphs and two ORT binaries are too large for Cloudflare Pages and are served from public object storage by redirect (`ssp:pkg/web/surge/_redirects:1-3`) |
| 6 | Private | End-to-end against PyTorch: four-graph bundle, real browser, real engine | `uv run pytest tests/integration/test_browser_surge_wasm_e2e.py -v` | `…/surge-wasm-sketch-evaluation.md:124-128`. Needs private storage, SurgePy and Chromium |

##### 3.2 Hand off into this repository

| # | Step | Command | Notes |
| --- | --- | --- | --- |
| 7 | Copy the site build's files into `sm/` | None: there is no script | The README records the source (`sm/README.md:3-5`) |
| 8 | Verify the copy against its own manifests | `cd opendaw/packages/app/studio/public/sound-match && sha256sum model/*.onnx model/preset.fxp engine/surge-host.mjs engine/surge-host.wasm engine/surge-xt.clap.wasm && git lfs ls-files` | Against `model/manifest.json:1115-1136` and `engine/manifest.json:13-23`; the LFS oid is the same SHA-256. All matched |
| 9 | Inspect the graphs for cleanliness | The script in Appendix A | Opset 18 only, no functions, no control flow, static shapes |
| 10 | Check the copy against the live site | `curl -s https://synth.tinaudio.com/model/manifest.json \| sha256sum; sha256sum model/manifest.json` | Identical (B.6) |

##### 3.3 Run it

| # | Step | Command | Notes |
| --- | --- | --- | --- |
| 11 | Start the studio | `git lfs pull && cd opendaw && npm install && npm run build && npm run dev:studio` | `README.md:13-19`. LFS holds the four `.onnx` files (`.gitattributes:1`). Serves `http://localhost:8080`, cross-origin isolated |

The inference-relevant part of the user path (the sibling's §2 has every click):

| #   | The user does                                              | What the inference path does                                                                                           | Code                                              |
| --- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 1   | `Sound Match > Match an audio file...` and picks a sound   | Decodes it on the main thread to 4 s stereo at 44.1 kHz; draws 92 noise values from seed 17                            | `SurgeSoundMatch.ts:155`, `:163`; `sm/surge/audio.mjs:72-89` |
| 2   | Waits, first match of a page session                       | Worker downloads and hashes 203 MB, then creates four sessions. Dialog: "Downloading …", "Initializing … neural graph…" | `worker.mjs:38`, `:80-97`                         |
| 3   | Waits                                                      | Frontend, sketch, conditioning once; then `4 × steps` velocity calls. Dialog: "Sampling n/N"                           | `worker.mjs:159-206`                              |
| 4   | Waits a little more                                        | Decodes the vector, renders it in the worker's Surge engine. Dialog: "Rendering predicted Surge preset"                | `worker.mjs:208-223`                              |
| 5   | Reads the result                                           | The studio takes `patch.parameters`, the note and the backend name from the record and drops the rest; on `impl/clap-event-contract`, the two event lists and the saved state (§5.6)                  | `SurgeSoundMatch.ts:174-178`                      |
| —   | `Match with options...` instead                            | Exposes mode, both guidance strengths, steps 1–20000, seed and backend                                                 | `app/src/ui/devices/audio-effects/SoundMatchDialog.tsx:167-185` |

On this branch there is no cancel button: the progress dialog is created without
a `cancel` handler (`app/src/ui/devices/audio-effects/WclapDeviceEditor.tsx:275`).
`impl/clap-event-contract` has one, wired as openDAW's tempo detection is (§6.4).

##### 3.4 Check it

| # | Step | Command | Notes |
| --- | --- | --- | --- |
| 12 | Compare the studio's prediction with the site's published record | `npm install && node e2e/opendaw/sound-match.mjs fast` (20 steps), or `… full` (200 steps) | Needs the dev server. Prints a report; does not assert or set an exit code (`e2e/opendaw/sound-match.mjs:125-127`). By default the script deletes `navigator.gpu`, so the run can only be WASM; `BACKEND=webgpu` leaves it in place (`:15-18`) |

The asserting version of this check lives on `impl/sound-match-design`
(`impl:e2e/opendaw/sound-match.mjs:67`, `:84`); the sibling's §7.5 lists it.

______________________________________________________________________

#### 4. Goals, Non-Goals & Success Metrics

##### Goals

Every decision in §14 names the goal it serves by number.

| Goal | Statement |
| --- | --- |
| G1 | **Clean export.** The PyTorch model becomes ONNX through stock `torch.onnx.export` on ordinary `nn.Module`s. No post-export graph edits, no patching of model code at export time, no custom operators or domains. §7.1 makes this checkable. |
| G2 | **Fidelity.** The ONNX path computes what the PyTorch sampler computes, within a stated tolerance, and the studio computes what the published site computes. |
| G3 | **One export, every setting.** Step count, both guidance strengths, conditioning mode, sketch-group mask and seed are run-time inputs. Changing one never needs a re-export. |
| G4 | **A live tab that recovers.** Inference never blocks the UI thread or the audio thread; the user sees progress. **Two parts are requirements, by the owner's decision, absent on this branch and built on `impl/clap-event-contract`:** the user can stop a run at any moment, and a worker that crashes, fails to load or goes silent ends the run with a message and leaves the feature usable without a page reload. A worker that goes silent without raising an event is the part not built. §6.4; D12. |
| G5 | **Pinned artefacts.** Every file that influences the prediction is identified by digest, checked before use, and traceable to the checkpoint and source revision that produced it. |
| G6 | **Bounded cost.** Time to a result and bytes downloaded are known, budgeted and not paid twice. |
| G7 | **Small divergence.** Changes to code copied from the site and to vendored openDAW are kept to the minimum the other goals require, because both must be re-synced. |
| G8 | **Portable, inert weights.** Stated by the owner: the trained weights are held in a format that is cross-platform, loads the same way everywhere without ceremony, and is what a standard production environment would expect. Two consequences are part of the goal: no step downstream of training executes a pickle to read the weights (the exporter does today, `ssp:pkg/tools/export_browser_surge_bundle.py:427-429`), and the weights have an identity that can be checked against the exported graphs (§1 finding 4). G8 is about the weight path around the export, not a different format in the browser (§9.4). |
| G9 | **One exporter for the ablation family (Proposed).** The exporter, the manifest and the browser loader handle each of the six 2M-step ablation arms (`ssp@7f042ba7:pkg/configs/experiment/surge/ablation/`), and later arms with the same execution shape, with no change to exporter or loader code and without either knowing the model's internals. G9 is scoped, not general (D16). |
| G10 | **Open to models from outside the team (Proposed).** Stated by the owner: a person outside the team writes a new architecture, trains it, exports it and has it run in the browser, without reading our internals, without us adding code for their architecture, and without learning conventions that exist only here. The test is that a new architecture ships with no change to our exporter or runtime, and that its correctness is established by a command the contributor runs. **The contract is fixed and only the architecture varies**: the input is the contract's audio, the output is the contract's two event lists (§5.0), and the dataset, the parameter spec and the base preset are inputs a contributor consumes (§10.2). So the framework's job is to export any model that satisfies a fixed contract, not any PyTorch model. One bound stays: the networks sit inside a fixed execution shape (D16), and that bound is the field's own (§1 finding 7). Three interface choices serve the goal: safetensors (D15), an ONNX structure that mirrors Diffusers (D17), CLAP events (D18). Acceptance is a conforming model with a different architecture; G9's joint arms are the stretch goal (§10.9). |

##### Non-Goals

- **Applying the prediction to the plugin.** The sibling document.
- **Model quality.** Whether the predicted patch sounds like the target is a
  training question.
- **Training, checkpoint selection and release.** synth-setter's
  `training-pipeline.md`.
- **Batching and dynamic shapes.** One clip in, one patch out (§5.1).
- **Server-side inference.** The path runs in the tab
  (`ss:docs/guides/surgepy-browser-evaluation.md:16`).
- **Quantisation or weight compression.** Not attempted; would break G2 as
  stated.

##### Success Metrics

| Metric                                                                   | Target                                                                                                                                                                                                                                 | How to Measure                                                                                                             | Status today                                                                                                                                                                                                         |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Export cleanliness (G1)                                                  | Each graph: one opset import (default domain, 18), 0 functions, 0 `Loop`/`Scan`/`If`, `onnx.checker` passes                                                                                                                            | Appendix A script on `sm/model/*.onnx`                                                                                     | Met for all four shipped graphs (Appendix A)                                                                                                                                                                   |
| Exporter needs no workaround (G1)                                        | Export tests pass with no model patching                                                                                                                                                                                               | §3.1 steps 1 and 3                                                                                                         | Public: 42 passed (B.1). Private: 55 passed, 0 failed on their own account; the 10 that need private storage objects could not run (B.4). The feature graphs carry reformulations in model code (§7.2)                            |
| ONNX vs PyTorch, one flow-graph call (G2)                                | `rtol = atol = 2e-5`                                                                                                                                                                                                                   | `ssp:tests/models/test_flow_onnx.py:146`, `:207`, `:277`, `:628`                                                           | Met on a small random model, both repositories (B.1, B.4). Not shown for the shipped `conditioning.onnx` and `velocity.onnx` (Q2)                                                                                    |
| Feature graphs vs PyTorch (G2)                                           | `rtol = atol = 2e-4` mel, `3e-4` sketch                                                                                                                                                                                                | `ssp:tests/models/test_music_frontend.py:236-237`                                                                          | The test needs private storage and did not run. **On the shipped files**: 1.0e-5 mel, 6.7e-5 sketch, on the reference sound (B.5)                                                                                   |
| Browser sampler vs PyTorch sampler (G2)                                  | Public: `rtol = atol = 2e-4`. Private four-graph path: `rtol = atol = 2e-3`. Both 8 steps, real checkpoint                                                                                                                             | `ss:tests/integration/test_browser_surgepy_e2e.py:173-182`; `ssp:tests/integration/test_browser_surge_wasm_e2e.py:127-147` | In CI in each repository (`ss:.github/workflows/browser-flow-e2e.yml:76-83`; `ssp:.github/workflows/browser-surge-wasm-e2e.yml:118-133`); not run here                                                               |
| Studio vs published record, same runtime (G2)                            | Max abs error 0 over 89 decoded parameters at 200 steps                                                                                                                                                                                | `node e2e/opendaw/sound-match.mjs full`                                                                                    | Met (`docs/results/sound-match-full-2026-12-02.json:11`)                                                                                                                                                             |
| Any other runtime vs published record (G2)                               | **Proposed**: max abs error ≤ 1e-4 at 200 steps                                                                                                                                                                                        | Appendix B.2, or the e2e script with `BACKEND=webgpu`                                                                      | Native CPU, same samples and noise: 4.6e-6 in the raw vector at 20 steps (B.8); B.2's 2.2e-5 also contains a decode difference. WebGPU: unmeasured (Q5)                                                              |
| Files checked before use (G5)                                            | Every file that affects the output has a digest and is verified                                                                                                                                                                        | Read `worker.mjs:80-88`, `sm/engine/runtime.mjs:113-127`                                                                   | Partly met: model and engine yes; `sm/ort/` and the `.mjs` sources no (§9)                                                                                                                                           |
| Time to result, 200 steps (G6)                                           | **No target is recorded.** The README expects "about 5 min" (`README.md:33`)                                                                                                                                                           | `neuralSeconds` in the e2e report                                                                                          | 275 s recorded; slower on a second host (§13); Q7 sets the target                                                                                                                                                    |
| Download per page session (G6)                                           | **Proposed**: 203 MB once per browser profile, then 0                                                                                                                                                                                  | Network panel on a second visit                                                                                            | Not met by design: no persistent store (§6.3)                                                                                                                                                                        |
| Cancel latency (G4)                                                      | **Required**: the dialog closes within 100 ms of the click, in every phase; the worker is idle or gone within one stage call                                                                                                 | Click cancel during download, sampling and render; time until the dialog closes; start a second match                      | Built on `impl/clap-event-contract` (§6.4): the dialog closes on the click during the load and while sampling, and the worker answered `cancelled` 0.71 s and 1.60 s after it in the two recorded runs (`impl@27e2e8db:e2e/opendaw/cancel.mjs:30`, `:43`, `:52`). The 100 ms is not asserted (the check polls every 50 ms for up to 5 s, `:12`), and outside the sampling loop the worker stops only when the phase ends                                                                                                                                                                                     |
| Recovery from a dead worker (G4)                                         | **Required**: the run ends with a message; the next match succeeds with no reload                                                                                                                                            | The two injected failures in §6.4's tests                                                                            | Built on `impl/clap-event-contract` for a worker that raises `error` or `messageerror` (`impl@27e2e8db:e2e/opendaw/worker-death.mjs:37-78`). Not for one that dies without an event (§6.4)                                                                                                                                                                       |
| Field evaluations per stage (G6)                                         | **Proposed**: the number of non-zero guidance weights, 2 at the defaults                                                                                                                                                               | `fieldEvals / stageCalls` in the B.8 harness                                                                               | Not met: always 4. The saving is measured: 1.95× at the defaults (B.8)                                                                                                                                               |
| One exporter, six arms (G9)                                              | **Proposed**: each arm exports and passes the generated parity checks with no exporter or loader change                                                                                                                                | §7.5's generated checks, run per arm                                                                                       | Not met: three of six arms are rejected (B.9). A prototype passes all six on small models (B.10)                                                                                                                     |
| Weights readable without pickle (G8)                                     | **Proposed**: the exporter's weight input opens with `safetensors`, no `weights_only=False` load after conversion                                                                                                                      | `grep -n weights_only ssp:pkg/tools/export_browser_surge_*.py` returns nothing                                             | Not met: three pickle loads (`ssp:pkg/tools/export_browser_surge_bundle.py:427-429`; `ssp:pkg/tools/export_browser_surge_comparison.py:128`, `:165-167`)                                                             |
| Weights verifiable against the graphs (G8, G5)                           | **Proposed**: every tensor in the weight file is found, bit for bit, among the graphs' initializers                                                                                                                                    | The check in Appendix B.7                                                                                                  | Not met: no weight file exists. The check itself works on a small model: 53 of 53 tensors found (B.7)                                                                                                 |
| A new architecture ships with no change to our code (G10)                | **Proposed**: the change that lands a contributed model touches one catalog entry and no file of the exporter, the checker, the worker or the studio                                                                                   | `git diff --stat` of that change                                                                                           | Not met: the exporter refuses any class but one (`ss:pkg/models/flow_onnx.py:150`), three of six ablation arms fail there (B.9), and the worker hard-codes one model's files and shapes (`worker.mjs:59-79`, `:187`) |
| Correctness comes from a command the contributor runs (G10, G2)          | **Proposed**: one command, run with none of our credentials, exits 0 only if the contract gate and the hygiene gate pass, every graph matches its module at `rtol = atol = 2e-5`, an 8-step trajectory matches `sample_batch` at `rtol = atol = 2e-4`, and its end decodes into two valid event lists | Exit code of the export command of §10.4 on the contributor's machine                                                      | Not met: no such command. The checks exist as tests that name one class (§8 L1, L2p) and as a prototype on small models (B.10)                                                                                       |
| A bundle can be checked without running the contributor's code (G10, G8) | **Proposed**: the bundle checker opens JSON, safetensors and ONNX only: no pickle load, no import of the contributor's package                                                                                                         | Run the checker of §10.5 in an environment that does not have the contributor's package                                    | Not met: no checker exists, and the exporter's weight input is a pickle (`ssp:pkg/tools/export_browser_surge_bundle.py:427-429`)                                                                                     |
| Nothing to learn that exists only here (G10) | **Proposed**: every file in a bundle is a published format (ONNX opset 18 default domain, safetensors, JSON), the output is two lists of CLAP events (`clap_event_param_value`, `clap_event_note`), and the one thing of ours a contributor reads is the manifest schema | Review a bundle against §10.6 | Partly met: the graphs and the parameter events already are (§5.1, §5.7). The weights are a Lightning pickle, and manifest schema 1 is described nowhere but here |
| The host supplies no field of an event (G10, G2) | **By the owner's decision**: every field of every note event reaches the plugin as the model's bundle gives it, `header.time` included | The host unit test of §12 Q34; `grep` for a velocity, channel, port or note-id literal in the worker and the engine host | Met on `impl/clap-event-contract`: the events read back from the host's queue equal the two lists field for field, and neither the worker nor the runtime holds a note-field literal (`impl@27e2e8db:e2e/opendaw/clap-events.test.mjs:162-180`; `e2e/opendaw/clap-events.mjs:102-109`). **Not met** on this branch (§13 Differences) |
| Acceptance: a conforming model with a different architecture (G10) | **Proposed**: a model with the contract's inputs and outputs and another architecture exports through the contributor's command with no new exporter code, and runs in the manifest-driven loader | §10.9; §12 Q33 | Not met: the gate tests the class, not the contract (`ss:pkg/models/flow_onnx.py:150`). No such model has been written |
| Stretch: the joint ablation arms (G9) | **Proposed**: the three joint arms export through the contributor's command unchanged and run in the manifest-driven loader in a real browser. Harder than the target: they change conditioning width and add a sketch loss (D16) | §10.9; §12 Q22 | Not met: all three fail at the type check and again at a `.numpy()` call (B.9). A prototype exports them on small models, native runtime only (B.10) |

______________________________________________________________________

#### 5. The Model Contract

§5.0 is the contract: everything a model must satisfy, whoever wrote it and
whatever is inside it. It is the whole API surface a contributor meets (G10).
§5.1 to §5.6 describe one model, the shipped `simple-sketch`; they bind nobody
else. §5.7 walks the path the events take through the host.

##### 5.0 The contract: audio in, two lists of CLAP events out

**Decided by the owner. Built on `impl/clap-event-contract`**, both lists; on this
branch only the parameter list is (§5.7, §13 Differences). One point of this
text is open: when the parameter events apply relative to frame 0 (§12 Q41).

A model is a function from audio to two lists of CLAP events, which a host
applies, as given, on top of a base preset.

```
 content audio ──┐   ┌─────────── MODEL ───────────┐   ┌─► parameter events
 [1,2,176400]    │   │ field ─► sampler ─► decode  │   │   [ {param_id, value}, … ]
 (sketch audio) ─┼──►│ graphs   named,     once,   ├───┤
 seed, settings ─┘   │ weights  host loop  by spec │   └─► note events
                     └─────────────────────────────┘       [ clap_event_note + time, … ]
                                                                  │
 base preset ──► plugin state ◄── host applies ───────────────────┘
                                  both lists as given; supplies no field
```

**Three stages; the contract constrains only what leaves the last.** The split
is Diffusers' (D17): the contributed model is the field, the sampler is separate
and the worker runs the loop. While sampling, a model does what it wants with
its own tensor and no event exists. Once sampling is done, the decode stage
turns the final tensor into the two lists.

| Stage | What it is | Manifest fields that drive it | Built |
| --- | --- | --- | --- |
| Field | The contributed graphs and weights. One call of the step graph is one field evaluation (D3) | `files{}` pins each file. Graph names and feeds are still worker literals (§5.2; §7.5 proposes declaring them) | `impl@27e2e8db:worker.mjs:90-118`, `:220-230` |
| Sampler | A scheduler the bundle names, out of the worker's closed set: `euler`, `heun`, `rk4`. The worker runs it. It reads and writes only the model's own tensor, `encodedWidth` wide | `sampling.sampler`, `sampling.steps`. The worker holds no default: a bundle that names no sampler, or one outside the set, is refused when it loads, before a graph is fetched | `impl@27e2e8db:sm/model/manifest.json:1119-1121`; `sm/samplers.mjs:44-66`; `worker.mjs:86-88`, `:165-168`, `:214-216` |
| Decode | Runs once, after the last step. Applies the bundle's parameter spec to the final tensor and emits the two lists | `encodedWidth` and `encodedRange` (the tensor's width, and the range its values are read on); `parameters[]`, the table from tensor slots to parameter ids, ranges and one-hot groups, with `field` on a note entry (`key` or `window`); `noteEvent`, the note constants; `sampleRate`, `frames` | `impl@27e2e8db:sm/model/manifest.json:4-8`, `:1083`, `:1093`, `:1112-1118`; `sm/decode.mjs:10-90`; `sm/events.mjs:16-42`; `worker.mjs:233-234` |

The decode stage is generic code: a test holds that its modules name no synth
and no entry of this model, and runs them on a made-up bundle
(`impl@27e2e8db:e2e/opendaw/decode.test.mjs:12-25`, `:128-138`, `:153-159`).
What stays Surge's is the worker around the stages (§5.2).

**What sits outside the event contract**, because neither is an event. A
contributor supplies neither; both are consumed (§10.2).

| Not an event | Pinned as | Citation |
| --- | --- | --- |
| The audio the model conditions on | Two channels of 176400 frames at 44100 Hz, float32, planar (left then right), fed as `[1, 2, 176400]`; every value finite | `sm/model/manifest.json:1103-1105`; `sm/surge/audio.mjs:80-87`; `worker.mjs:139-146`, `:160-164` |
| A second clip, the sketch source | The same grid. Optional per model today: a bundle with `"sketch": null` is fed the content alone. Whether it stays optional is open (§12 Q37) | `worker.mjs:66`, `:185-191` |
| The base preset | A plugin state file, named and pinned by digest in the bundle, loaded as state before any event. The events mean nothing without it: it holds every parameter the model does not emit | `sm/model/manifest.json:1124`; `sm/engine/runtime.mjs:235-239` |

**List 1: parameter events.**

| Property | Pinned | Citation |
| --- | --- | --- |
| Entry | `{param_id, value}`, delivered as one `CLAP_EVENT_PARAM_VALUE` | `clap:events.h:108`, `:222-237` |
| `param_id` | A `clap_id` in the target plugin's own id space: the `id` of its `clap_param_info` | `clap:events.h:226`; `clap:ext/params.h:212-213` |
| Id space | One plugin build's. Ids are not stable across builds of one synth, so a bundle names the build it was made for and the host checks every id, and its name, against the live plugin before sending | `sm/engine/runtime.mjs:148-162`; `SurgeSoundMatch.ts:190` |
| `value` | A plain `double` inside the parameter's declared `[min_value, max_value]`. No normalisation, anywhere (below) | `clap:events.h:236`; `clap:ext/params.h:253-255` |
| The struct's other fields | Not the model's. A parameter event addresses the whole plugin: null cookie, −1 for note id, port, channel and key | `wasm.patch:1375-1379`; `clap:events.h:229-234` |
| Count | Not in the contract. It falls out of the synth: this model emits 89 for Surge (§5.3), and a model for another synth emits what that synth needs | `sm/model/manifest.json:6-17` |
| Uniqueness | Each `param_id` at most once | `sm/engine/runtime.mjs:76` |
| Order | The host applies the list in the order given and the plugin sees it in that order. The model owns the order | `sm/engine/runtime.mjs:243`; `wasm.patch:725-734` |
| When | **Open** (§12 Q41). Parameter events carry no time. This text has said "before frame 0"; the code queues them before the plugin starts and the plugin applies them at the top of its first block, at frame 0, ahead of any note | `impl@27e2e8db:sm/engine/runtime.mjs:357-366`; `e2e/opendaw/clap-events.test.mjs:210-213` |

**List 2: note events.** Each entry is a complete `clap_event_note`
(`clap:events.h:162-170`) with its type and its time. Every field is the model's
output.

| Field | Domain | Citation |
| --- | --- | --- |
| Type | `CLAP_EVENT_NOTE_ON` or `CLAP_EVENT_NOTE_OFF` | `clap:events.h:91-92` |
| `time` | Sample frames from the first rendered frame, `0 ≤ time < frames` (Timing, below) | `clap:events.h:20` |
| `key` | 0–127 | `clap:events.h:168` |
| `channel` | 0–15 | `clap:events.h:167` |
| `port_index` | ≥ 0 on a note-on | `clap:events.h:152-155`, `:166` |
| `note_id` | ≥ 0, or −1 for "unspecified". Either is a value the model emits | `clap:events.h:165`, `:156` |
| `velocity` | A `double`, 0 to 1, on note-on and on note-off | `clap:events.h:169` |
| Order | Sorted by `time`; ties in list order. CLAP delivers input events "sorted in sample order" | `clap:events.h:344` |
| Count | Not in the contract. This model emits one note-on and one note-off | §5.3 |

**The rule: nothing in a CLAP note event is supplied by the host.** The host
applies what it is given. A model that wants a constant velocity or channel 0
emits that constant; a field the model does not learn is still the model's,
declared in its bundle (§5.3). The host has no defaults, so a note event with a
missing field is refused, not completed. One caution from the plugin, not the
contract: Surge treats a note-on whose velocity is 0 as a release
(`wasm.patch:929-932`), so a model that wants a sounding note emits a velocity
above 0.

**Why two lists and not one.** Both event types travel on one CLAP input queue
(`clap:events.h:345-353`; `wasm.patch:1228-1234`), so one interleaved list would
be the literal form. The contract keeps them apart so that a host can sequence
them: set the parameters, render settling blocks if the plugin needs them, then
fire the notes. The host renders none
(`impl@27e2e8db:sm/engine/runtime.mjs:359-373`); whether it must is open (§12 Q41).

**Timing: `header.time`, in sample frames from the first rendered frame.** A
note event's time is the `time` field of its own CLAP header, a `uint32_t`
"sample offset within the buffer" (`clap:events.h:20`), where the buffer is the
whole rendered clip at the contract's sample rate. Frame 0 is the first frame of
the audio the host keeps; settling blocks come before it and are not counted. A
host that renders in blocks subtracts each block's start to get the per-call
`header.time`, and that subtraction is all it does (D18 argues frames against
seconds and blocks). The contract is exact to the sample; delivery is as fine as
the plugin makes it: Surge handles input events at the start of each internal
block, taking those that fall before the block's end (`wasm.patch:683`,
`:721-734`), so an event takes effect at the block boundary at or before its
time. That is the plugin's resolution, not a host rounding, and it is measured:
the block is 32 frames; note-ons at frames 992, 1000 and 1023 sound at 992 and
one at 1024 sounds at 1024
(`impl@27e2e8db:e2e/opendaw/clap-events.test.mjs:191-194`). The site's host
stamps every event 0 (`wasm.patch:1247`; §5.7).

**Values are plain, in the parameter's own declared range. There is no
normalisation anywhere in this contract.** CLAP has a single representation of a
parameter value: `clap_param_info` declares `min_value`, `max_value` and
`default_value` as plain values (`clap:ext/params.h:253-255`), and an event's
`value` (`clap:events.h:236`), `get_value` (`clap:ext/params.h:273`) and
automation (`:111`) all carry a plain value in that range. Unlike VST3, CLAP has
no normalise or denormalise call (`:258-307`). So there is nothing to convert
and nothing for the host to enforce beyond the range: every value inside
`[min_value, max_value]` is valid by construction, and the plugin's parameter
info is the spec.

A model trained against one synth emits values that are meaningful for that
synth's ranges. Pointing it at a synth with other ranges is a retraining
problem. **No conversion formula makes a model portable across synths, and
nobody should expect a converter to do it.**

**Capacity: the two lists together hold at most 1024 events.** That is the size
of the host's event queue (`wasm.patch:1236-1243`), **and it is per render call,
not per list or per clip**: a render empties the queue, so each 32-frame block
has all 1024 again (`impl@27e2e8db:host.c:204-207`;
`e2e/opendaw/clap-events.test.mjs:206-224`). The limit is on the sum because the
first call's queue holds the whole parameter list and any note in block 0. It is
a contract limit: a bundle that can exceed it is non-conforming, and the runtime
refuses the lists by name and number (`sm/engine/runtime.mjs:79-83`).

**Pinned, or open.** Everything a contributor must satisfy is above this line.

| Element of the contract | State |
| --- | --- |
| Parameter entry, id space, value domain, uniqueness, order | Pinned by the code and the CLAP headers, as cited |
| When the parameter events apply: before frame 0, or at it; settling blocks | **Open** (§12 Q41). The code applies them at frame 0 and renders no settling block; neither wording is chosen |
| Capacity, 1024 per render call | Pinned by the code and enforced (§5.7) |
| Range check against the live plugin | Built: the range the plugin declares (§5.7). A plugin whose ranges are not 0 to 1 is untried (§12 Q28) |
| Note fields are the model's; two lists; `time` in sample frames | Pinned by the owner's decision. Built on `impl/clap-event-contract` (§5.7); not on this branch (§13 Differences) |
| A note that outlasts the clip; more than one note | **Open** (§12 Q36). A note-on with velocity 0 is measured: silent |
| Whether the sketch clip is a required input | **Open** (§12 Q37) |

**Below this line: one model.** Graph names, tensor shapes, the 92-wide vector,
the sketch layout and the rows of the decode table in §5.1 to §5.6 are
`simple-sketch`'s. A contributed model replaces the field and fills in the
manifest; it brings no sampler and no decode code.

##### 5.1 The graphs

All four: IR version 10, producer `pytorch 2.12.0+cu130`, a single opset import
(default domain, version 18), float32 everywhere, static shapes, batch 1,
weights inline (Appendix A).

| Graph               | Inputs (name, shape)                                                                                                             | Outputs (name, shape)                                                                    | Bytes       | Runs                 | What it holds                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------- | -------------------- | ---------------------------------------------------------------- |
| `frontend.onnx`     | `waveform` [1, 2, 176400]                                                                                                        | `mel` [1, 2, 128, 401]                                                                   | 11,578,871  | Twice per match      | STFT as convolution, mel filterbank, dB, normalisation by training statistics |
| `sketch.onnx`       | `waveform` [1, 2, 176400]                                                                                                        | `sketch_ctrl` [1, 386, 32]                                                               | 27,507,692  | Once, unless drawn   | Loudness, centroid and PESTO pitch extraction                    |
| `conditioning.onnx` | `mel` [1, 2, 128, 401]; `sketch_ctrl` [1, 386, 32]; `sketch_keep` [1, 3]                                                         | `conditioning` [1, 8, 512]; `controls` [1, 32, 512]; `null_controls` [1, 32, 512]        | 55,155,425  | Once                 | Audio encoder and sketch tokenizer                               |
| `velocity.onnx`     | `x` [1, 92]; `t` [1, 1]; `conditioning` [1, 8, 512]; `controls` [1, 32, 512]; `null_controls` [1, 32, 512]; `branch_weights` [4] | `velocity` [1, 92]                                                                       | 108,716,492 | `4 × steps` times    | The vector field, evaluated on four guidance branches            |

Shapes: Appendix A. Bytes: `sm/model/manifest.json:1115-1136`. Run counts:
`worker.mjs:159`, `:227` (frontend on the content, then on the worker's own
render), `:168-179`, `:185`, `:198`; `sm/rk4.mjs:22-25`.

| Point | Detail |
| --- | --- |
| How they are written | Every graph by `torch.onnx.export(..., opset_version=18, dynamo=True, external_data=False)` (`ssp:pkg/models/flow_onnx.py:319-321`, `:337-339`; `ssp:pkg/models/music_frontend.py:374-383`), for exactly one clip: batch 1, the checkpoint's mel and sketch grids, float32 inputs (`ssp:pkg/models/flow_onnx.py:195`, `:219-238`). B.5 shows the shipped files are these modules' output |
| The flow model is two graphs | The conditioning does not depend on `x` or `t`, so `FlowConditioning` (`ssp:pkg/models/flow_onnx.py:51-83`) runs once per match and `FlowVelocity` (`:144-186`) once per field evaluation, both written by `_export_graphs` (`:313-340`); the first graph's three outputs are the second's inputs. The PyTorch sampler also encodes once, before the loop (`ssp:pkg/models/vst_flow_matching_module.py:1226`, `:1238`). The worker spreads the conditioning outputs into the velocity feeds by name (`worker.mjs:198-203`), and the public exporter uses the same names (`ss:pkg/models/flow_onnx.py:203-204`, `:221-222`), so a public export is signature-compatible with the worker for these two graphs |
| Feature extraction is two graphs as well, and private | `StereoMelFrontend` (`ssp:pkg/models/music_frontend.py:51-85`) and `MusicSketchFrontend` (`:88-339`), exported at `ssp:pkg/tools/export_browser_surge_bundle.py:353` and `:355`, do not export the training-time feature code, which uses librosa, torchaudio and the PESTO package (`sm/README.md:10`). They re-express it in operations that export, and are held equal to it by test (§8 L1f, L1g; §7.2). The frontend returns one normalised mel per channel, concatenated (`ssp:pkg/models/music_frontend.py:83-85`); the sketch graph averages the channels to mono first (`:332`). The public frontend is the mono building block: `mel_frontend.py` is the same blob (`b0b4c4b7`) in both repositories. The worker addresses these two graphs by position, not by name (`worker.mjs:160`, `:166`, `:172`, `:178`) |
| A sketch-less "baseline" variant is live on the site and not in this repository | For a checkpoint without sketch controls the private exporter writes a one-input conditioning graph and a velocity graph with a two-element `branch_weights`, `(1 − c, c)` (`ssp:pkg/models/flow_onnx.py:86-141`, `:251-288`); the bundle then has no `sketch.onnx` and `"sketch": null` (`ssp:pkg/tools/export_browser_surge_bundle.py:354-355`, `:362-370`), which the worker handles by feeding only `mel` and two weights (`worker.mjs:66`, `:185-191`). The site serves one such model, `simple-baseline` (`ssp:pkg/configs/browser_surge_comparison.yaml:2-12`). The public exporter refuses a model without sketch controls (`ss:pkg/models/flow_onnx.py:152-153`) |

##### 5.2 What the worker checks before it runs

The worker refuses a manifest unless `schemaVersion` is 1, the spec is
`surge_simple` with width 92 (or `surge_xt` with 300), audio is 2 channels of
176400 frames at 44100 Hz, and the sketch block is null or the `music` profile
with 386 controls, 32 frames and 3 groups (`worker.mjs:59-71`). It refuses a run
unless both audio arrays are finite and exactly `2 × frames` long, steps is an
integer in 1–20000, and the noise is finite with length 92
(`worker.mjs:139-154`). With the three stages it also refuses, at load and
before it fetches a graph, a bundle whose `sampling` or parameter spec fails
(§5.0, §5.3; `impl@27e2e8db:worker.mjs:86-88`). A run may name its own `sampler` and
`steps`; absent, the bundle's apply (`:165-167`).

##### 5.3 The parameter vector

This is one model's internal vector, not the contract. The sampler ends on a row
of 92 float32 values in model space, read on the range the bundle declares,
[−1, 1]. The manifest's
`parameters` array describes the row with **91 entries**; 89 + 1 + 2 = 92 =
`encodedWidth` (`sm/model/manifest.json:4`):

| Entries | `target` | `kind`       | Width each | What                                                             | Citation                                |
| ------- | -------- | ------------ | ---------- | ---------------------------------------------------------------- | --------------------------------------- |
| 89      | `synth`  | `continuous` | 1          | One Surge parameter each, with CLAP `id`, `nativeName`, `min`, `max`, and a `default` read from the base preset for the site's patch designer | `sm/model/manifest.json:6-17` (first); `ssp:pkg/tools/export_browser_surge_bundle.py:166-175` |
| 1       | `note`   | `integer`    | 1          | `pitch`, MIDI 48–72                                              | `sm/model/manifest.json:1074-1082`      |
| 1       | `note`   | `window`     | 2          | `note_start_and_end`, seconds, scaled by 4.0                     | `sm/model/manifest.json:1083-1090`      |

The array is generated from the registered parameter spec and the Surge
parameter map, one descriptor per logical parameter in encoded order, so the
JavaScript decoder carries no table of its own
(`ssp:pkg/tools/export_browser_surge_bundle.py:150`, `:195-213`). The studio
does not read `default`.

**Decoding** is the decode stage of §5.0. Every value `v` is first mapped to
`u = clamp((v − lo) / (hi − lo), 0, 1)`, with `lo` and `hi` the bundle's
`encodedRange` (`impl@27e2e8db:sm/decode.mjs:62-64`). On this branch the range is the
literal `(v + 1) / 2` and the file is `sm/surge/decode.mjs` (`:6-8`), which the
line numbers in the table below refer to.

| The decode stage | When | Where |
| --- | --- | --- |
| Refuses a bundle with no `encodedRange`, or one that is not finite with `min < max` | Load | `impl@27e2e8db:sm/decode.mjs:13-16` |
| Refuses a table with a gap, an overlap or an uncovered tail; a `kind` it does not know or a wrong width | Load | `:21-36`, `:51` |
| Refuses a synth entry whose `id` is not a 32-bit unsigned integer, or an `id` that appears twice | Load | `:38-41` |
| Refuses a range that cannot hold a value: not finite, `min > max`, or an `integer` entry between non-integers | Load | `:30-34` |
| Refuses a note entry that does not say which note field it is | Load | `:42-45` |
| Refuses a tensor of another width, or with a non-finite value | Run | `:58-61` |
| Saturates a tensor value beyond `encodedRange`; does not refuse it | Run | `:62-64` |

The saturation is part of this model's decode and not a guard: in the published
record 7 of the 89 values sit at an end of their range (derived from
`e2e/opendaw/reference-expected.json` against the table). With it, a spec that
passes the load checks cannot produce a value outside its entry's `[min, max]`,
and the ids it emits are the table's own, which is also the id space the bundle
declares (`impl@27e2e8db:sm/events.mjs:40-42`). So neither is checked a second time on the
output; a test holds both over random tensors
(`impl@27e2e8db:e2e/opendaw/decode.test.mjs:106-126`).

| `kind` | Decoded as | Lines |
| --- | --- | --- |
| `continuous` | `min + u × (max − min)`. For the 89 synth entries this goes out as `{id, name: nativeName, value}` (`:39-44`) | `:25-26` |
| `integer` | `min + floor(u × (max − min) + 0.5)` | `:27-30` |
| `window` | Each of the two values times `max`. On this branch the worker sorts the pair before using it as note-on and note-off (`worker.mjs:209-211`), and so does the studio (`SurgeSoundMatch.ts:174`); on `impl/clap-event-contract` the event head does, once (`impl@27e2e8db:sm/events.mjs:21`) | `:31-32` |
| `onehot` | Exists in the decoder; unused by this model | `:23-24` |

The `value` of a synth parameter is a plain value (§5.0). The manifest's `min`
and `max` are the trained sub-range in the plugin's own units, for example
0–0.77 at `sm/model/manifest.json:14-15`, inside the 0 to 1 that Surge declares
for every parameter (`wasm.patch:447-448`). The mapping onto it is this model's
output head, not a normalisation the contract knows about. What the plugin does
with the value is the sibling's §8.1.

**The note: what this model predicts, and what it declares.** The model's only
note outputs are `pitch` and `note_start_and_end`. The contract says every field
of a note event is the model's (§5.0), and this model predicts no velocity; on
this branch the site's host fills the gap (§5.7).

| Option | What changes | Verdict |
| --- | --- | --- |
| 1. The model declares its constants | The bundle's manifest carries a `noteEvent` block with the fields the model does not learn; the decode stage reads them and has no fallback; the host invents nothing | **Taken; built** on `impl/clap-event-contract` (`impl@27e2e8db:sm/model/manifest.json:1112-1118`; `sm/events.mjs:8`, `:23-33`). A list missing a constant is refused, naming the field (`e2e/opendaw/clap-events.test.mjs:203`) |
| 2. Retrain to predict velocity | A wider parameter spec, a dataset rendered at varied velocities, a new checkpoint | Correct, and a training change. Out of scope here. It is the path if velocity should ever be learned |

Option 1 is immediately conformant and costs one manifest block. The constant is
also the model's own: every training note was rendered at velocity 100
(`ssp:pkg/configs/render/vst.yaml:4`, inherited by
`ssp:pkg/configs/render/surgepy.yaml:2-4`; the public file is the same). The
declared block, with the values that reproduce the site's render:

| Field | Declared value | Why this value | On this branch it comes from |
| --- | --- | --- | --- |
| Note-on `velocity`, `velocity_on` | 100/127 | The dataset's render velocity, as a CLAP `double` | `worker.mjs:218`; `wasm.patch:1394` |
| Note-off `velocity`, `velocity_off` | 0 | What the site's host sends. **Open**: the pedalboard training path sends note-off at 100 (`ss:pkg/data/vst/core.py:365`); the SurgePy path was not traced (§12 Q35) | `sm/engine/runtime.mjs:192` |
| `channel` | 0 | What the site's host sends | `wasm.patch:1392` |
| `port_index` | 0 | Same | `wasm.patch:1391` |
| `note_id` | −1, "unspecified" | Same. MIDI-rendered training data has no note id | `wasm.patch:1390` |
| `key` | Predicted: `pitch` | — | `worker.mjs:217` |
| `time`, note-on | Predicted: `floor(start × 44100)`, start the smaller of the window's two values, capped at `frames − 1` | The frame the site's host computes before it quantises | `worker.mjs:209-211`; `sm/engine/runtime.mjs:183`; `impl@27e2e8db:sm/events.mjs:28` |
| `time`, note-off | Predicted: `ceil(end × 44100)`, capped at `frames − 1` | Same. `time < frames` forces the cap: a predicted 4.0 s is frame 176400, outside the clip | `sm/engine/runtime.mjs:184`; `impl@27e2e8db:sm/events.mjs:32` |

Ordering the window and converting seconds to frames are the decode stage's, not
the host's (`impl@27e2e8db:sm/events.mjs:21-32`). With `time` honoured the
note-off takes effect up to one block earlier than under the site's host (§5.7).
The 89 parameters, and so the published parity record, do not depend on the note.

##### 5.4 The sketch representation

386 control channels by 32 frames (`sm/model/manifest.json:1099-1100`), in three
groups, `loudness`, `centroid`, `pitch` (`:1094-1098`). Channel 0 is loudness,
channel 1 is centroid, and channels 2 to 385 are pitch activations, three bins
per MIDI semitone for 128 semitones; a frame is an eighth of a second
(`sm/surge/author.mjs:14-20`). When the sketch comes from audio, `sketch.onnx`
produces the same tensor (`worker.mjs:171-178`): it averages the channels to
mono, extracts loudness (A-weighted power spectrum at 16 kHz), spectral centroid
(as a MIDI number) and PESTO pitch activations (384 bins per frame), pools them
to 32 frames (mean for loudness and centroid, max for pitch) and zeroes pitch
activations below `pitch_zero_threshold`
(`ssp:pkg/models/music_frontend.py:239-339`).

So `pitchZeroThreshold: 0.1` (`sm/model/manifest.json:1101`) **is applied inside
`sketch.onnx`**, as the last operation; the exporter passes the checkpoint's
value into the module and copies it into the manifest for the record
(`ssp:pkg/tools/export_browser_surge_bundle.py:280-285`, `:367`). The drawn-note
path never goes through this graph; the author module writes exact zeros and
ones itself.

###### The group mask: `sketch_keep`, host-masked tokens, PE-only tokens

This is what makes "which sketch controls to use" a run-time setting (D14).

| Element          | Contract                                                                                                                                                                                                 | Citation                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `sketch_keep`    | float32 `[1, groups]`, one entry per group **in the checkpoint's group order**; a value above 0.5 keeps the group. Float, not bool, because the host feeds float32 tensors                                | `ssp:pkg/models/flow_onnx.py:68`, `:78-82`; `sm/sketch_groups.mjs:1-11`                    |
| What masking does | The group's control channels are multiplied by its keep value before that group's linear projection. A dropped group therefore contributes exactly zero to the tokens; it is not replaced by a learned "missing" embedding | `ssp:pkg/models/components/sketch_tokens.py:91`, `:99-104`                        |
| `controls`       | "Host-masked sketch tokens": the positional encoding plus the sum of the kept groups' projections                                                                                                         | `ssp:pkg/models/flow_onnx.py:74`, `:82-83`; `ssp:pkg/models/components/sketch_tokens.py:98-105` |
| `null_controls`  | "PE-only tokens": the positional encoding alone, expanded to the batch. It is the sketch-unconditional branch of guidance and does not depend on `sketch_ctrl` or the mask                               | `ssp:pkg/models/components/sketch_tokens.py:70-76`; `ssp:pkg/models/vst_flow_matching_module.py:960-963` |
| Export-time mask | The graph is traced with every group kept; the real mask arrives at run time                                                                                                                             | `ssp:pkg/models/flow_onnx.py:308-310`                                                      |
| Host side        | The worker builds the mask from group *names*, rejects unknown or duplicate names, orders it by the manifest and records the applied groups                                                              | `sm/sketch_groups.mjs:3-16`; `worker.mjs:181-183`, `:188`                                  |

Three consequences. With every group dropped, `controls` equals `null_controls`,
so the sketch has no effect whatever the guidance strength (follows from the
table; not separately tested). The mask is orthogonal to guidance mode: mode
chooses which branches get weight (§5.5), the mask chooses what the sketch
branch contains. And the group order is a silent contract between
`manifest.sketch.groups` and the checkpoint: the exporter writes the list from
the checkpoint's layout (`ssp:pkg/tools/export_browser_surge_bundle.py:364`),
and the worker never hard-codes it. The mask is tested on the exported graph:
one export, two masks, against the PyTorch tokenizer at `rtol = atol = 2e-5`
(`ssp:tests/models/test_flow_onnx.py:246-277`; B.4).

##### 5.5 The sampler

| Property        | Value                                                                                             | Citation                                                         |
| --------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Sampler         | Named by the bundle: **`euler`**, forward Euler, one field call a step. The closed set also holds `heun` (2 calls) and `rk4` (4), all fixed step, t from 0 to 1. On this branch, as on the site, the worker is wired to RK4 (`sm/rk4.mjs:13-32`) | `impl@27e2e8db:sm/model/manifest.json:1120`; `sm/samplers.mjs:1-7`, `:44-48` |
| Step size       | `dt = fround(1 / steps)`; t and the half-step times are rounded to float32 each time              | `sm/rk4.mjs:19`, `:23-25`, `:28`                                 |
| Steps           | 200, declared by the bundle and used when a run names none; the menu's second entry runs 20; 1–20000 allowed | `impl@27e2e8db:sm/model/manifest.json:1121`; `worker.mjs:167`; `SurgeSoundMatch.ts:12`, `:39` |
| Field calls     | `steps` under Euler, 200 at the bundle's setting (`4 × steps` under RK4, the site's 800); each call evaluates four branches | `impl@27e2e8db:sm/samplers.mjs:44-48`; `ssp:pkg/models/flow_onnx.py:178-185`        |
| Guidance        | `v = Σ wᵦ · vᵦ` over unconditional, sketch-only, content-only, full                              | `ssp:pkg/models/flow_onnx.py:186`, `:20`                         |
| Weights         | From mode and the two strengths, computed on the host                                             | `sm/guidance.mjs:5-12`; `worker.mjs:190-191`                     |
| Defaults        | Mode `both`, content 2, sketch 2, seed 17, all three groups                                       | `SurgeSoundMatch.ts:59-62`, `:66-69`                             |
| Noise           | 92 standard-normal draws: mulberry32 uniform generator, Box–Muller, stored as float32            | `sm/fdn/noise.mjs:3-25`                                          |
| Where seeded    | On the main thread; the worker receives the noise, never the seed                                 | `SurgeSoundMatch.ts:163`                                         |
| State checks    | Every field output and every new state must be a finite float32 vector of width 92               | `sm/rk4.mjs:1-6`, `:22-27`                                       |
| Loop | The velocity graph computes the guided velocity at one `(x, t)`: it evaluates the field four times, with and without content, with and without sketch tokens, and contracts the results with `branch_weights`, which the host computes from mode and strengths (Python twin: `ssp:pkg/models/flow_onnx.py:25-48`). The loop and the time grid live in the sampler (`sm/rk4.mjs` here). Between two calls control is back in the worker's JavaScript, which posts progress once per step, shown as "Sampling n/N" | `worker.mjs:192-206` |
| Determinism | For fixed audio, settings and seed every step is a pure function: the noise generator is integer arithmetic plus four `Math` functions, and the graphs have no random operators (Appendix A). The studio reproduced all 89 published values exactly at 200 steps (§1), and three later runs gave the same 20-step error to the last digit (§13). Not established: equality across browser engines, whose `Math` functions may round differently (§12 Q11), and across EPs (Q5) | `impl:e2e/opendaw/state-reset.mjs:46` asserts same seed, same FXP bytes |
| The seed is a browser seed | Not `torch.randn` under the same seed. To replay a browser run in PyTorch the noise vector itself is carried over; the public integration test does it in the other direction | `sm/fdn/noise.mjs:1-2`; `ss:tests/integration/test_browser_surgepy_e2e.py:165-172` |

**Branch weights by mode**, with content strength `c` and sketch strength `s`:

| Mode            | unconditional | sketch-only | content-only | full | At the defaults c = s = 2 | Branches with weight 0 at the defaults |
| --------------- | ------------- | ----------- | ------------ | ---- | ------------------------- | -------------------------------------- |
| `both`          | 1 − s         | s − c       | 0            | c    | (−1, 0, 0, 2)             | 2 of 4                                 |
| `mel_only`      | 1 − c         | 0           | c            | 0    | (−1, 0, 2, 0)             | 2 of 4                                 |
| `sketch_only`   | 1 − s         | s           | 0            | 0    | (−1, 2, 0, 0)             | 2 of 4                                 |
| `unconditional` | 1             | 0           | 0            | 0    | (1, 0, 0, 0)              | 3 of 4                                 |

`both` reproduces training-time guidance, `u + s·(sketch − u) + c·(full −
sketch)` (`ssp:pkg/models/vst_flow_matching_module.py:337-344`).

**Proposed: one field evaluation per call, guidance on the host.** The step
graph is one field evaluation. The host calls it once per branch whose weight is
non-zero and forms the float32 weighted sum in branch order.

| Piece                         | Built                                                                                        | Proposed                                                                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Step-graph signature          | `x`, `t`, `conditioning`, `controls`, `null_controls`, `branch_weights[4]` → guided velocity | `x`, `t`, `conditioning`, `controls` → one branch's velocity                                                                                                          |
| Conditioning-graph outputs    | `conditioning`, `controls`, `null_controls`                                                  | Those three plus `null_conditioning`: the learned token the field substitutes for `None` (`ssp:pkg/models/components/transformer.py:633`), shaped like `conditioning` |
| `branch_weights`              | A graph input, computed by twin functions in Python and JavaScript                           | The same function; its result is used by the host. Under export by declaration (§7.5) it is a table in the manifest                                                   |
| Host integrator, `sm/rk4.mjs` | Calls `field(x, t)` four times per step                                                      | **Unchanged.** Only the worker's field callback (`worker.mjs:197-205`) changes: k calls and a sum                                                                     |

`null_conditioning` has `conditioning`'s shape because the field takes a rank-2
token for `None` and a rank-3 tensor of 8 slots for real content, and one
fixed-shape input must serve both, so the token is expanded over the slots. The
guidance sum leaves the graph, so it is covered by a trajectory test and not by
the per-call test (§8). On the shipped graph cut into single-branch graphs the
92 numbers are bit-identical and a stage takes 1.95 times less time at the
defaults, 1.24 times with three non-zero branches (B.8).

**Why Euler, and why 200 steps.** Measured on `impl/clap-event-contract`
(commit `8c69e90e`): `reference.wav`, 8 seeds, WebGPU, each row's own Surge
render scored against the target sound
(`impl@27e2e8db:docs/results/samplers-2026-12-08.md:6-12`, `:19-27`).

| Finding | Numbers | Where |
| --- | --- | --- |
| At equal graph calls no sampler is measurably closer to the target | Euler minus RK4, mel MAE: −0.002 ± 0.003 at 800 calls, −0.002 ± 0.002 at 200, −0.001 ± 0.004 at 80; profile distances within 0.24 dB, under one render's spread | `:79-87`, `:99-102` |
| Below 80 calls RK4 is the one that fails | At 40 calls RK4 (10 steps) is at mel MAE 0.34, Euler (40 steps) at 0.17 | `:90-92`, `:103-106` |
| Euler at 200 steps against the site's RK4 at 200 | A quarter of the calls: 3.6 s against 14.9 s on WebGPU, 31 s against 121 s on WASM. Same pitch on 8 of 8 seeds; largest parameter difference 5.6 × 10⁻³ | `:33`, `:38`, `:55`, `:60`, `:84` |
| The step count is not singled out | Euler at 200, 80 and 50 steps cannot be told apart on the sound; at 40 the pitch differs on one seed of eight; at 20 the mel MAE slips to 0.22 against 0.17. So the count stays at 200, the checkpoint's own `test_sample_steps` (§9.2) | `:84`, `:87`, `:89`, `:92`, `:95`, `:107-108` |
| Limits | One input sound; no listening test; uniform time grid only | `:118-120` |

**Two samplers.** Only RK4 has a PyTorch twin. The bundle's Euler is held to its
own recorded row, and the RK4 path to the site's published record (§8 L3). The
RK4 sampler exists in Python (`rk4_step`, `integrate_flow`,
`ssp:pkg/models/vst_flow_matching_module.py:434-488`) and in JavaScript
(`sm/rk4.mjs`), the two kept equal by test, not by construction. The copy in `sm/` has
no tests of its own; they stayed in synth-setter (`ss:pkg/web/rk4.test.mjs`; §12
R4).

| Difference | Python | JavaScript | Gap closed by |
| --- | --- | --- | --- |
| Time arithmetic | `dt` is a Python float (`:475`) | `dt` and every time value rounded to float32 | The integration tests' tolerance (§8 L2, L2p) |
| Time warp | A hook, `_warp_time`, that subclasses may override (`:479-480`, `:1141`) | None | The exporter refusing any class but the base one (`ssp:pkg/models/flow_onnx.py:207-208`) |
| Last step | Special-cased for an endpoint-parameterised model (`:481`) | Not special-cased | The same refusal |

###### One sampler shape across the six ablation arms

The six arms of the 2M-step ablation
(`ssp@7f042ba7:pkg/configs/experiment/surge/ablation/`) are sampled by this
sampler, unchanged: an arm file overrides the model group, the sketch profile or
the sketch loss and nothing of the sampler (`…/ablation/joint_mel_2m.yaml:6-14`,
`…/cond_same_l_2m.yaml:6-9`).

**The joint arms do not integrate the sketch when sampling.** That is a
training-time path. Among the methods the sampler reaches, the joint module
overrides one, the hook that builds the control tokens
(`ssp@7f042ba7:pkg/models/joint_sketch_flow_matching_module.py:606-628`): the
conditional branch holds the reference sketch at a fixed sketch time and the
unconditional branch is the same noise draw at sketch time zero.
`forward_joint`, which returns a sketch velocity, is called in training and
validation only (`:438`, `:487`), and the time warp is the base class's identity
(`ssp@7f042ba7:pkg/models/vst_flow_matching_module.py:1167-1168`). So a joint
arm's per-step graph has a conditional arm's inputs and outputs, and what varies
sits in the run-once graph:

| Arm                            | Sketch `[C, 32]` | Groups | Run-once input beside `mel`, `sketch_ctrl` | Per-step graph |
| ------------------------------ | ---------------- | ------ | ------------------------------------------ | -------------- |
| A1 conditional, `music`        | 386              | 3      | `sketch_keep [1, 3]`                       | As shipped     |
| A5 conditional, `music_mel`    | 514              | 4      | `sketch_keep [1, 4]`                       | Same           |
| A3 conditional, `music_same_l` | 642              | 4      | `sketch_keep [1, 4]`                       | Same           |
| A2 joint, `music`              | 386              | 3      | `sketch_noise [1, 386, 32]`                | Same           |
| A6 joint, `music_mel`          | 514              | 4      | `sketch_noise [1, 514, 32]`                | Same           |
| A4 joint, `music_same_l`       | 642              | 4      | `sketch_noise [1, 642, 32]`                | Same           |

The widths are 386 plus a 128-channel mel group or a 256-channel SAME-L group
(`ssp@7f042ba7:pkg/conditioning.py:49`, `:54`, `:95-124`). The joint rows are
inferred: no exporter for a joint arm exists on any branch. The SAME-L arms also
need a feature graph nobody has exported (§12 Q21). Widths and an input name are
data, **but only after a generalisation pass**: today the path refuses five of
the six arms by literal.

| Guard                                                | Where                                                  | Refuses                                       |
| ---------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------- |
| `type(model) is not VSTFlowMatchingModule`           | `ssp:pkg/models/flow_onnx.py:207`                      | The three joint arms (B.9)                    |
| `sketch.profile != "music"`, 386 controls, 32 frames | `ssp:pkg/tools/export_browser_surge_bundle.py:231-236` | The four arms with a fourth group             |
| Manifest check: `music`, 386, 32, three groups       | `worker.mjs:59-71`                                     | The same four                                 |
| The literal `[1, 386, 32]` and the fixed input names | `worker.mjs:185-189`                                   | The same four, and any arm fed `sketch_noise` |
| The fixed file list                                  | `worker.mjs:73-79`                                     | A SAME-L feature graph                        |

Only A1 passes all of them. The count "three of six" in §4 is the flow exporter
alone, on the ablation branch (B.9). One guard is worse than a refusal: the
conditioning wrapper on the shipped line calls `_control_token_branches`
directly (`ssp:pkg/models/flow_onnx.py:82`), not the hook the joint module
overrides. On a merged tree, relaxing the type check alone would export a joint
arm with the base class's tokens and report success (inferred: the two files are
on diverged branches, §12 R12).

##### 5.6 What leaves the worker

| Item | Detail |
| --- | --- |
| The record | `params` (the raw 92), `patch` (decoded), `fxp`, `audio`, `normalizedMelMae`, `neuralInferenceMs`, the backend names and three provenance digests copied from the manifest (`worker.mjs:238-266`). `neuralInferenceMs` spans the conditioning call and the RK4 loop and excludes the frontend, the sketch graph and the render (`:184`, `:207`). On `impl/clap-event-contract` the record gains `events` (the two lists), `delivered` (the events as read back from the host's queue) and `queueCapacity` (`impl@27e2e8db:worker.mjs:276-279`) |
| What the studio reads | `record.patch.parameters`, the note and the backend; the rest is dropped (`SurgeSoundMatch.ts:46-49`, `:174-178`). On this branch nothing reads `fxp`. On `impl/clap-event-contract` the studio reads `record.events`, the backend, the sampler, the step count and the FXP, whose state becomes the new device's plugin state (`impl@27e2e8db:SurgeSoundMatch.ts:272-278`, `:315`) |
| The worker renders before it replies | After sampling it renders four seconds of audio from the predicted patch and runs the frontend a second time, for a mel error the studio never shows (`worker.mjs:212-237`), and ships the audio, the mel, the sketch and the FXP as plain arrays through structured clone (`:248-255`) |
| The parameter list | Exactly the decoder's output for the 89 `synth` entries |
| `fxp` | The worker engine's saved state after loading the base preset and setting the predicted parameters (`sm/engine/runtime.mjs:234-249`): a Surge XT chunk preset, `CcnK`, `FPCh`, a big-endian payload length at byte 56 and the `sub3` payload from byte 60 (`:21-27`; `SurgeSoundMatch.ts:56-57`). The base preset `sm/model/preset.fxp` is 52,662 bytes, payload 52,602. The implementation branch reports the worker's FXP for the reference sound as 52,665 bytes with a 52,605-byte chunk, and that writing it as state alone leaves 0 of 557 elements differing (`impl:e2e/opendaw/sound-match.mjs:84`) |
| Which Surge wrote the FXP | **A different binary than the plugin the studio hosts**: `sm/engine/surge-xt.clap.wasm` (6,467,500 bytes, SHA-256 `7bd7c8ae…`) against `sm/plugin/surge-xt.wclap.wasm` (6,619,566 bytes, `d6102b33…`). Both are Surge XT 1.3.4 (`sm/README.md:11`, `:13`) |

##### 5.7 The event path

The path the two lists take through the host on `impl/clap-event-contract`. On this
branch the site's host still runs; §13's Differences table states field by field
what it does instead, and D18 argues the interface.

**Parameter events.**

| Hop | What happens | Where |
| --- | --- | --- |
| 1 | The event head maps the decoded `synth` entries to `{param_id, value}`, and the parameter table to the id space the bundle was made for, `{param_id, name}` | `impl@27e2e8db:sm/events.mjs:25`, `:40-42` |
| 2 | The worker passes `events` and `idSpace` to `renderSurge` | `impl@27e2e8db:worker.mjs:234-243` |
| 3 | Before the engine loads, the runtime refuses a list with a missing field, a field the host has no place for (a `name` on a parameter event: "as given" would silently drop it), a non-finite value, an id twice, an id outside the id space, or more than 1024 events in the two lists | `impl@27e2e8db:sm/engine/runtime.mjs:55-65`, `:74-94`, `:124-139` |
| 4 | It loads the base preset as plugin state, then checks against the live plugin that every declared id exists under its declared name and that every value is inside the range the plugin declares for that id | `impl@27e2e8db:sm/engine/runtime.mjs:348-356`, `:217-244`; `host.c:291-302` |
| 5 | It calls `ss_push_param(0, id, value)` per entry, in list order, before the plugin is started. The call fills a `clap_event_param_value_t` with a null cookie and wildcards for note, port, channel and key, and returns a status; a full queue is 0, and the runtime throws on it | `impl@27e2e8db:sm/engine/runtime.mjs:357-366`; `host.c:221-236` |
| 6 | The queue is what the host exposes as its `clap_input_events`; the first `sh_render` hands it to `plugin->process()` and then empties it | `wasm.patch:1253-1270`, `:1424-1428` |
| 7 | The plugin walks the queue in order and applies each event with `setParameter01`, or `setMacroParameter01` for a macro | `wasm.patch:725-734`, `:953-965` |

**Note events.**

| Hop | What happens | Where |
| --- | --- | --- |
| 1 | The event head takes the key and the window from the table entries that carry `field`, puts the window in time order, converts it to frames inside the clip, and completes both events from the bundle's `noteEvent` block. A constant the bundle leaves out is left out of the event | `impl@27e2e8db:sm/events.mjs:8-36` |
| 2 | The runtime refuses a note event that lacks one of the seven fields or carries another, a field outside its domain (§5.0), and a list not sorted by time | `impl@27e2e8db:sm/engine/runtime.mjs:17`, `:95-110` |
| 3 | Each render call is one 32-frame block. Before the call whose block holds an event's time, the runtime calls `ss_push_note(type, time − blockStart, note_id, port_index, channel, key, velocity)`: the subtraction is the only arithmetic. The host writes the seven values into a `clap_event_note_t`, with no default, and returns a status | `impl@27e2e8db:sm/engine/runtime.mjs:8`, `:283-305`; `host.c:238-252` |
| 4 | Before each render call the runtime reads the queue back through `ss_queue_read` into the record's `delivered`: what the plugin is handed, not what was sent. Without it "the host supplied nothing" could only be inferred | `impl@27e2e8db:sm/engine/runtime.mjs:248-267`, `:306`; `host.c:254-289` |
| 5 | The plugin plays or releases the note with the event's channel, key, velocity and note id | `wasm.patch:925-945` |

**What the path does and does not do.**

| Aspect | On `impl/clap-event-contract` |
| --- | --- |
| The host build | **Rebuilt in this repository; no longer the site's binary.** The private build compiles the patch's demo host with state load and save added (`ssp:pkg/surgewasm/host.c:4-5`; `ssp:pkg/surgewasm/build.mjs:179-182`). `surge-host.mjs` and `surge-host.wasm` are now built from a copy of that file plus the event calls, and the engine manifest records its source, new digests and `host.abi: 2`, which the runtime requires (`impl@27e2e8db:host.c:4-8`, `:201-208`; `sm/engine/manifest.json:14-28`; `sm/engine/SOURCE.md:18-20`; `sm/engine/runtime.mjs:9`, `:163`). The engine, `surge-xt.clap.wasm`, is the site's file. The implementer reports that the unedited `host.c` reproduced the shipped host byte for byte under emsdk 6.0.9; that was not repeated for this document. A re-sync from the site must carry the rebuild (G7). The host never calls `params.flush` |
| When the parameters apply | They are queued before the plugin starts and no block is rendered ahead of frame 0, so the whole list lands at the top of the first block: **at frame 0, not before it**. A note in that block sounds different from the same note after one settling block: RMS 0.00522 against 0.00601, four runs each, run-to-run spread up to 0.00028. Eight settling blocks give 0.00594, and a note 312 blocks later is unaffected, 0.00601 against 0.00607 (`impl@27e2e8db:e2e/opendaw/clap-events.test.mjs:228-257`; `e2e/opendaw/results/run-2026-12-08-clap-event-contract.log:351-352`). What the contract should say is open (§12 Q41) |
| `setParameter01` is not evidence of a normalised interface | Hop 7's setter takes a fraction. It is Surge's internal setter, and a plain CLAP value reaches it unconverted only because Surge's wrapper declares `min_value = 0` and `max_value = 1` for every parameter (`wasm.patch:447-448`). The site's runtime guards with that literal, "must be normalized to [0, 1]" (`sm/engine/runtime.mjs:73-75`). The guard here is the contract's: each value against the range the live plugin declares, so that 1.5 is refused naming `[0, 1]` (`impl@27e2e8db:sm/engine/runtime.mjs:235-243`; `e2e/opendaw/clap-events.test.mjs:198-199`). No plugin with another range has been tried (§12 Q28) |
| The note call | `ss_push_note` carries the whole event. The read-back equals the list field for field; a bundle declaring channel 2, note id 5 and velocities 0.5 and 0.25 delivers exactly those; a note-on of velocity 0 is silent, where a host constant would have sounded it (`impl@27e2e8db:e2e/opendaw/clap-events.test.mjs:162-189`; `e2e/opendaw/clap-events.mjs:102-109`, `:145-147`). The runtime no longer binds `sh_note` or `sh_set_param` (`sm/engine/runtime.mjs:191-215`); both remain in the binary and still drop without a word at a full queue (`e2e/opendaw/clap-events.test.mjs:218-220`) |
| Note timing | `header.time` is honoured to the plugin's 32-frame block (§5.0). Since a render call is one such block, the site's convention (time 0, pushed before the block) and the contract's (`time − blockStart`) sound a note-on at the same frame. **The note-off moved**: the site's host ceils it to the next block (`sm/engine/runtime.mjs:184-188`); it now takes effect in the block that holds it, up to one block earlier. For the reference sound's note-off at frame 103460 that is 103456 instead of 103488, by the block arithmetic (`impl@27e2e8db:e2e/opendaw/results/run-2026-12-08-clap-event-contract.log:72`). Parameters and saved state do not depend on it. A `time` in the last partial block is delivered, because the loop renders the padded clip (`sm/engine/runtime.mjs:288-293`); on the site's host an end in the last 16 frames produced no note-off (derived, §13) |
| A full queue | MIDI shares the queue (`wasm.patch:1400`), and the limit is per render call (§5.0). The runtime refuses 1025 events before the engine loads; 1024 pass and all 1024 reach the plugin; at the host, a push to a full queue returns 0 and the runtime throws (`impl@27e2e8db:sm/engine/runtime.mjs:79-83`, `:299-303`, `:360-364`; `host.c:223-226`, `:243-244`; `e2e/opendaw/clap-events.test.mjs:206-224`; `e2e/opendaw/clap-events.mjs:134-135`) |
| What `clap_param_info` pins | The id space and the value range (§5.0). Not what a value means: taper, unit and label are `value_to_text` on a live plugin (`clap:ext/params.h:275-284`). Whether a parameter is discrete only if the plugin sets `CLAP_PARAM_IS_STEPPED` or `CLAP_PARAM_IS_ENUM` (`:134-136`, `:203-206`); Surge's wrapper sets neither (`wasm.patch:452-466`), so here the struct cannot tell a switch from a knob. `id` is stable for one plugin build only, which is why the studio matches by name first (`SurgeSoundMatch.ts:190`), and `name` "does not need to be unique" (`clap:ext/params.h:244`) |
| Verifying against the plugin | The runtime checks id, name and range against the live plugin when it renders (hop 4). **Proposed**: the export records each entry's `min_value`, `max_value` and flags as read from the plugin, and the loader compares them with the live plugin before it sends anything. synth-setter already reads these from a native CLAP (`ss:pkg/data/vst/clap_introspect.py:251-273`; row type `ss:pkg/data/vst/clap_map.py:21-32`) |
| This is the computation side | The lists are how the worker's own engine receives a patch, so that it can render audio and save an FXP (§5.6). They are not how a patch reaches the device on a track: the sibling's design creates a device whose `plugin-state` is the predicted patch and sends the plugin no parameter event (`opendaw-integration.md` §6.4, D4). The code on this branch writes the base preset as `plugin-state` and then sets box values through openDAW's parameter adapters (`SurgeSoundMatch.ts:192-215`); `impl/clap-event-contract` does what the sibling says, with the state the worker's engine saved (`impl@27e2e8db:SurgeSoundMatch.ts:272-275`, `:315`) |

______________________________________________________________________

#### 6. The Runtime

§5 says what is computed; this section says where it runs and under what
control. §6.1 to §6.3 are built on this branch; §6.4 is built on
`impl/clap-event-contract`.

##### 6.1 The worker

`SurgeSoundMatch.ts` creates one module Worker from
`/sound-match/surge/worker.mjs` on first use and keeps it for the page session
(`SurgeSoundMatch.ts:70`, `:129-138`). The worker and everything it imports are
the site's files, unmodified; the studio adapts to their message protocol
(`:42-49`, `:133`, `:162-166`; §2.4). The worker is never terminated. It retains
the bytes of `conditioning.onnx` and `velocity.onnx`, 163.9 MB, for a possible
WebGPU session, on top of whatever the WASM sessions hold
(`worker.mjs:102-104`); asking for WebGPU adds a second pair of sessions beside
the WASM pair instead of replacing it (`:107-130`). One match runs at a time: a
second is rejected at once with "A sound match is already running"
(`SurgeSoundMatch.ts:149`). Three of these statements no longer hold on
`impl/clap-event-contract`: `worker.mjs` is edited and the engine host rebuilt
(§5.7; `impl@27e2e8db:sm/README.md:17-18`, `:33-45`), a worker that dies is
terminated and replaced, and a second match waits behind the first (§6.4).

##### 6.2 Backend and threads

The studio's `auto` setting tries WebGPU when the browser reports an adapter and
falls back to WASM if that run fails; `wasm` and `webgpu` force one
(`SurgeSoundMatch.ts:140-146`, `:167-173`). WebGPU applies to the conditioning
and velocity graphs only; frontend and sketch always run on WASM. With
per-operator CPU fallback disabled (§2.1), a run labelled `webgpu` ran wholly on
the GPU EP or failed. A failed WebGPU attempt costs its whole duration before
the WASM run starts. The record's `neuralCpuFallback` is the literal `false`,
not a measurement (`worker.mjs:246`). The WebGPU path has never produced a
recorded result: both result files say `wasm` (§1), and the e2e script removes
`navigator.gpu` unless told otherwise (§3.4; §12 Q5). The WASM EP runs on one
thread (`worker.mjs:9`), inherited from the site; more are available and unused
(§2.2; D10).

##### 6.3 Model delivery

The weights travel inside the four `.onnx` files; there is no separate weight
file. The worker fetches the manifest and then each file from the directory next
to it, streams progress to the dialog, aborts a download that stalls for 60 s,
and compares each file's SHA-256 with the manifest before using it
(`worker.mjs:14-50`, `:55-58`, `:72-89`). Nothing is stored: 203 MB is requested
per page session, and no file here sets cache headers (§2.3; §12 Q9). The
manifest itself is fetched without a digest and is the trust root
(`worker.mjs:56-58`): integrity rests on the origin serving a matching set,
which detects corruption and partial deploys and nothing else. The manifest's
`bytes` field is not checked (`:81-87`). §9.1 lists what pins each file.

##### 6.4 Cancellation and worker-failure handling

**On this branch** a run cannot be stopped and a dead worker is never noticed.
`exchange` settles only on a `complete` or `error` message, there is no abort
parameter and no `terminate` call, and `session.busy` clears only when that
promise settles (`SurgeSoundMatch.ts:112-127`, `:149-150`, `:179-181`): a crash
leaves "A sound match is already running" until the page is reloaded.

**Built on `impl/clap-event-contract`, under the owner's rule: do exactly what
openDAW does for its other neural workers, nothing more and nothing less.** The
first table is openDAW's behaviour, copied. The second is what the
implementation added beyond it: **three deviations from the rule**, each with
the reason given for it. D12 has the decision.

| # | What openDAW does | In openDAW | Here |
| --- | --- | --- | --- |
| 1 | The dialog's cancel aborts an `AbortController`. A run that ends as an abort closes the dialog and says nothing; any other failure is notified, here as "Sound Match failed: …" | `app/src/service/TempoDetection.ts:42-59` | `impl@27e2e8db:WclapDeviceEditor.tsx:283-294` |
| 2 | The signal is tested before each dispatch to the worker, never inside a call | `lib/inference/src/EngineHost.ts:55`, `:76`, `:212-216`; `lib/inference/src/tasks/TempoDetectionTask.ts:89` | `impl@27e2e8db:SurgeSoundMatch.ts:239`, `:253`, `:271` |
| 3 | A step that cannot be stopped is left to finish, and the caller stops waiting for it: a race against the signal | `app/src/service/NeuralDemux.tsx:205-212` | The model load: `impl@27e2e8db:SurgeSoundMatch.ts:226-228`, `:242` |
| 4 | A cancel never terminates or replaces the worker, and nothing times a worker out: outside a death the one `terminate` is `shutdown`, and the file sets no timer | `lib/inference/src/EngineHost.ts:114-121` | One worker serves a cancelled load, a cancelled run and the match after them (`impl@27e2e8db:e2e/opendaw/cancel.mjs:34`, `:55`). No watchdog |
| 5 | A worker that raises `error` or `messageerror` is terminated and forgotten, every waiting call is rejected, and the next call builds a new worker | `lib/inference/src/EngineHost.ts:157-170` | `impl@27e2e8db:SurgeSoundMatch.ts:97-106`, `:195-204`, with openDAW's two messages |
| 6 | One job at a time, through a serial queue | `lib/inference/src/EngineHost.ts:87-105` | `impl@27e2e8db:SurgeSoundMatch.ts:108-113`, `:238`. It replaces the `busy` flag: a second match waits and is not rejected |

| Added beyond openDAW | The reason given | Where |
| --- | --- | --- |
| A `cancel` message to the worker. It sets a flag that the sampling loop tests before each velocity call; the worker replies `cancelled` and the run ends as an abort | openDAW's sampling loops run on the main thread, where the signal is. Ours runs inside the worker as one `run` message, so openDAW's check has nowhere to happen | `impl@27e2e8db:SurgeSoundMatch.ts:184`, `:250-251`, `:268-270`; `worker.mjs:17-19`, `:222`, `:297-298`, `:308`, `:314` |
| One macrotask yield in the worker before each velocity call | On the WASM backend a velocity call resolves without one, so the `cancel` message waits for the whole run: with the yield removed, `cancel.mjs` failed and the run completed (the implementer's measurement, kept in the code comment). WebGPU delivers the message without it | `impl@27e2e8db:worker.mjs:20-26`, `:221` |
| `event.preventDefault()` on the worker's `error` event | Unprevented, an uncaught error in the worker also reaches the studio's `ErrorHandler`, whose fatal dialog stops the app (observed by the implementer). openDAW's own inference worker has the same exposure (`lib/inference/src/EngineHost.ts:167-168`) | `impl@27e2e8db:SurgeSoundMatch.ts:197-201`; `e2e/opendaw/worker-death.mjs:65` |

**What copying exactly leaves.** None of these is a deviation; each follows from
the rule or is older than it.

| Consequence | Evidence |
| --- | --- |
| **A worker that dies without raising `error`, as one killed for memory may, is not noticed.** Nothing times it out: the pending exchange never settles, the dialog stays, and the queue waits behind it until reload | **Reasoned from the code, not tested** (`impl@27e2e8db:SurgeSoundMatch.ts:108-113`, `:170-193`) |
| A cancel outside the sampling loop (the load, the feature graphs, the render) stops nothing: the phase runs to its end. The dialog still closes on the click | `impl@27e2e8db:e2e/opendaw/cancel.mjs:30-34`; the one test of the flag is `worker.mjs:222` |
| A worker script that fails to load shows "Inference worker crashed: undefined", because that event has no `message`. openDAW's string would read the same | `impl@27e2e8db:e2e/opendaw/worker-death.mjs:37`; `e2e/opendaw/results/run-2026-12-08-clap-event-contract.log:384` |
| After a death the next match builds a new worker and loads the model again | `impl@27e2e8db:e2e/opendaw/worker-death.mjs:71-72` |
| **The WebGPU-to-WASM fallback retries contract errors.** Under `auto`, `automatic()` reruns on WASM any WebGPU failure except an abort or a dead worker, so a refused event list is refused a second time (`ready,error,error`) and the failure takes twice as long. Older than this branch (`SurgeSoundMatch.ts:167-171`); left | `impl@27e2e8db:SurgeSoundMatch.ts:260-266`; `e2e/opendaw/results/run-2026-12-08-clap-event-contract.log:97`, `:106` |

**Tests** (`impl@27e2e8db:e2e/opendaw/run.sh:40-41`; recorded run
`e2e/opendaw/results/run-2026-12-08-clap-event-contract.log`): `cancel.mjs`, 15
checks (a cancel during the load, one while sampling, then a match on the same
worker, which answered 0.71 s after the click; `:372`, `:380`), and
`worker-death.mjs`, 21 checks (a script that cannot be loaded, an uncaught
exception thrown inside the real worker while it samples, then a match on a new
worker; the failure showed 0.78 s after the kill; `:392`, `:405`).

______________________________________________________________________

#### 7. Exportability

G1 is a property to verify and then protect.

##### 7.1 Definition

An export is **clean** when all of these hold:

| Check | Holds when |
| --- | --- |
| 1 | `torch.onnx.export` is called on an `nn.Module` whose `forward` is the model's own code or a thin wrapper that only selects and combines the model's modules. No function or attribute of the model is replaced at export time. |
| 2 | The written file is used as written. Nothing rewrites, prunes, renames or merges nodes afterwards. |
| 3 | The graph imports only the default ONNX domain, has no model-local functions, and passes `onnx.checker.check_model`. |
| 4 | The graph contains no control-flow operators (`Loop`, `Scan`, `If`) standing in for logic that belongs on the host (§5.5). |
| 5 | The exported graph agrees with the PyTorch module on the same inputs within the stated tolerance (§8). |
| 6 | The target runtime can load it: every operator has a kernel in the EP used. |

##### 7.2 What was verified

Three objects that are not the same thing: the public exporter (two graphs), the
private exporter (four graphs, the one that produced what is shipped), and the
shipped files themselves.

| Check | Public exporter (`ss:`)                                                       | Private exporter (`ssp:`)                                                                                                                                                                              | The shipped graphs                                                                                                                                         |
| ----- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Yes, by reading: two wrappers, no patching (`ss:pkg/models/flow_onnx.py:51-128`, `:192-226`) | Yes, by reading: four wrapper or feature modules, no attribute of the model replaced (`ssp:pkg/models/flow_onnx.py:51-186`; `ssp:pkg/models/music_frontend.py:51-339`). The feature modules are reformulations (D6) | **Yes for every line the export touched**: all 62 recorded source frames match the committed code (B.5). Not provable for the uncommitted part of the tree (Q1) |
| 2     | Yes: the exporter's last act is the rename (`ss:pkg/models/flow_onnx.py:176-177`) | Yes, by reading: after the four exports the bundle exporter only renames, copies the preset, hashes and writes the manifest (`ssp:pkg/tools/export_browser_surge_bundle.py:349-391`)                  | **Yes for `sketch.onnx` and `frontend.onnx`**: a re-export has identical node topology and identical initializers but for one last-bit buffer (B.5). **Not checked** for `conditioning.onnx` and `velocity.onnx`, which need the checkpoint (Q1) |
| 3     | Yes on its output, small model (B.3)                                          | Yes on its output: default domain 18, 0 functions, checker passes, for all four wrappers and both feature modules (B.3, B.5)                                                                           | Yes, all four (Appendix A)                                                                                                                                 |
| 4     | Yes (B.3)                                                                     | Yes (B.3)                                                                                                                                                                                              | Yes, all four (Appendix A)                                                                                                                                 |
| 5     | Yes on a small random model: 42 tests passed (B.1)                            | Flow graphs: yes on a small random model, 38 tests passed. Feature graphs: the module-versus-native tests that need no private storage passed (4); the graph-versus-module test needs private storage and did not run (B.4)       | Feature graphs: **yes, measured**: 1.0e-5 and 6.7e-5 against the private modules (B.5). Flow graphs: **not shown** (Q2)                                    |
| 6     | ORT Web WASM, in public CI only                                               | ORT Web WASM, in private CI only (`ssp:.github/workflows/browser-surge-wasm-e2e.yml:118-133`); an operator allow-list for the feature graphs (`ssp:tests/models/test_music_frontend.py:36-68`)         | WASM: yes, they load and run (`docs/results/`; and on the live site). WebGPU: **unknown** (Q5)                                                             |

**Verdict.** The bar is: no graph surgery, no monkey-patching, no custom
operators, no hand-edited graphs. **The private exporter meets it**, and for two
of the four shipped files that is demonstrated by re-export. It meets it with
accommodation: the feature graphs are exportable because their PyTorch source
was written to be, in six places (D6). That is a legitimate way to be clean,
since the workaround lives in reviewable, tested model code and not in a graph
edit, but "exports cleanly" should be read as "exports cleanly *from modules
written for export*", not as "the training code exports as is". The first six
rows below are those reformulations of the feature code:

| Accommodation                              | Written as                                                                                                       | Where                                                                                         | Stated reason in the code                                                  | Class                                                                                                  |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| STFT (mel)                                 | A strided 1-D convolution against window-scaled DFT kernels                                                      | `ssp:pkg/models/mel_frontend.py:81-85`, `:100-103`                                            | "exports without an STFT operator and runs on ONNX Runtime Web" (`:34-35`) | Operator avoidance in model code. Counts against a strict G1                                           |
| STFT (loudness, centroid)                  | The same construction, two more kernel sets                                                                      | `ssp:pkg/models/music_frontend.py:44-48`, `:203-222`                                          | "using exportable convolutions" (`:210`)                                   | Same                                                                                                   |
| torchaudio's 44.1-to-16 kHz resampler      | A strided convolution with torchaudio's own kernel, copied out at construction                                   | `ssp:pkg/models/music_frontend.py:174-181`, `:225-236`                                        | "frozen ... sinc kernel" (`:121`, `:228`)                                  | Same                                                                                                   |
| PESTO's constant-Q transform               | A strided convolution with PESTO's trained kernels, copied out at construction                                   | `ssp:pkg/models/music_frontend.py:155-172`, `:290-294`                                        | None given                                                                 | Same                                                                                                   |
| Adaptive mean and max pooling to 32 frames | An explicit loop of 32 slices, each reduced by mean or max                                                       | `ssp:pkg/models/music_frontend.py:303-321`                                                    | "without an ONNX adaptive-pool op" (`:306`)                                | Same                                                                                                   |
| PESTO's inference path                     | Only the activation path: the encoder is deep-copied, the confidence and frequency heads are dropped             | `ssp:pkg/models/music_frontend.py:169`, `:282-300`                                            | "without confidence or frequency paths" (`:285`)                           | A partial re-implementation of a third-party model, guarded at `:163-168`                              |
| Sketch keep mask                           | Exported as float32 and thresholded in the wrapper                                                               | `ssp:pkg/models/flow_onnx.py:78-82`                                                           | See D14                                                                    | Interface accommodation to the host (D14). Does not touch the model                                    |
| Guidance                                   | Re-implemented in the wrapper as stack-and-`einsum` instead of exporting the model's own `build_guided_velocity` | `ssp:pkg/models/flow_onnx.py:178-186` vs `ssp:pkg/models/vst_flow_matching_module.py:337-350` | —                                                                          | A second implementation of guidance, held equal by test (`ssp:tests/models/test_flow_onnx.py:102-146`) |

For the mel STFT the reformulation is the same code in both repositories (§5.1);
the private tree applies the construction to two more spectra, a resampler and a
constant-Q transform, and adds the pooling reformulation, none of which exist
publicly. Whether any of the six is still *necessary* was not tested (§12 Q16).
The export tests emit two kinds of warning, neither a workaround: a
deduplication pass skips one initializer that is also a graph input, and a
`FutureWarning` comes from a tree-spec helper inside PyTorch (B.1, B.4).

##### 7.3 What keeps the model exportable

Each row is a constraint the private PyTorch code respects today and a future
change would have to keep respecting.

| #   | Constraint                                                                                          | Where it is enforced or relied on                                                                                                                                                                                                                                                                                                                      | A change that would break it                                                                                                                                                                                                                                                                                                        |
| --- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The model is exactly `VSTFlowMatchingModule`, velocity-parameterised                                | `ssp:pkg/models/flow_onnx.py:207-208`                                                                                                                                                                                                                                                                                                                  | A subclass that overrides `_velocity_field` or `_warp_time` (`ssp:pkg/models/vst_flow_matching_module.py:1141-1145`); two that override the first exist (`ssp:pkg/models/vst_flow_finetune_module.py:405`, `ssp:pkg/models/vst_flow_ram_module.py:278`), and so do the joint arms (D16); endpoint parameterisation                  |
| 2   | Mel conditioning; with or without sketch tokens                                                     | `ssp:pkg/models/flow_onnx.py:209-213`; the bundle adds parameter spec, width and sketch grid (`ssp:pkg/tools/export_browser_surge_bundle.py:223-236`)                                                                                                                                                                                                  | A new conditioning type; a sketch profile other than `music`, 386 controls, 32 frames                                                                                                                                                                                                                                               |
| 3   | Evaluation mode, on CPU                                                                             | `ssp:pkg/models/flow_onnx.py:211-212`                                                                                                                                                                                                                                                                                                                  | Exporting in train mode. In the public tree the tokenizer applies a *random* median filter only when training (`ss:pkg/models/components/sketch_tokens.py:143-154`) and the choice would be frozen at export; the private tokenizer at `af62302e` has no training-only branch (`ssp:pkg/models/components/sketch_tokens.py:79-105`) |
| 4   | Finite float32 inputs of fixed rank; the sketch already on the control-token grid                   | `ssp:pkg/models/flow_onnx.py:219-238`                                                                                                                                                                                                                                                                                                                  | float64 or integer inputs; a sketch on another frame grid                                                                                                                                                                                                                                                                           |
| 5   | Python branches depend only on configuration, `None`-ness and tensor *rank*, never on tensor values | `ssp:pkg/models/components/transformer.py:584`, `:591`, `:633`, `:644`, `:661`; the tokenizer's profile branch, `ssp:pkg/models/components/sketch_tokens.py:92-97`                                                                                                                                                                                     | `if t > 0.5:`, `.item()`, a data-dependent early exit: baked in at one value, or an export error                                                                                                                                                                                                                                    |
| 6   | Value-dependent choices are tensor operations                                                       | The group mask is a multiplication (`ssp:pkg/models/components/sketch_tokens.py:103`) and the threshold a comparison (`ssp:pkg/models/flow_onnx.py:82`); the pitch threshold and two guards are `torch.where` (`ssp:pkg/models/music_frontend.py:275-277`, `:338`). Tested with two masks on one export (`ssp:tests/models/test_flow_onnx.py:246-277`) | Turning the mask into Python-side slicing of the channel list (D14 (e))                                                                                                                                                                                                                                                             |
| 7   | No randomness on the inference path                                                                 | Conditioning dropout draws `torch.rand` only when no keep mask is given (`ssp:pkg/models/components/transformer.py:584-587`); the export passes explicit tokens (`ssp:pkg/models/flow_onnx.py:180-183`)                                                                                                                                                | Stochastic sampling inside `forward`; an SDE sampler                                                                                                                                                                                                                                                                                |
| 8   | The sampler's logic that is *not* exported has a JavaScript twin                                    | `sm/rk4.mjs`, `sm/guidance.mjs:3-4`                                                                                                                                                                                                                                                                                                                    | Any change to `rk4_step`, `integrate_flow` or the guidance formula without the same change in JavaScript                                                                                                                                                                                                                            |
| 9   | Loops in exported code have a trip count fixed at construction                                      | The pooling loop runs over `self.output_frames`, a Python `int` (`ssp:pkg/models/music_frontend.py:314-318`), so it unrolls into 32 fixed slices                                                                                                                                                                                                       | A loop over a tensor-valued count                                                                                                                                                                                                                                                                                                   |
| 10  | Every operator exists in opset 18 and in the EPs used                                               | The inventory in Appendix A; the allow-list at `ssp:tests/models/test_music_frontend.py:36-68`                                                                                                                                                                                                                                                         | A layer that exports to a new operator type: the model's own `norm="rms"` option (`ssp:pkg/models/components/transformer.py:263-273`), a fused attention op, an FFT                                                                                                                                                                 |
| 11  | Forward-path type checks tolerate the exporter                                                      | Appendix B.3: they pass under `dynamo=True`, fail under the tracer                                                                                                                                                                                                                                                                                     | Falling back to the tracer; a stricter check on a value the exporter makes symbolic                                                                                                                                                                                                                                                 |
| 12  | Third-party models are the versions the reformulations were written for                             | The PESTO guard, `ssp:pkg/models/music_frontend.py:163-168`                                                                                                                                                                                                                                                                                            | A PESTO release with a different kernel width, output size or shift: fails at construction, loudly                                                                                                                                                                                                                                  |

##### 7.4 What would break "clean", and how it would show

| Event                                                              | First visible as                                                                                     | Breaks      |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ----------- |
| `torch.onnx.export` raises                                         | The export test fails                                                                                | G1 check 1  |
| The export succeeds only after editing model code for the exporter | A diff in `ssp:pkg/models/` (or `ss:pkg/models/`) whose only motive is export, beyond the modules already written for it (D6)                                               | G1 check 1  |
| A post-processing step appears between export and publish          | Code between `ssp:pkg/tools/export_browser_surge_bundle.py:349` and `:391` that opens a graph; or a re-export whose topology differs from the published file (the B.5 comparison) | G1 check 2  |
| A non-default domain or a model-local function appears             | Appendix A script: more than one opset import, or `functions > 0`                                    | G1 check 3  |
| `Loop`, `Scan` or `If` appears                                     | Appendix A inventory                                                                                 | G1 check 4  |
| A new operator type appears                                        | Appendix A inventory differs from the table there. Not a failure in itself: it triggers checks 5 and 6 | —         |
| Per-call parity exceeds 2e-5                                       | `ssp:tests/models/test_flow_onnx.py:146`                                                             | G1 check 5  |
| An EP cannot load the graph                                        | Only in a browser: session creation fails (`worker.mjs:94-101`, `:116-134`)                          | G1 check 6  |

The Appendix A inventory is the cheap tripwire: one script over files already in
the repository. The stronger one is the topology comparison of B.5: re-export
and compare nodes and initializers, ignoring the path metadata. It is the only
check that can detect a post-export edit.

##### 7.5 Proposed: export by declaration

**Proposed. Nothing in §7.5 exists in either repository**; a prototype ran on
small random-weight models (B.10). The built exporter accepts exactly one class
(§7.3 row 1). D16 argues the decision and says which architectures the protocol
serves; §10 puts it in front of a model from outside the team.

**What the framework exports.** Not arbitrary PyTorch models: any model that
satisfies the fixed contract of §5.0. Its input and output are the contract's,
so the model does not describe them. It declares its inside: how it decomposes
into graphs, and the tensors that cross between them. The exporter, the manifest
writer and the verifier read only the declaration and the contract; the browser
loader reads only the manifest. The decomposition can be declared in content,
not in shape: a model chooses what is in `once` and `step`, how many branches
there are and what each is fed, but the shape (features, then once, then a host
loop over one step graph with a linear combination) is fixed by the framework,
and a model that needs another is outside it (D16).

```python
@dataclass
class Graph:
    module: nn.Module         # plain forward(); no control flow, no RNG
    inputs: dict[str, Tensor] # name -> example, in forward() order
    outputs: list[str]

@dataclass
class ExportDeclaration:
    once: Graph               # runs once per match
    step: Graph               # ONE field evaluation: (state, time, *feeds)
    branches: dict[str, dict[str, str]]  # branch -> {step input: once output}
    guidance: dict[str, dict[str, tuple[float, float, float]]]
        # mode -> branch -> (const, per content, per sketch)
    host_inputs: dict[str, str]  # once input -> a contract input (below)

class ExportableFlow(Protocol):
    def export_declaration(self, batch) -> ExportDeclaration: ...
    def sample_batch(self, batch, *, noise, content_cfg_strength,
                     sketch_cfg_strength, sample_steps): ...  # the reference
```

| Field | What it says | Why the contract cannot fix it |
| --- | --- | --- |
| `once`, `step` | The decomposition: two modules, with the names and shapes of the tensors they exchange | These are the architecture |
| `branches` | Which run-once output feeds which step input, per guidance branch | Conditioning schemes differ in what a branch is |
| `guidance` | Branch weights as coefficients affine in the two strengths | Same |
| `host_inputs` | Which contract input feeds each run-once input | A model may use the mel alone, or the mel and the sketch, or want seeded noise |

`host_inputs` takes values from a closed list, because the inputs are the
contract's: `feature:mel` and `feature:sketch`, the two feature tensors computed
from the contract's audio by the graphs that exist (§5.1); `group_mask`; and
`gaussian`, seeded noise of the declared shape. A name outside the list is
refused. What a model does not declare, and what fixes it instead: the audio
grid and the feature graphs (the contract and the dataset); the state width (the
spec's `encodedWidth`); the decode into events and the note's constant fields
(written by the exporter from the spec and the dataset's render settings, §5.3);
the base preset (§5.0).

**The gate tests the contract, not the class.** Today's gate, `type(model) is
not VSTFlowMatchingModule` (`ssp:pkg/models/flow_onnx.py:207`), rejects a
conforming model for a reason unrelated to conformance. Its replacement has four
parts, and none names a class. CPU and evaluation mode (`:211-212`) are not
conformance; the export command sets them.

| # | Check | Passes when | Replaces |
| --- | --- | --- | --- |
| 1 | The declaration exists | The model has `export_declaration` and `sample_batch`; the declaration builds on an example batch | The type identity test |
| 2 | Its inputs are the contract's | Every `host_inputs` value is on the closed list; every run-once input has one; the feature shapes are those of the existing feature graphs | The `conditioning != "mel"` test (`:209-210`) and the bundle tool's profile literals (`ssp:pkg/tools/export_browser_surge_bundle.py:231-236`) |
| 3 | Its state is the spec's | The step graph's state input and its output are `[1, W]`, `W` the consumed spec's encoded width | Nothing: assumed today |
| 4 | Its output is the contract's | A host sampler driven by the declaration alone runs 8 steps from the contract's inputs, equals `sample_batch` (the trajectory check below), and its end state decodes into two valid event lists (§10.5) | The `parameterization != "velocity"` test (`:207`), and what the type test guarded: a subclass that warps time or changes the last step (§5.5) disagrees with the host sampler and fails here |

**The manifest, schema version 2**, carries what the built worker hard-codes, so
that one loader serves any model: graph roles, names and shapes; `branches` and
`guidance`; `hostInputs`; `sampler`; `sketch.groups[]` with channel ranges; the
`note` constants; `parity`; `weights`; and `shape`, the registered execution
shape, one value today, `encode-once/velocity-loop`, which the loader refuses by
name when it has no code for it (D16, the field survey). §10.6 has the field
table and what each field replaces in the worker.

| Check | When | Computed from | Replaces |
| --- | --- | --- | --- |
| Contract gate | Inside the export call, first | The four checks above | The exact-type gate |
| Graph hygiene gate | Inside the export call | Each written graph: one default-domain opset, no functions, no `Loop`, `Scan`, `If`, no random operator, `onnx.checker` | Appendix A's script, run by hand (§7.4) |
| Per-graph allclose against the module | Inside the export call | `Graph.module` on the example inputs and on a second random input, at `parity.graph` | L1's hand-written tests. The second input catches a value baked in at trace time |
| Trajectory allclose against `sample_batch` | Inside the export call | A NumPy host sampler driven by the manifest alone, 8 steps, two strength pairs | Nothing today at export time |
| Event-list validity | Inside the export call, and in the code-free checker | The trajectory's end state, the manifest's `parameters[]` and `noteEvent`, the plugin's recorded ranges (§10.5) | Nothing today |
| Real-browser parity | CI | The existing test, parameterised by the manifest instead of naming one class, one profile and one strength pair | `ssp:tests/integration/test_browser_surge_wasm_e2e.py:114-147`, which calls `VSTFlowMatchingModule.load_from_checkpoint` and `sample_batch` at 2e-3 for one model |

**Automatic verification is generated, not written per model**: every check
below is computed from the declaration, the contract and `sample_batch`; §10.4
has the hygiene rules and §10.5 the tolerances. The prototype (B.10) used
`"feature:<graph>" | "gaussian" | "group_mask"` for `host_inputs` and had no
contract gate and no event-list check; its results on graphs and trajectories
stand.

______________________________________________________________________

#### 8. Parity

"Parity" is used for several comparisons that are not interchangeable. L1 to L2p
compare with PyTorch; L3 and L4 compare with a published record.

| Layer | Compares                                                                                             | Against                                                 | Quantity                                             | Tolerance                                                          | Model and runtime                                    | Where                                                                                                                                                       | Run for this document?                                                                                      |
| ----- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| L1    | One call of each exported flow graph, sketch and baseline variants                                   | **The PyTorch module**                                  | Conditioning tokens; guided velocity at one `(x, t)` | `rtol = atol = 2e-5`                                               | Small random-weight model; onnxruntime Python, CPU   | `ssp:tests/models/test_flow_onnx.py:102-146`, `:177-207`, `:246-277`, `:573-628`; public twin `ss:tests/models/test_flow_onnx.py:92-133`                    | Yes, both: passed (B.1, B.4)                                                                                |
| L1f   | The feature modules                                                                                  | **The native extractors** (librosa, torchaudio, PESTO)  | Normalised mel; sketch controls                      | `rtol = atol = 2e-4`                                               | Private modules in PyTorch                           | `ssp:tests/models/test_music_frontend.py:129`, `:159-160`, `:178`, `:194`; public mono twin at `atol = 1e-3`, `ss:tests/models/test_mel_frontend.py:93-111` | Partly: the sketch-versus-native tests passed (3 cases); the two that need the statistics did not run (B.4) |
| L1g   | The exported feature graphs                                                                          | **The feature modules**                                 | Same                                                 | 2e-4 mel, 3e-4 sketch                                              | onnxruntime Python                                   | `ssp:tests/models/test_music_frontend.py:213-241`                                                                                                           | The test needs private storage. **The same comparison was made on the shipped files**: 1.0e-5 and 6.7e-5 (B.5)           |
| L2    | The public browser sampler: two-graph export, ORT Web, JavaScript RK4                                | **PyTorch `sample_batch`**, same noise                  | The 92-vector                                        | `rtol = atol = 2e-4`                                               | Checkpoint `87a0fcb2…`, 8 steps; ORT Web WASM        | `ss:tests/integration/test_browser_surgepy_e2e.py:165-182`                                                                                                  | No: needs private storage access                                                                                         |
| L2p   | The private browser path end to end: four-graph bundle, the site's worker, ORT Web, the Surge engine | **PyTorch feature code and `sample_batch`**, same noise | Mel, sketch controls and the 92-vector               | `atol = 2e-3`, `rtol = 1e-3` features; `rtol = atol = 2e-3` vector | Checkpoint `d20cd4c3…`, 8 steps; ORT Web WASM        | `ssp:tests/integration/test_browser_surge_wasm_e2e.py:127-147`                                                                                              | No: needs private storage, SurgePy, Chromium                                                                             |
| L3    | The studio's worker                                                                                  | **The site's published record**, when the run names RK4; the bundle's Euler against **its own recorded row** | 89 decoded parameter values                          | 0 on WASM, 1e-4 on WebGPU, asserted (`impl@27e2e8db:e2e/opendaw/sound-match.mjs:25-27`, `:85`) | Shipped graphs, 20 or 200 steps; ORT Web             | `impl@27e2e8db:e2e/opendaw/lib.mjs:41-59`; `e2e/opendaw/run.sh:51-52`; on this branch reported, not asserted: `e2e/opendaw/sound-match.mjs:106-113` |
| L4    | The shipped graphs under a different runtime                                                         | **The site's published record**                         | Same 89 values                                       | None set; 2.2e-5 observed, decode included                         | Shipped graphs, 20 and 200 steps; onnxruntime Python | Appendix B.2                                                                                                                                                | Yes                                                                                                         |

##### What each layer does and does not show

| Layer | What it shows, and what it does not |
| --- | --- |
| L1 | **L1 is a numerical check of the *exporter***, on a model with the production architecture and toy dimensions (`ssp:tests/models/test_flow_onnx.py:20-60`). It says nothing about the shipped weights. |
| L1f and L1g | **L1f and L1g together justify D6's reformulations.** L1f says the rewritten modules equal the native feature code; L1g says the exported graphs equal the modules. The measurement made here is L1g on the shipped files, on one sound (B.5). |
| L2 and L2p | **L2 and L2p are the links to PyTorch on a real checkpoint, and they cover different things.** L2 uses the checkpoint the shipped manifest records but the public two-graph export, with features computed in Python (`ss:tests/integration/test_browser_surgepy_e2e.py:26`, `:149-163`). L2p uses the private four-graph bundle and the site's own worker, exactly the code path that is shipped, but on the exporter's *default* checkpoint, `d20cd4c3…` (`ssp:pkg/configs/browser_surge.yaml:1`; `ssp:tests/integration/test_browser_surge_wasm_e2e.py:43`, `:55-58`), not the shipped `87a0fcb2…`. How the two checkpoints relate is not recorded (§12 Q18). Its tolerance is also ten times looser than L2's. |
| L3 | **L3 is a check against the website's published record, not against PyTorch.** The record is the output of the same worker code and the same ORT binary on the same input. A zero error shows three things: the copy is faithful, the computation is deterministic, and the studio's wiring (audio decoding, noise, settings) feeds the worker what the site feeds it. It would be zero even if the ONNX graphs disagreed with the PyTorch model. It also checks the checkpoint digest (`e2e/opendaw/sound-match.mjs:110`) and records the note without comparing it (`:114-115`). On this branch the script asserts nothing (§3.4; §12 R8). |
| L4 | **L4 does not isolate the runtime.** Same graphs and integrator arithmetic, different ORT build, *and a different audio decode*: max abs error 2.2 × 10⁻⁵ over the 89 values at 200 steps, mean 1.4 × 10⁻⁶, the same pitch, and a note window within 5 × 10⁻⁷ s (B.2). B.8 separates the two causes. The vendored WASM binary, fed the reference sound as plain 16-bit PCM over 32768, is 2.29 × 10⁻⁵ from the record; fed the samples Chromium's decoder produces, which differ in 46,034 of 352,800 values by up to 1.5 × 10⁻⁶, it lands on the record exactly. Native onnxruntime given those same samples and the same noise is within 4.6 × 10⁻⁶ of the WASM build in the raw 92-vector at 20 steps. So most of L4's figure is the decoder. At 20 steps the error against the 200-step record is 0.00238 on every path: that is discretisation and should not be read as an inference error. |

##### The gap, as it now stands

For the two feature graphs the link to PyTorch is measured. For the flow graphs
the evidence is strong but circumstantial: the code that produced them is
identified line by line, that code passes L1, and the same code passes L2p in
private CI on another checkpoint. **What is still missing is one number: the
shipped `conditioning.onnx` and `velocity.onnx` against checkpoint `87a0fcb2…`**
(§12 Q2). The weight record (**Proposed**, §9.4) closes a neighbouring gap
without that run: it shows the graphs *contain* the checkpoint's weights, which
with L1 is most of the same statement.

______________________________________________________________________

#### 9. The Handoff

##### 9.1 What crosses, and how each file is pinned

```
 PRIVATE REPOSITORY (ssp:)                              PUBLISHED
 ─────────────────────────                              ─────────
 checkpoint.ckpt ─┐ (pickle; sha256, md5, bytes,
 stats.npz ───────┤  step, epoch pinned in config)
 base preset ─────┤
 source revision ─┘
        │ export_browser_surge_comparison  (or _bundle)
        ▼
 build/surge-models/<id>/   4 × .onnx, preset.fxp, manifest.json
        │                   one directory per model, + catalog.json
 Surge XT 1.3.4 ─► surgewasm/build.mjs ─► build/surge-engine/
 npm onnxruntime-web 1.29.0 ─► node_modules/…/dist
 site sources (web/surge, web/poster, rk4, guidance, …)
        │ export-site.mjs  (copies; edits nothing)
        ▼
 build/surge-site/ ──► cp, rm 3 graphs + 2 ORT binaries ──► Pages
        │                    those five ───────────────────► public store
        │                                                   (by redirect)
        │ copy by hand (sm/README.md only)
        ▼
 THIS REPOSITORY  sm/                                   BROWSER CHECK
 model/manifest.json ─────────────────────► contract fields; no digest
 model/*.onnx (Git LFS), model/preset.fxp ► SHA-256 == manifest
 engine/manifest.json ────────────────────► version, commit, emsdk
 engine/*.wasm, *.mjs ────────────────────► SHA-256 == manifest
 ort/* ───────────────────────────────────► no digest
 **/*.mjs ────────────────────────────────► no digest
```

Sources: `ssp:pkg/tools/export_browser_surge_comparison.py:152-194`,
`ssp:pkg/web/surge/export-site.mjs:108-163`, and the guide
`ssp:docs/guides/surge-wasm-sketch-evaluation.md:24-31`, `:88-93`.

| Property of the pipeline | Basis |
| --- | --- |
| Every input is digest-pinned before it is read | Checkpoint by SHA-256, MD5, byte count, training step and epoch (`ssp:pkg/tools/export_browser_surge_comparison.py:116-137`); statistics by SHA-256 (`:164`); preset against the parameter map (`ssp:pkg/tools/export_browser_surge_bundle.py:273-275`) |
| The site assembly copies and never transforms, so `sm/model/` is byte for byte what the exporter wrote | `ssp:pkg/web/surge/export-site.mjs:71-83`, `:154-162`. From outside: the live manifest equals `sm/model/manifest.json`, and the one graph the site serves directly, `frontend.onnx`, hashes to the manifest's value (B.6) |
| A bundle is never half-written | A staging directory published by one rename: the flow graphs (`ssp:pkg/models/flow_onnx.py:240-247`), then all six files (`ssp:pkg/tools/export_browser_surge_bundle.py:290-305`) |

| Artefact | Bytes (`ls -l` where no manifest has them) | Pinned by | Checked at run time | Citation |
| --- | --- | --- | --- | --- |
| `model/*.onnx`, four files | 202,958,480 in all; per file in §5.1 | Model manifest; Git LFS oid | SHA-256 on load | `sm/model/manifest.json:1115-1136`; `worker.mjs:80-88` |
| `model/preset.fxp` | 52,662 | Model manifest | Same | `sm/model/manifest.json:1124-1127` |
| `model/manifest.json` | 24,179 | **Nothing** | Contract fields only | `worker.mjs:56-71` |
| `model/surge-base-values.json` | 21,291 | **Nothing**; not in the manifest; added in this repository | No | `SurgeSoundMatch.ts:102` |
| `engine/surge-host.{mjs,wasm}`, `surge-xt.clap.wasm` | 8,399,151 | Engine manifest | SHA-256 on first render; source commit and emsdk checked | `sm/engine/manifest.json:13-23`; `sm/engine/runtime.mjs:93-127` |
| `engine/manifest.json` | 878 | Constants compiled into `runtime.mjs` | Version, commit, emsdk must equal the constants | `sm/engine/runtime.mjs:1-3`, `:97-104` |
| `ort/*` (3 files) | 25,867,628 | **Nothing** but the README's version line | No | `sm/README.md:12` |
| `surge/*.mjs`, `rk4.mjs`, `guidance.mjs`, `sketch_groups.mjs`, `fdn/noise.mjs`, `engine/runtime.mjs` | — | **Nothing** but the README's commit line | No | `sm/README.md:3-5` |

##### 9.2 What the two manifests record

| Field of `sm/model/manifest.json` (schema 1) | Meaning | Read by | Lines | Written from (`ssp:pkg/tools/export_browser_surge_bundle.py`) |
| --- | --- | --- | --- | --- |
| `paramSpecName`, `encodedWidth` | Parameter spec and vector width | Worker contract check; studio for the noise length | `:3-4` | The registered spec |
| `parameters[]` | 91 entries (§5.3): name, offset, width, target, kind, range; for synth entries, CLAP id and native name | Decoder | `:5-1091` | The registered spec and the Surge parameter map (`:195-213`, `:361`) |
| `sketch` | Profile, group order, 386 controls, 32 frames, pitch zero threshold | Worker contract check and mask order | `:1092-1102` | The checkpoint's sketch contract (`:362-370`) |
| `sampleRate`, `frames`, `channels` | 44100, 176400, 2 | Worker; studio for decoding | `:1103-1105` | — |
| `sampling` | Steps 200, content and sketch guidance 2.0; with the three stages also `sampler`, `euler` | **Nobody** on this branch. The worker reads `sampler` and `steps` (`impl@27e2e8db:worker.mjs:165-167`); the two guidance values are still unread | `:1106-1110` | The checkpoint's hyper-parameters `test_sample_steps`, `test_cfg_strength`, `test_sketch_cfg_strength` (`:374-378`). `sampler` is this repository's addition |
| `encodedRange`, `parameters[].field`, `noteEvent` | Not in the site's file: the range the tensor is read on, which note field an entry is, and the note constants (§5.0, §5.3) | The decode stage | `impl@27e2e8db:sm/model/manifest.json:5-8`, `:1083`, `:1093`, `:1112-1118` | This repository |
| `surge` | `nativeReferenceVersion` 1.3.4, `wasmTargetVersion` 1.4.0 | **Nobody** | `:1111-1114` | Two constants (`:71-72`, `:379-382`) |
| `files{}` | SHA-256 and byte count per file | Worker (digest only) | `:1115-1136` | Hashing what was just written (`:383-386`) |
| `checkpointSha256`, `statsSha256`, `gitRevision` | Provenance of the weights, the mel statistics and the exporting source | Copied into the record; the e2e script compares the first | `:1137-1139` | Passed in after the checkpoint was verified (`:387`, `:425-435`); a hash of the statistics file (`:388`); `git rev-parse HEAD`, with `-dirty` when `git status --porcelain --untracked-files=normal` prints anything (`ssp:pkg/cli/sketch_render.py:479-493`) |

| Field | What to know before relying on it |
| --- | --- |
| `sampling`, `sketch.groups` | The studio hard-codes the sampling defaults and the group list (`SurgeSoundMatch.ts:10`, `:59-62`) and its manifest type has no `sampling` field (`:41`), so a new model with other trained defaults would run at the old ones without complaint. With the three stages the sampler and the step count come from the bundle (`impl@27e2e8db:SurgeSoundMatch.ts:39`, `:60-63`); guidance and groups are still constants (`:84-86`) |
| `surge.wasmTargetVersion` | A constant, not a measurement. The engine shipped is 1.3.4 and says "no 1.4 engine sources are substituted" (`sm/engine/SOURCE.md:7-8`); no code reads the field (§12 Q10) |
| `gitRevision` | `-dirty` says not pristine, not how far: untracked files count, so one stray file in the worktree produces the suffix |
| `checkpointSha256` | A string the exporter was handed. Nothing in the bundle lets a reader check it against the graphs (§9.4) |

**`sm/engine/manifest.json`** records the engine version, the upstream Surge
commit, the digests of the WASM-host backport and a JUCE patch, the emsdk
version and a SHA-256 per file (`:3-23`). Its build command names a path only
the private tree has (`sm/engine/SOURCE.md:13`; `ssp:pkg/surgewasm/build.mjs`).

##### 9.3 The copy relationship, and how drift would be detected

The model files here are **a manual copy of a build output**, identified in
prose by a branch and a commit of a private repository (`sm/README.md:3-5`): no
submodule, download script, lock file or directory digest. That commit names
the *site sources*; only `gitRevision` says the models are 139 commits older.

| Kind of drift | Detected? | By what |
| --- | --- | --- |
| A model file here differs from the manifest here | Yes, at load | "model digest mismatch" (`worker.mjs:86-87`) |
| An engine file here differs from its manifest | Yes, at first render | "Surge artifact digest mismatch" (`sm/engine/runtime.mjs:119-121`) |
| A model file is replaced *together with* its manifest entry | Partly | The e2e script's `sameCheckpoint` compares `checkpointSha256` with the reference record (`e2e/opendaw/sound-match.mjs:110`); a re-export of the same checkpoint passes it |
| The `.onnx` in Git is not the one in the manifest | Yes, by hand | The Git LFS oid is the file's SHA-256 (`git lfs ls-files`), comparable with `sm/model/manifest.json:1115-1136`; matched on 2026-12-08 |
| `sm/ort/` is swapped for another ORT build | **No** | No digest. The parity run would show it only if the result moved |
| A `.mjs` here is edited away from the site's | **No** | Git history only |
| The site ships a newer model than this copy | **Not automatically; by one command** | `curl -s https://synth.tinaudio.com/model/manifest.json \| sha256sum` against `sha256sum sm/model/manifest.json`. Equal on 2026-12-08 (B.6). Nothing runs it |
| A site source file here differs from the site's | **Not automatically; by the same method** | Eleven files compared, all equal on 2026-12-08 (B.6) |
| The graphs were edited after export | **By re-export only** | The topology comparison of B.5. Done for two of four graphs |
| The graphs do not contain the weights `checkpointSha256` names | **No** | Nothing built checks it. The verifier of §9.4 (**Proposed**) does |

**Proposed** (§9.5 step 1): the SHA-256 of every copied file is recorded in a
checksum file and the e2e runner compares, closing the two "No" rows about
local edits; and the same runner makes the one-line manifest comparison above,
which needs only the public site and closes most of Q12.

##### 9.4 Proposed: where the safetensors record sits

**Proposed. Nothing in §9.4 exists in either repository**; the experiments
ran on a small model (B.7); D15 argues the decision. The flow model's trained
weights are published as one `model.safetensors` file with a small JSON config
beside it; that file, not the Lightning `.ckpt`, is what the exporter reads and
what a bundle names as its weights. A safetensors file is a JSON header (per
tensor a name, dtype, shape and byte range, plus an optional string-to-string
`__metadata__` map) and raw tensor bytes. **It carries tensors only**, so it
cannot replace a graph in the browser: it concerns the path *around* the export.

| # | Place it could apply | Today | Proposed? |
| --- | --- | --- | --- |
| 1 | The weights the exporter reads | A Lightning `.ckpt`, unpickled with `weights_only=False` (`ssp:pkg/tools/export_browser_surge_bundle.py:427-429`; `ssp:pkg/tools/export_browser_surge_comparison.py:128`, `:165-167`). The guide warns: "Export trusts the selected checkpoint: do not load untrusted PyTorch checkpoint files" (`ssp:docs/guides/surge-wasm-sketch-evaluation.md:44-45`) | **Yes, as the second stage.** Needs the model to be rebuildable from a config without the checkpoint's pickled hyper-parameters, not yet shown for this checkpoint (Q17) |
| 2 | A weights artefact published beside the ONNX graphs | None. The bundle names its weights only by `checkpointSha256`, the digest of a 481,880,593-byte pickle in a private object store (`sm/model/manifest.json:1137`; `ssp:pkg/configs/browser_surge_comparison.yaml:18-21`) | **Yes, first.** Written into the bundle directory and the object store beside the graphs; recorded in the manifest. **Not** copied into `sm/` and not deployed to the site's pages: the browser never reads it |
| 3 | The pin and drift-detection mechanism between the build and this copy | Per-file SHA-256 in the manifest, checked by the worker (§9.1) | **No.** The copied files are graphs, JavaScript and a runtime; a weight file says nothing about a changed `.mjs` or a swapped `ort/`. This copy gains one manifest field |

| Aspect of the file | Content | Basis |
| --- | --- | --- |
| Tensors | `model.state_dict()` of the `VSTFlowMatchingModule`, key for key, under the module's own names (`encoder.…`, `vector_field.…`, `sketch_tokens.…`), all float32. Shapes are not derivable for the real checkpoint, which could not be fetched; from the shipped graphs the largest are `(3072, 512)` per field layer and `(512, 1536)` per encoder block | House pattern. Small model: 53 of 53 tensors `F32`. The shipped graphs carry the same names under the wrappers' prefixes, `model.encoder.…` and `field.…`, and every weight initializer is float32 (B.7); Q15 |
| Size | **At least 160.5 MB**: the shipped `conditioning.onnx` and `velocity.onnx` hold 13,617,156 and 26,519,684 float32 values, 40,136,840 in all. The real figure is unknown until the file is written: the state dict may hold tensors the export does not use | B.7. The `.ckpt`, 481,880,593 bytes, is almost exactly three times that, which fits weights plus two optimizer moments per weight (an inference) |
| Not included | Optimizer state, so the `.ckpt` is still what training resumes from. The mel statistics, which stay in `stats.npz` under their own digest (`ssp:pkg/tools/export_browser_surge_bundle.py:276-279`, `:388`). The feature graphs' kernels and PESTO's weights, which are not in the checkpoint (D6) | — |

**Exactly one metadata key.** With safetensors 0.8.0 a file written with two or
more metadata keys is not byte-stable: the same tensors and metadata gave 4
different digests in 6 writes with three keys and 6 in 6 with eight, because
the header's key order varies; with one key or none, 6 writes gave 1 digest,
whatever the tensor insertion order (B.7). A weight file pinned by SHA-256
therefore carries one key, `provenance`: a JSON object with sorted keys and no
whitespace variation. Its fields are all properties of the checkpoint, so two
people converting it get the same digest: `checkpoint_sha256`, `training_run`,
`training_step`, `epoch` and `param_spec` from the checkpoint's row in
`ssp:pkg/configs/browser_surge_comparison.yaml:14-19`; `config`, the experiment
config by name (whether the run recorded its resolved config is Q17); and
`schema`, `"1"`. The exporting revision stays in the manifest's `gitRevision`.

| Question | Stage 1 (additive; exporter input unchanged) | Stage 2 (exporter reads the converted weights) |
| --- | --- | --- |
| What reads the `.ckpt` | The bundle exporter, as today | A converter, once per checkpoint. Nothing else |
| What writes the `.safetensors` | The bundle exporter, from the module it has just loaded, into the staging directory before the rename (`ssp:pkg/tools/export_browser_surge_bundle.py:290-305`) | The converter, with `model_config.json` |
| What the ONNX export consumes | The module loaded from the `.ckpt` | The module instantiated from `model_config.json` and filled from `model.safetensors` (pinned by SHA-256; `load_file`, `strict=True`) |
| Why the weight file and the graphs cannot disagree | Same in-memory module, same process | The exporter has no other weight source; the verifier runs as a test |
| Pickle loads after training | One per export | One per checkpoint, ever |
| New graph-touching step | None | None (on a small model: byte-identical graphs, B.7) |

```bash
# Stage 1: also writes model.safetensors, model_config.json, manifest.weights.
uv run python -m synth_setter.tools.export_browser_surge_comparison \
  --output build/surge-models
# Exit 0 and "N of N tensors found", or 1 naming the first tensor not found.
uv run python -m synth_setter.tools.verify_browser_weights \
  --bundle build/surge-models/simple-sketch
# Stage 2: convert once, then export from the pair.
uv run python -m synth_setter.tools.convert_checkpoint \
  --checkpoint "$CKPT" --checkpoint-sha256 "$CKPT_SHA" \
  --output weights/simple-sketch
uv run python -m synth_setter.tools.export_browser_surge_bundle \
  --weights weights/simple-sketch --weights-sha256 "$ST_SHA" \
  --stats "$STATS" --stats-sha256 "$STATS_SHA" --output build/surge-model
```

| Verification, in increasing strength | Command | Proves | Exists? |
| --- | --- | --- | --- |
| The weight file is the pinned one | `sha256sum model.safetensors` against `manifest.weights.sha256` | Identity of the file | The field is proposed |
| The graphs contain these weights | The search in B.7 over `model.safetensors`, `conditioning.onnx`, `velocity.onnx` | Every tensor in the file occurs among the graphs' initializers, bit for bit, as stored or transposed | Prototype only; **Proposed** as `verify_browser_weights` above |
| The weight file came from the checkpoint | The converter re-reads its output and compares every tensor with the checkpoint's before publishing | Conversion was lossless | Proposed; needs the `.ckpt` |

The second check turns `checkpointSha256` from a claim into something checkable
from the artefacts. On a small model all 53 state-dict tensors were found among
the two graphs' initializers: 39 bit-identical as stored and 14 after a
transpose, the 14 being two-dimensional linear weights the exporter stores
transposed for `MatMul` (B.7); the real model is Q15. **The browser and this
repository gain one manifest key**: the worker fetches fixed names and checks
named fields only (`worker.mjs:59-79`), and `model.safetensors` is not copied.

##### 9.5 Migration and sequencing

**Proposed**: a plan, ordered so that each step is useful alone. Steps 2, 15 and
15a are carried out, on `impl/clap-event-contract`; no other step is. Steps 1 to 3
need no change in synth-setter.

| # | Step | Repository | Depends on | Changes results? | Closes |
| --- | --- | --- | --- | --- | --- |
| 1 | Checksum file for every copied file; live-manifest comparison in the e2e runner (§9.3) | This one | — | No | R5, most of Q12 |
| 2 | Cancellation and worker-failure handling as openDAW does them, with three additions (§6.4) | This one | — | No | **Done** on `impl/clap-event-contract`. G4's two requirements and R6, except a worker that dies without an event |
| 3 | Default backend `wasm` (D9); thread sweep (Q4) | This one | — | Only if threads are then changed | Q4, part of Q5 |
| 4 | Declare `safetensors` directly in `pyproject.toml` | synth-setter | — | No | R10 |
| 5 | **Safetensors stage 1**: exporter writes `model.safetensors`, `model_config.json`, `manifest.weights`; verifier tool and its test | synth-setter | 4 | No: the graphs are produced exactly as before | Q15; finding 4 of §1 |
| 6 | Re-export from a clean, committed tree at a fixed path; publish | synth-setter | 5 | **Digests change**; values should not (Q3) | Q1's residue, R1, R9 |
| 7 | Re-copy into `sm/`; re-run L3; record `weights.sha256` | This one | 6 | New digests; parity re-recorded | — |
| 8 | **Safetensors stage 2**: converter; exporter reads the pair | synth-setter | 5, Q17 | No, if Q17's test passes | The G8 pickle metric |
| 9 | One-evaluation step graph with host-side guidance (§5.5), with step 6's re-export | Both | 6 | New digests; values expected bit-identical (B.8, Q19) | Q19 |
| 10 | Merge the ablation line and the exporter line; export by declaration, manifest schema 2, manifest-driven worker, generated checks (§7.5) | Both | 9 | No for the shipped model, if Q20's test passes | R12, Q20; G9 |
| 11 | Feature graphs for the `music_mel` and `music_same_l` profiles | synth-setter | 10 | New models only | Q21 |
| 12 | Publish the bundle contract: the public export command with the contract gate and the hygiene gate, the bundle checker with event-list validation, the manifest schema as a document (§7.5, §10.4–10.6). Needs the exporter public (R16) | synth-setter | 10 | No | Q23, Q32; two G10 metrics |
| 13 | A conforming model with a different architecture through the whole path: the acceptance criterion (§10.9) | Both | 10, 12 | New models only | Q33; G10's acceptance |
| 13a | The joint arms through the whole path: the stretch goal (§10.9) | Both | 10, 11, 12 | New models only | Q22; G9 |
| 14 | A catalog the studio reads, a model picker, hosting and pinning rules (§10.7) | Both | 13 | No for the shipped model, if Q26's test passes | Q26, Q29 |
| 15 | The CLAP capacity guard and range check (§5.0, §5.7) | This one | — | No | **Done** on `impl/clap-event-contract`. Q27; Q28 narrowed |
| 15a | Note events as the contract states them: a host call carrying a whole note event and reporting a full queue, `header.time` honoured, no host default; the shipped model's `noteEvent` constants in its manifest (§5.7; §5.3). Made in this repository, with the engine host rebuilt here, not upstream | This one | — | Parameters: no. Rendered audio: the note-off moves by up to one block (§5.7) | **Done** on `impl/clap-event-contract`. Q34, R17; Q36 in part. Q35 stays open and Q41 is new |
| 16 | A public read-only copy of the training dataset a contributor consumes (§10.2) | synth-setter | — | No | Q24 |

**Migration notes.** Step 5's manifest change is additive, so `schemaVersion`
stays 1. Step 6 changes published digests, and every consumer that pins
`files{}` (the site, the object store, this copy) must move at once, so do 5
and 6 together. Step 8's acceptance test is the B.5 comparison between graphs
exported from the pair and from the `.ckpt`, which training still resumes from.

______________________________________________________________________

#### 10. The Contributor's Path

**Proposed, as a whole.** How a person outside the team ships a model, end to
end. **Today they cannot** (§1 finding 6). Each step says what exists and what
is proposed; §10.9 has the acceptance test, §12 Q22–Q37 the open pieces, D15 to
D18 the reasons. The measure is G10's two metrics: a new architecture lands
with no change to our exporter or runtime, and its correctness comes from a
command the contributor runs. **The contract is fixed and only the architecture
varies** (§5.0): the dataset, the parameter spec and the base preset are inputs
the contributor consumes, not things they supply, and a model for a synth the
project has no dataset for is a project task (D16). The loader can be
manifest-driven only because the execution shape is fixed and registered (§1
finding 7); a model whose sampler is another shape needs a new shape added to
the runtime by a reviewed change, or a sampler inside the graph (§15.9), both
outside this path today.

```
 CONTRIBUTOR                                        PROJECT
 ───────────                                        ───────
 1 model.py: any architecture that
   satisfies the contract (§5.0) and
   declares its inside (ExportableFlow) [P]
        │
 2 use what exists:  dataset ◄── private storage      [E]
                             ◄── public read-only copy [P]
                     parameter spec, base preset       [E]
        ▼
 3 synth-setter-train                  [E] ──► last.ckpt (pickle, stays home)
        │ convert                      [P]
        ▼
   model.safetensors + model_config.json [P]
        │
 4 synth-setter-export-bundle          [P]
        ├─ contract gate, hygiene gate [P]
 5      ├─ each graph ≈ its module     [P]
        ├─ trajectory ≈ sample_batch   [P]
        └─ two valid event lists       [P]
        ▼
 6 bundle/ manifest.json (schema 2)    [P]
           *.onnx  model.safetensors  preset.fxp
        │
 7      └─ pull request: one catalog ──────► check-bundle: reads JSON,
           entry {id, manifest URL,           safetensors, ONNX; runs no
           manifest SHA-256}           [P]    contributor code        [P]
                                              browser smoke test      [P]
                                                     │ merge
                                                     ▼
 8 catalog ─► manifest-driven loader [P] ─► worker, RK4, decode [E]
                 ─► parameter events [E], note events [P as specified]
                 ─► Surge XT render [E]

 [E] exists today    [P] proposed
```

##### 10.1 Write the architecture

**Today.** A model is exportable only if it is exactly
`VSTFlowMatchingModule`, velocity-parameterised, mel-conditioned, in evaluation
mode on CPU (`ss:pkg/models/flow_onnx.py:150-155`;
`ssp:pkg/models/flow_onnx.py:207-212`). The test is type identity, so a
conforming model of any other class fails it (other literals: §5.5).

**Proposed.** A model is exportable if it conforms to §5.0 and satisfies the
`ExportableFlow` protocol of §7.5, a `typing.Protocol`, so no class of ours is
inherited. The exporter builds the model from `model_config.json`, whose
`_target_` names the contributor's class in their package, the way training
already builds any model (`ss:pkg/cli/train.py:647`), so our tree holds no
registry; the runtime and the reviewer see only the bundle (§10.6). D16 argues
this against the alternatives. What is asked of a model:

| Requirement | Why | Checked by |
| --- | --- | --- |
| **Contract.** Its input is the contract's audio, through the feature graphs that exist | §5.0. The features are those of the dataset it trained on (D6) | The contract gate: the declaration names only contract inputs (§7.5) |
| **Contract.** Its state is the parameter spec's encoded width, and its output is the two event lists | §5.0; D18. The exporter writes the decode table from the spec; the model writes none | The contract gate: a trajectory's end decodes into two valid lists (§7.5) |
| **Inside.** Graphs that run once per match plus one step graph that is a single field evaluation, `(state, time, *feeds)` | The host owns the loop, the step count and the guidance (D3, D4, D17) | The trajectory check: a host sampler driven by the manifest alone reproduces `sample_batch` |
| **Inside.** Each graph's module has a plain `forward`: no random draw, no branch on a tensor value, no loop with a tensor-valued count | These fail to export or freeze one value into the graph (§7.3 rows 5, 7, 9) | The hygiene gate, and the comparison on a second random input |
| **Inside.** Randomness is a declared host input | A draw inside a graph cannot be seeded by the host or compared with PyTorch; the joint arms' NumPy draw is what fails after the type check (B.9) | The gate's ban on random operators |
| **Inside.** Fixed shapes, float32, batch 1, weights inline | D5 | The hygiene gate |
| **Inside.** Guidance is a sum of branch outputs with weights affine in the two strengths | So the host can skip a branch whose weight is zero (D4) | The trajectory check at two strength pairs |

**The bound.** "A different architecture" means different networks between the
contract's input and output: any encoder, field, conditioning scheme or number
of guidance branches; not another input, output or sampler (D16). Whether a
one-shot regressor fits as a bundle with no step graph is open (§12 Q30).
**A trap in the names:** `velocity.onnx`, `neural.velocity` and the `velocity`
output tensor are the sampler's vector field (`worker.mjs:198-204`), not note
velocity, which is a field of the note event (§5.0).

##### 10.2 Use the existing dataset and contract

| Consumed | What it is | Where | Available to an outsider today? |
| --- | --- | --- | --- |
| The parameter spec | `surge_simple` (§5.3). Fixes the state width and, through the exporter, the decode table | `sm/model/manifest.json:3-4`; `ss:pkg/configs/synth/surge_simple.yaml:2-3` | Yes: registered in the public repository |
| The base preset | The plugin state every training row was rendered over and every prediction is applied over | `ss:pkg/configs/synth/surge_simple.yaml:5`; copied into the bundle as `preset.fxp` after a digest check against the parameter map (`ssp:pkg/tools/export_browser_surge_bundle.py:121-122`, `:264-273`) | Yes: shipped with every bundle and on the live site (B.6) |
| The note constants | The velocity the dataset's notes were rendered with | `ss:pkg/configs/render/vst.yaml:4`; §5.3 | Yes |
| The feature definitions | Mel and sketch extraction, as trained on and as exported | §5.1, §5.4 | Training side yes; the two exported feature graphs are private (§12 R16) |
| The dataset | Rows of rendered audio with their parameter vectors, as Lance tables | Below | **No** |

| Dataset, in the project's private storage | Rows: train, validation, test | Pinned in |
| --- | --- | --- |
| `surge-simple-lance-1k-2k-2k` | 1k, 2k, 2k | `ss:pkg/configs/experiment/surge/flow_sketch_prelim_base.yaml:18` |
| `surge-simple-lance-440k-20k-20k` | 440k, 20k, 20k | `ss:pkg/configs/experiment/surge/flow_simple_440k.yaml:15`; generated by `ss:pkg/configs/experiment/generate_dataset/surge-simple-lance-440k-20k-20k.yaml:13-17` |
| `surge-simple-surgepy-lance-2m-40k-10k` | 2M, 40k, 10k | `ss:pkg/configs/experiment/surge/flow_sketch_cfg_ablation.yaml:30` |
| `surge-xt-lance-1k-2k-2k` | 1k, 2k, 2k | `ss:pkg/configs/experiment/surge/ffn_smoke.yaml:19` |

Reading them needs private storage credentials "from a project maintainer"
(`ss:docs/getting-started.md:239-240`; not fetchable here either, B.4), **so
the one consumed input an outside contributor cannot get today is the
dataset.** Which one trained the shipped model is not recorded: its experiment
pins the 1k dataset and 10,000 steps (`…/flow_sketch_prelim_base.yaml:18`,
`:27`) and the checkpoint is at step 99,999
(`ssp:pkg/configs/browser_surge_comparison.yaml:16`), so the run used overrides
no committed file holds (§12 Q24). **Proposed:** a public read-only copy on the
store that already serves the graphs. Until then the fallback is to regenerate
the same dataset with the public tool and the Surge XT VST3 (not run):

```bash
uv run synth-setter-generate-dataset \
  experiment=generate_dataset/smoke-shard \
  synth=surge_simple render=vst \
  paths.output_dir=/path/to/output
```

(`ss:docs/guides/adding-a-new-synth.md:283-287`, with `synth=` changed.)
Whether a 440k-row run completes on one machine is not known (§12 Q24).

##### 10.3 Train

**Exists.** `synth-setter-train` (`ss:pyproject.toml:59`) is a Hydra
application over `train.yaml` (`ss:pkg/cli/train.py:739`) that requires a
`datamodule` and a `model` group (`ss:pkg/configs/train.yaml:7-8`); the model
is whatever class the group's `_target_` names (`ss:pkg/cli/train.py:647`).

```bash
# The shipped architecture; needs the pinned dataset, so private storage
# (ss:pkg/configs/experiment/surge/flow_sketch_prelim.yaml:6-12).
uv run synth-setter-train experiment=surge/flow_sketch_prelim
# → logs/{task_name}/{experiment_name}/{run_name}-{timestamp}/checkpoints/
# Needs no dataset, but is another synth and so another contract
# (ss:docs/getting-started.md:184).
python -m synth_setter.cli.train experiment=torchsynth/ffn \
  trainer=cpu trainer.max_steps=5000 trainer.min_steps=null
```

A contributor overrides `model._target_` (their class),
`datamodule.download_dataset_root_uri` (their copy of the dataset), `trainer`
and the logger group, and keeps `synth=surge_simple`
(`ss:pkg/configs/train.yaml:7-19`). **Untested:** that a class in their own
package trains with no file added to ours; configs load from inside the
installed package, so a `_target_` override or an extra config directory is
needed (§12 Q25). Training with our tool is optional: the contract starts at
export, and a safetensors file and a config from any training loop meet it.

##### 10.4 Export

**Exists.** Three commands, each for the one accepted class; the one that
makes what the studio runs is private (§12 R16).

| Command | Repository | Emits |
| --- | --- | --- |
| `synth-setter-sketch … --inference-runtime browser` | Public | Two flow graphs and an input file for the Surge model, served on loopback (`ss:pkg/evaluation/browser_flow.py:123`, `:138`, `:285-289`) |
| `synth-setter-export-browser-fdn-bundle` | Public | Three graphs and a manifest for the pyFDN model family (`ss:pyproject.toml:68`; `ss:pkg/tools/export_browser_fdn_bundle.py:36`, `:147-153`) |
| `python -m synth_setter.tools.export_browser_surge_bundle` | **Private** | The four graphs, preset and manifest that are shipped (§3.1 step 4) |

**Proposed.** One public command that knows no architecture and fails loudly:

```bash
uv run synth-setter-export-bundle \
  --model-config model_config.json --weights model.safetensors \
  --stats stats.npz --output build/my-model
# → build/my-model/: one .onnx per declared graph, model.safetensors,
#   model_config.json, preset.fxp, manifest.json (schema 2)
# → exit 0 only if the hygiene gate and the checks of §10.5 pass
```

**The hygiene gate** runs inside the command on every written graph; today the
same facts are read by hand with Appendix A's script (§7.4).

| Rule | Why | Exists today as |
| --- | --- | --- |
| One opset import: default domain, version 18 | No custom operators or domains (G1) | Appendix A, by hand; asserted in the prototype (B.10) |
| No model-local functions; `onnx.checker` passes | §7.1 check 3 | Same |
| No `Loop`, `Scan` or `If` | Control flow belongs on the host (§7.1 check 4) | Same |
| No random operator | A draw inside a graph cannot be seeded by the host or compared with PyTorch | Asserted in the prototype (B.10) |
| Every input and output has a fixed, positive shape; batch 1; float32 | D5; the loader allocates from the manifest | Read by Appendix A; asserted nowhere |
| Weights inline: no external-data reference | D5; a file from a stranger must not name another file | Not checked |
| Every operator type is on a list the browser runtime is known to run | §7.1 check 6 can otherwise only fail in a browser | An allow-list for the two feature graphs only (`ssp:tests/models/test_music_frontend.py:36-68`); §12 Q32 |

##### 10.5 Validate

**Proposed.** The checks run inside the export command and again in a
standalone checker, both runnable by the contributor with no credentials:

```bash
uv run synth-setter-check-bundle --bundle build/my-model \
  --reference model_config.json     # omit to run the code-free checks only
```

| Check | Against | Tolerance | Needs the contributor's code? |
| --- | --- | --- | --- |
| Each graph on its example inputs and on a second random input | Its PyTorch module | `rtol = atol = 2e-5`, L1's tolerance (§8) | Yes |
| An 8-step trajectory at two strength pairs, by a NumPy host sampler that reads only the manifest | `sample_batch`, same noise | `rtol = atol = 2e-4`, L2's tolerance (§8) | Yes |
| Every tensor in `model.safetensors` is among the graphs' initializers | The weight file | Bit for bit, as stored or transposed (B.7) | No |
| The trajectory's output decodes into two valid event lists: every `param_id` known and used once, every value finite and inside the plugin's declared range; every note event complete, `key` 0–127, `channel` 0–15, `port_index` ≥ 0, `velocity` in 0–1, `time` below the clip's frames, sorted; at most 1024 events in all | The contract (§5.0), through the manifest's `parameters[]` and `noteEvent` | Exact | No |
| Every file's SHA-256 and byte count | The manifest's `files{}` | Exact | No |

A model may declare looser tolerances in the manifest's `parity` field. The
prototype's trajectory error on small models was 2.4 × 10⁻⁷ for all six arms
(B.10). The shipped model has not been held to the first two rows (§12 Q2).

##### 10.6 Package

**Proposed.** A bundle is a directory of published formats: `manifest.json`
(schema 2; pins everything else), `model.safetensors` (§9.4),
`model_config.json` (not read by a browser), one `.onnx` per graph in the roles
`feature`, `once` and `step`, and `preset.fxp`. Today's has no weights and no
config. This is the one table of schema-2 fields; the last column says what
schema 1 (§9.2) has and what literal in the code the field replaces.

| Field | What the loader does with it | Schema 1 today; what it replaces |
| --- | --- | --- |
| `schemaVersion`, `id`, `label`, `license`, `authors` | Refuses an unknown version; shows the rest in a model picker | Version only |
| `shape`: the registered execution shape, one value today, `encode-once/velocity-loop` | Refuses, by name, a shape it has no code for (D16) | No; the worker assumes one without naming it |
| `audio`: sample rate, frames, channels | Decodes the user's file to this grid | Yes (`sampleRate`, `frames`, `channels`) |
| `graphs[]`: role, file, SHA-256, bytes, input and output names, shapes, dtypes | Downloads, verifies, creates a session, allocates tensors, feeds by name | `files{}` only. Replaces the fixed file list, the literal `[1, 386, 32]` and feeding features by position (`worker.mjs:73-79`, `:187`, `:160`) |
| `hostInputs`: for each run-once input, `feature:<graph>`, `gaussian` or `group_mask` | Wires features, draws seeded noise, builds the mask | No. Replaces the implicit knowledge that `sketch_keep` is a mask and nothing else needs noise (`worker.mjs:186-189`) |
| `branches`, `guidance` | Computes branch weights from the two strengths; calls the step graph once per non-zero weight | No. Replaces `sm/guidance.mjs:5-12`, a hand-kept mirror of the Python function, and the two-versus-four special case (`worker.mjs:190-191`) |
| `sampler`: integrator, parameterisation, state width, default steps and strengths | Picks the host integrator; sizes the noise; fills the dialog's defaults | `sampling` and `encodedWidth`, neither default read by the studio (§9.2). Replaces the assumption of velocity RK4 (`sm/rk4.mjs`) and constants in `SurgeSoundMatch.ts:10`, `:59-62`. The sampler's name and step count are built (§5.0) |
| `sketch.groups[]` with channel ranges | Builds the group mask and the drawn-sketch layout | Group names only. Replaces the layout in `sm/surge/author.mjs:14-20` and the 386, 32, 3 check (`worker.mjs:66-68`) |
| `parameters[]`: offset, width, kind, range, target, CLAP id and name. Written by the exporter from the consumed spec, not by the contributor. The decoder knows four `kind`s (`sm/surge/decode.mjs:23-33`); a new spec could need a fifth, which is our loader's work (§12 Q30) | Decodes the vector into the parameter-event list and the predicted note fields (§5.0, §5.3) | Yes |
| `noteEvent`: the note-event fields the model does not learn, as declared constants (`velocity_on`, `velocity_off`, `channel`, `port_index`, `note_id`). The rule that turns the predicted window into `time` is the decode stage's (§5.3) | Completes each note event. The loader supplies no default: a missing field is a refusal (§5.3) | Not on this branch, where the worker's `velocity: 100` and the host's hard-coded channel, port and note id stand in (`worker.mjs:218`; `wasm.patch:1390-1392`). Yes on `impl/clap-event-contract` (`impl@27e2e8db:sm/model/manifest.json:1112-1118`) |
| `synth`: plugin id and version, engine digest, base preset file and digest; per parameter the plugin's declared `min_value` and `max_value` | Refuses a model for a synth or a base preset it does not host; checks ranges against the live plugin | Partly: `surge` versions, read by nobody |
| `parity`: tolerance per check | Nothing in the browser; the checker reads it | No. Replaces tolerances that live only in test files (§8) |
| `weights`: file, SHA-256, bytes | Nothing in the browser; the checker reads it | No (§9.4; D15) |
| `provenance`: exporter revision, statistics digest, training data | Copied into a result record | Yes, as three top-level keys |

##### 10.7 Submit and deploy

What exists is internal; nothing public describes a bundle, checks one or
accepts one.

| Piece | Today | Proposed |
| --- | --- | --- |
| Submission | A YAML list in the private repository, one row per checkpoint with digests (`ssp:pkg/configs/browser_surge_comparison.yaml`) | A pull request that adds one catalog entry and no code: `{id, label, manifestUrl, manifestSha256}` |
| Pinning | Per-file digests in the manifest; the manifest itself pinned by nothing (§9.1) | The entry's digest pins the manifest; the manifest pins every file |
| Checking | None | CI on the pull request, with no secrets, fetches the bundle and runs the code-free rows of §10.5 and the hygiene gate, then a smoke test in a real browser: load, 8 steps, decode into the two event lists, render a non-silent note. Nothing imports the contributor's package or unpickles anything |
| Review | None | A person reads the manifest: licence, declared tolerances, size, which synth. Whether the project re-runs the PyTorch reference, which means running a stranger's code, is undecided (§12 Q23) |
| Hosting | The large files on a public object store, one redirect line per file (`ssp:pkg/web/surge/_redirects:1-3`); the worker loads `../models/<id>/` when given a model id (`worker.mjs:55`) | Files are copied to the project's public store under `models/<id>/` at merge, so a model cannot change or vanish after review. Who pays and the size limit are undecided (§12 Q29) |
| Catalog and discovery | `catalog.json`, written by the comparison exporter (`ssp:pkg/tools/export_browser_surge_comparison.py:177-193`) and read by the private site's comparison page (`ssp:pkg/web/surge/comparison.mjs:646-663`). The studio gets a copy by hand and loads `model/` only (§9.3; `SurgeSoundMatch.ts:55`) | The studio and the site read the catalog and offer the models for the synth they host, in a model picker. A second origin would have to serve the files with CORS (§2.2) |

##### 10.8 Run it in the browser

**Today** a contributor sees nothing of theirs: the worker refuses any manifest
but the two Surge contracts (`worker.mjs:59-71`). **Proposed**: before
submitting, a loopback page over the bundle directory, as the public tool
serves one for the standard model (`ss:pkg/evaluation/browser_flow.py:285-289`),
shows the model's name, a file input, "Sampling n/N", the decoded parameter
list and the rendered note playing; it is the same generic loader the studio
uses, so passing here means passing there. After the merge the model appears in
the Sound Match dialog, and a result names the model and its weights digest.

##### 10.9 Acceptance: a conforming model; stretch: the joint ablation arms

**Acceptance: a conforming model with a different architecture exports with no
new exporter code**, trained on the existing dataset (G10's test). **Stretch:
the three joint arms** (`ssp@7f042ba7:pkg/configs/experiment/surge/ablation/`),
harder than the target: two change the conditioning width, all three add a
sketch loss and draw their own noise (D16). Stretch passes on real checkpoints.

| Stage | Passing means | Today, acceptance model | Today, joint arms |
| --- | --- | --- | --- |
| Declare | The model, in its own file in a package outside our tree, implements `ExportableFlow`; no line of the exporter, checker or worker names it | No protocol exists | No protocol exists |
| Export | The export command exits 0, contract gate and hygiene gate included | Any class but one is refused (`ss:pkg/models/flow_onnx.py:150`) | `ValueError` at the type check; with that bypassed, `.numpy() is not supported` (B.9) |
| Validate | Per-graph and trajectory checks pass at the default tolerances; the trajectory's end decodes into two valid event lists | No command. No such model has been written (§12 Q33) | Prototype on small random-weight models, native runtime (§10.5; B.10). Real checkpoints not fetched (§12 Q20) |
| Package | A bundle with safetensors weights found in its graphs, the existing spec, the existing base preset | Nothing built | Nothing built |
| Load | The manifest-driven loader runs it in a real browser, and still reproduces the published record for the shipped model (§12 Q26) | Not built | Not built. The joint arms and the browser exporter are on diverged branches (§12 R12) |
| No change | `git diff --stat` of our tree for the whole exercise: one catalog entry. For the stretch: adding a fourth arm afterwards touches the arm's file and one catalog entry | — | — |

Failing the stretch does not fail acceptance: the wider-profile arms need a
feature graph nobody has exported for SAME-L (§12 Q21). `joint_music` is the
nearest arm; it still needs a sketch-noise host input the list admits (§7.5).

______________________________________________________________________

#### 11. Failure Modes

"Correct" means the built behaviour is the intended one. **Proposed** handling
is not built. The first four rows are G4's: the middle column is this branch,
the last what `impl/clap-event-contract` does (§6.4).

| Scenario | Consequence today | Handling |
| --- | --- | --- |
| The worker crashes, fails to load, or dies silently mid-run | The studio listens only for `message` (`SurgeSoundMatch.ts:125`): the promise never settles, the dialog never closes, `session.busy` stays set, and every later match fails with "A sound match is already running" (`:149`) until reload | Built for a worker that raises `error` or `messageerror`: it is terminated, the dialog closes with "Sound Match failed: Error: Inference worker crashed: …" and the next match builds a new worker. **A death that raises no event is still not noticed** (reasoned, not tested): openDAW has no watchdog, so there is none |
| The user wants to stop a match | They cannot; a 200-step run holds a core for minutes (§1) | Built: the dialog closes on the click and the worker stops before its next velocity call. Nothing is applied to the device, and the worker is kept |
| A cancel arrives while a `session.run` is executing, or outside the sampling loop | The call cannot be interrupted from outside: ONNX Runtime's JavaScript API takes no abort signal (E6) | Built as far as openDAW goes: the flag is seen before the next velocity call. During the load, the feature graphs and the render nothing tests it, so the phase runs to its end with the dialog already closed. Nothing is terminated |
| A cancel, a worker death or a contract error lands inside the WebGPU-to-WASM fallback | `automatic()` catches every failure of the WebGPU attempt and starts a WASM run (`SurgeSoundMatch.ts:167-171`), so, unhandled, a cancelled match restarts | Built for the first two: it rethrows when the signal is aborted or the worker died (`impl@27e2e8db:SurgeSoundMatch.ts:260-266`). **Not for the third**: a refused event list is run and refused again on WASM, and the failure takes twice as long (§6.4) |
| A model file is corrupt, truncated or from another build | Load fails with "model digest mismatch: <name>" before any session is created (`worker.mjs:86-87`); the studio shows "Sound Match failed: …" (`WclapDeviceEditor.tsx:279-281`) | Correct. The failed load clears the cached manifest promise so the next attempt starts over (`SurgeSoundMatch.ts:135`) |
| The `.onnx` files are Git LFS pointers because `git lfs pull` was skipped | The same digest mismatch: a pointer file's hash is not the model's | The error names the file; `README.md:14` gives the fix |
| A download stalls | After 60 s without a chunk the fetch is aborted with "Download stalled for 60 seconds: <name>" (`worker.mjs:17-24`, `:45`) | Correct; the user retries. Nothing is kept from the partial attempt |
| The manifest describes a model this worker does not know | "unsupported Surge music model contract" (`worker.mjs:59-71`) | Correct and deliberate: a new spec, grid or schema version must come with a new worker |
| WebGPU is chosen and a graph will not load or run on it | "WebGPU neural inference unavailable: …" (`worker.mjs:131-134`). Under `auto` the studio reports it and reruns on WASM (`SurgeSoundMatch.ts:168-171`); under `webgpu` the match fails | Adequate for a load failure. A failure late in a WebGPU run costs that run's time first |
| WebGPU runs to completion with different numbers | A patch that differs from the WASM result by an unknown amount, with nothing flagged | None; unmeasured (Q5). The record's `neuralCpuFallback: false` is a constant (`worker.mjs:246`) |
| A non-finite value appears during integration | The integrator throws "Flow state must be a finite float32 vector of the expected width" at the first bad field output or state (`sm/rk4.mjs:1-6`, `:22-27`) | Correct: no patch from a diverged trajectory. Very large guidance strengths, which the dialog allows up to 200 (`SoundMatchDialog.tsx:175-176`), are the likely trigger |
| The input audio is not four seconds of 44.1 kHz stereo | None visible: the main thread renders any decodable file through an offline audio context fixed at 2 channels, 176400 frames and 44100 Hz, and clamps to [−1, 1] (`sm/surge/audio.mjs:72-89`). What that does to a shorter, longer or differently sampled file is the Web Audio API's behaviour | Implicit. Whether it matches synth-setter's Python preparation (`ss:docs/guides/surgepy-browser-evaluation.md:111-114`) is not checked (Q8) |
| The base preset or a predicted parameter does not fit the worker's engine | The render throws ("FXP state is incompatible with Surge XT 1.3.4", "unknown native Surge parameter id"; `sm/engine/runtime.mjs:237-239`, `:153-160`) and the whole match fails *after* sampling has finished, though the parameters were already known | None; a consequence of the render being inside the worker (§5.6) |
| The two event lists overflow the engine's queue, or a note event is rendered with fields the model did not give | Past 1024 queued events the site's host drops the rest silently and the render is wrong with no error (`wasm.patch:1240-1243`); and every note is rendered at a host-chosen velocity, channel, port and note id, at a host-quantised time (§13 Differences) | None on this branch, where the second happens on every match. Built on `impl/clap-event-contract` (§5.7): more than 1024 events are refused by name and number, a full queue is a status the runtime throws on, and the plugin is handed each note as given |
| A second match is started while one runs | Rejected at once with "A sound match is already running" (`SurgeSoundMatch.ts:149`) | Correct on this branch. On `impl/clap-event-contract` it waits in the queue and runs after the first (§6.4) |
| The tab does not have enough memory | Unknown in detail. The worker holds 203 MB of downloaded bytes during load, keeps 163.9 MB of them afterwards, plus the sessions' own copies, plus a second pair of sessions if WebGPU is used (`worker.mjs:72-104`, `:107-130`) | None; peak memory is unmeasured (Q13). With §6.4 an out-of-memory death that raises `error` ends the run with a message; one that raises nothing still wedges the feature |
| A new model is copied in with different trained defaults or groups | The studio keeps using steps 200, guidance 2/2 and its own group list (`SurgeSoundMatch.ts:10`, `:59-62`). A wrong group name is caught by the worker ("unknown sketch group", `sm/sketch_groups.mjs:6`); wrong defaults are not | Sampler and step count: read from the bundle (§5.0). Guidance and groups: none; read `manifest.sampling` and `manifest.sketch.groups` instead of the constants |
| The site's object store refuses the three large graphs | On the site, the same digest-or-download failure as a missing file, for `sketch.onnx`, `conditioning.onnx` and `velocity.onnx`, which are served by redirect (`ssp:pkg/web/surge/_redirects:1-3`). On 2026-12-08 the redirect targets answered HTTP 401 to `curl` (B.6); whether a browser is treated differently was not tested | Does not affect the studio, which serves its own copies from `sm/model/` (`SurgeSoundMatch.ts:55`). It does affect any plan to re-fetch the graphs from the site instead of from Git LFS, and is why B.6 could hash only `frontend.onnx` from the live site |
| A bundle's weight file and graphs come from different checkpoints (after D15) | A manifest that names one set of weights beside graphs that hold another | **Proposed**: in stage 1 it cannot happen, since both are written from one in-memory module; in stage 2 the verifier (§9.4) is the check, run in the export tool's tests |
| The JavaScript sampler and the Python sampler drift apart | The studio still matches the site exactly (L3) while both disagree with PyTorch | synth-setter's L2 test catches it for the public copy of the files and the private L2p test for the site's copy (`ssp:tests/integration/test_browser_surge_wasm_e2e.py:139-147`); nothing in this repository does (§8) |
| A declaration does not describe what the model's sampler does (after D16) | A bundle that loads, runs and computes something else: a branch wired to the wrong tensor, a guidance coefficient with the wrong sign | **Proposed**: the trajectory check inside the export call compares the manifest-driven sampler with `sample_batch` and refuses to publish on a mismatch |
| An ablation arm's sketch profile has no feature graph (after D16) | The flow graphs export and nothing can feed them from audio in a browser | **Proposed**: the exporter refuses a bundle whose `hostInputs` name a feature graph it was not given (Q21) |

______________________________________________________________________

#### 12. Open Questions & Risks

##### Open questions

| # | Question | Impact | Status | Test that closes it |
| --- | --- | --- | --- | --- |
| Q1 | What code exported the shipped four graphs, and is it clean by §7.1 checks 1 and 2? | G1 for the shipped files | **Largely answered** (table below). Residue: the uncommitted part of the exporting tree, and check 2 for the two flow graphs | Re-export `simple-sketch` from a clean commit with checkpoint `87a0fcb2…` and run the B.5 comparison against `sm/model/conditioning.onnx` and `velocity.onnx`. Needs private storage access to the checkpoint |
| Q2 | Do the shipped graphs agree with the PyTorch checkpoint? | G2: one link is still unmeasured (§8) | **Narrowed.** Feature graphs: yes (B.5). Flow graphs: open | Load checkpoint `87a0fcb2…`; feed the shipped `conditioning.onnx` and `velocity.onnx` the inputs of `ssp:tests/models/test_flow_onnx.py:102-146` at the real shapes; compare with `FlowConditioning` and `FlowVelocity` at 2e-5. Or run L2p with `--checkpoint` set to `87a0fcb2…` |
| Q3 | Is the export byte-reproducible? | Whether a digest can identify "the export of checkpoint X" | **Answered for the feature graphs: reproducible on one machine and path, not across paths or hosts** (B.5). Against the shipped file the differences are the embedded paths and, for `sketch.onnx`, one host-computed buffer at the last bit. Flow graphs: not tested with real weights | Export the flow graphs twice from one checkpoint in one directory, then from a second directory; compare SHA-256, then the B.5 comparison. Repeat across two PyTorch versions |
| Q4 | Does multi-threaded WASM work in the studio's worker, how fast is it, and what does it do to parity? | Up to about 4× on time-to-result (D10) | Open. Native evidence only | Set `worker.mjs:9` to 2, 4, 8; run `node e2e/opendaw/sound-match.mjs fast`; record `neuralSeconds` and `maxAbsError` |
| Q5 | Does the WebGPU path load, how fast is it, and how far is it from the WASM result? | `auto` selects an untested path on any machine with a GPU (D9) | Open. No hardware adapter was available | On a machine with a GPU: `BACKEND=webgpu node e2e/opendaw/sound-match.headed.local.mjs` (an untracked local script; `e2e/opendaw/sound-match.mjs` takes the same variable); record backend, `neuralSeconds`, `maxAbsError` and the adapter the record reports (`worker.mjs:247`) |
| Q6 | How much faster is a velocity graph that evaluates only non-zero branches? | Sets D4's benefit | **Answered**: 1.95× per stage with two non-zero branches, 1.24× with three, results bit-identical, on the shipped graph cut apart (B.8). A re-export is Q19 | — |
| Q7 | What is the time budget for a match, and is 200 steps needed to meet the quality bar? | Sets G6's target. At 20 steps the 89 values moved by at most 0.0024 on the one sound measured, for a tenth of the time | Open. One sound is not evidence of quality | Over a set of target sounds, compare `normalizedMelMae` (`worker.mjs:256`) at 20, 50, 100 and 200 steps |
| Q8 | Does the browser's audio decoding match synth-setter's Python preparation for files that are not already 4 s, 44.1 kHz stereo? | A silent mismatch at the model's input for most user files | Open | Decode a 48 kHz mono file both ways; compare the two `[2, 176400]` arrays and the resulting mels |
| Q9 | Is the 203 MB actually re-downloaded on a second page session? | Decides whether §15.4 is needed | Open | Load, match, reload, match; read transferred bytes in the network panel, on the dev server and on a production host |
| Q10 | What is `manifest.surge.wasmTargetVersion: "1.4.0"` for? | Low: no code reads it. It contradicts the engine's own documentation (§9.2) | **Half answered**: a hard-coded constant (`ssp:pkg/tools/export_browser_surge_bundle.py:72`, `:381`). Why it says 1.4.0 is not recorded | Ask the exporter's author; or `git log -S_WASM_TARGET_VERSION` in the private repository |
| Q11 | Is the seeded noise identical across browser engines? | "Same seed, same patch" may hold only within one engine | Open | Print `gaussianNoise(17, 92)` as hex in Chromium, Firefox and Safari; compare |
| Q12 | How should an upstream model update be noticed and brought in? | The copy silently ages (§9.3) | **Noticing is solved in principle**: the live manifest is public and comparable in one command; it matched on 2026-12-08 (B.6). Bringing it in is still a hand copy | Add the comparison of §9.3 to the e2e runner; decide who re-copies and when (§9.5 steps 1 and 7) |
| Q13 | What is the worker's peak memory, on WASM and with WebGPU? | Possible tab crash on small machines, which today is also a hang (§11) | Open | Chromium task manager or `performance.measureUserAgentSpecificMemory()` during load and sampling |
| Q14 | Does `cores − 1` threads hurt on large machines in the browser as it does natively? | Decides the thread policy for §15.3, and may affect openDAW's existing tasks | Open | Q4's sweep extended to 16, 32 and `hardwareConcurrency − 1` |
| Q15 | **(safetensors)** For the real `simple-sketch` model, is every state-dict tensor found among the shipped graphs' initializers, how large is the file, and is its digest the same on two machines? | Whether D15's verifier is a complete check or a partial one, and the size cost. Small-model answers in §9.4 | Open. Needs the checkpoint | `save_file(model.state_dict(), "model.safetensors", metadata={"provenance": …})` from checkpoint `87a0fcb2…` on two hosts; `sha256sum` both; `ls -l`; then the B.7 check against `sm/model/conditioning.onnx` and `velocity.onnx`, reading the "found / transposed / unmatched" line. Repeat the write with a second safetensors release |
| Q16 | Are D6's reformulations still necessary: does the dynamo exporter map `torch.stft`, torchaudio's resampler and `adaptive_*_pool1d` to operators that ORT Web 1.29.0 runs on WASM and WebGPU? | If yes, most of `music_frontend.py` could go and the strict reading of G1 would hold | Open. The code asserts they are unavailable; nothing tests it | Export a three-line module calling each native operation with `dynamo=True, opset_version=18`; list the operators (Appendix A script); create a session for each in ORT Web with `executionProviders: ["wasm"]` and then `["webgpu"]` |
| Q17 | **(safetensors, stage 2)** Can the model be rebuilt from a recorded config without the checkpoint's pickled hyper-parameters? | Gates D15's second stage. The checkpoint's saved hyper-parameters leave out the encoder (`ssp:pkg/models/vst_flow_matching_module.py:669`), so something else supplies it today | Open | Find the run's resolved config for `flow_sketch_prelim-20260902T044048985Z-…`; `hydra.utils.instantiate` it; `load_state_dict(load_file(...), strict=True)`; export; run the B.5 comparison against the export from the `.ckpt`. Pass = identical topology and initializers |
| Q18 | How do checkpoints `d20cd4c3…` (the exporter's default, used by L2p) and `87a0fcb2…` (shipped) relate? | Whether private CI's end-to-end test says anything about the shipped weights | Open. Both live under the same object-store prefix (`ssp:pkg/configs/browser_surge.yaml:2`; `ss:tests/integration/test_browser_surgepy_e2e.py:28-29`); nothing read says more | Compare `global_step`, `epoch` and `hyper_parameters` of the two files; or ask the owner |
| Q19 | Does a *re-exported* one-evaluation step graph of the real model give bit-identical results, with the null token expanded over 8 slots, and does the studio in a browser land on the record with it? | Whether D4 keeps the exact zero or needs a tolerance | Open. Cut graphs under Node: yes (B.8). Re-export of a small one-slot model, native: yes (B.10) | Export D4's graphs from checkpoint `87a0fcb2…`; run B.8's harness on them; then `node e2e/opendaw/sound-match.mjs full` with the changed field callback |
| Q20 | Do the real ablation checkpoints export through a declaration and pass the generated checks, and does `simple-sketch` exported that way keep its topology? | Whether G9 holds on real models | Open. Toy models only (B.10); the checkpoints could not be fetched | Per arm: export by declaration, hygiene gate, per-graph and trajectory allclose. For `simple-sketch`, the B.5 comparison against the shipped conditioning graph |
| Q21 | Can the SAME-L encoder be exported cleanly, loaded by ORT Web, and at what size? And is the pooled-mel block a few nodes on the existing frontend, as it looks? | Gates the two SAME-L arms, and the two mel arms, in a browser | Open. Nothing tried | Export the encoder with `dynamo=True, opset_version=18`; Appendix A's script; create a WASM session; compare with PyTorch on the reference sound |
| Q22 | **(contribution; the stretch goal)** Do the three joint ablation arms go through the contributor's path unchanged? | Whether the framework stretches past the contract's target (§10.9; D16). Not the test of G10; Q33 is | Open. Prototype on small models, native runtime, no browser (B.10). Blocked on R12 | §10.9's table, every row, on the real checkpoints. Pass = exit 0 three times and no changed line in the exporter, checker or worker |
| Q23 | **(contribution)** Can the PyTorch reference of a contributed model be re-run by the project without trusting the contributor's code? | Without it the project verifies that a bundle is well-formed and self-consistent, and takes "it equals my PyTorch model" on the contributor's word | Open. Nothing built | Run `check-bundle --reference` in a container with no network and no secrets on a fixture model whose `forward` tries to read the environment and open a socket; pass = the checks complete and the attempts fail |
| Q24 | **(contribution)** Can an outsider read the existing training dataset with none of our credentials, and which dataset trained the shipped checkpoint? | §10.2: the one consumed input an outsider cannot get, and a training run whose overrides no committed file holds | Open. Regeneration with the public tool is the fallback and was not run | Publish the read-only copy of §10.2 and train 100 steps from it on a machine with no `.env`. Until then: the smoke generation command of §10.2, then `synth-setter-train` on its output. Separately: read the run's logged config for `flow_sketch_prelim-20260902T044048985Z-…` |
| Q25 | **(contribution)** Does a model class in a package outside our tree train through `synth-setter-train` with no file added to ours? | §10.3. If not, the path needs a change of ours per architecture at the training step, or tells contributors to train elsewhere | Open. Not tried | A toy `LightningModule` in a separate package; `synth-setter-train experiment=torchsynth/ffn model._target_=their.Class`, and the same with an extra config directory |
| Q26 | **(contribution)** Does a manifest-driven loader reproduce the published record for the shipped model? | The generic loader replaces code whose result is exact today (§8 L3); moving this model's numbers is a regression | Open. A NumPy sampler driven by a manifest matches PyTorch on small models (B.10); no JavaScript loader exists | Re-export `simple-sketch` with a schema-2 manifest; `node e2e/opendaw/sound-match.mjs full` through the new loader; pass = max abs error 0 |
| Q27 | **(CLAP events)** What happens when the two lists together exceed 1024 events, and is the limit enforced anywhere? | §5.0: a contract limit. The site's host drops the overflow silently and renders a wrong patch or a missing note | **Closed** on `impl/clap-event-contract`. The limit is per render call; 1025 events are refused, 1024 all reach the plugin, and a push to a full queue returns a status (§5.7) | Done: `impl@27e2e8db:e2e/opendaw/clap-events.test.mjs:135-143`, `:206-224`; `e2e/opendaw/clap-events.mjs:134-135` |
| Q28 | **(CLAP events)** Do plain values work end to end for a plugin whose declared ranges are not 0 to 1, and does a range check against the live plugin catch a bundle built for other ranges? | §5.0, §5.7: Surge declares 0 to 1 for everything, so no other range has been exercised. A check of the host, not a route to portability: a model for other ranges is retrained | **Narrowed.** The check is built: each value against the range the live plugin declares, in place of the site's literal 0 to 1 (`sm/engine/runtime.mjs:73-75`; `impl@27e2e8db:sm/engine/runtime.mjs:235-243`). Still open: no second synth in the browser | A small CLAP fixture with one parameter declared 20 to 20000; one event at 440 and one at 0.5 against a bundle that records the range; pass = the first arrives as sent (`get_value`), and a bundle recording 0 to 1 for that parameter is refused |
| Q29 | **(contribution)** Where do contributed artefacts live, who pays for them, what is the size limit, and does a bundle on another origin load in the isolated studio? | §10.7 steps 4 and 5. Today hosting is one redirect line per file on the project's store | Open. Owner's decision for the first three | Decide and write it into the contribution guide. For the last: serve a bundle from a second origin with and without CORS headers and load it in the studio |
| Q30 | **(contribution)** Does the contract admit a model that is not a flow, and a parameter encoding beyond the decoder's four kinds? | The bound of G10. synth-setter has feed-forward models (`ss:pkg/configs/model/vst_ffn.yaml:6`); a one-shot model has no step graph | Open. Not prototyped | Declare a feed-forward module as a bundle with a run-once graph and `sampler.integrator: "none"`; run the generic sampler. For encodings: list the parameter classes of every registered spec against `sm/surge/decode.mjs:23-33` |
| Q31 | **(contribution)** What licence must a contributed bundle carry, for its weights and for the data they were trained on, and is it recorded? | synth-setter is GPL-3 (`ss:LICENSE:1-4`); nothing says what a model shipped beside it must be | Open. Owner's decision | A sentence in the contribution guide; `license` required in the manifest and checked for presence by the bundle checker |
| Q32 | **(contribution)** Does a graph that passes the hygiene gate always load in ORT Web 1.29.0 on WASM? | Whether "passes on my machine" means "runs in the tab". Native onnxruntime has kernels the browser build may lack | Open. An allow-list exists for two graphs only (`ssp:tests/models/test_music_frontend.py:36-68`) | Derive the list from the operators of the four shipped graphs (Appendix A) plus those of the six prototype arms; create a WASM session for a fixture graph per operator; an operator outside the list fails the gate until added with such a fixture |
| Q33 | **(contribution; the acceptance test)** Does a conforming model with a different architecture, the same contract inputs and the same two event lists, export with no new exporter code? | G10 itself (§10.9; D16) | Open. No such model has been written; the prototype's two conditional declarations differ in profile, not in architecture (B.10) | A fixture model in a package outside our tree: another backbone and another conditioning scheme, trained 100 steps on the existing `surge_simple` data. `synth-setter-export-bundle` exits 0; `git diff --stat` of our tree is empty; the manifest-driven loader renders it in a browser |
| Q34 | **(note events)** Does the engine host honour a whole note event: `header.time`, `note_id`, `port_index`, `channel` and both velocities as given; and how far does the shipped model's render move when it does? | With `time` honoured, Surge applies a note-off at the start of the block that contains it, up to one block earlier than the site's ceiling (§5.7) | **Closed** on `impl/clap-event-contract`. Every field arrives as given; Surge's block is 32 frames and `time` is honoured to it; the 200-step run still matches the published record at max abs error 0 (`impl@27e2e8db:e2e/opendaw/results/run-2026-12-08-clap-event-contract.log:908`). The change in `normalizedMelMae` is in neither report | Done: the unit test this row described is `impl@27e2e8db:e2e/opendaw/clap-events.test.mjs:174-180`; with it `:162-172` and `:191-194` |
| Q35 | **(note events)** Are the constants the shipped model would declare the ones its training data was rendered with: note-on velocity, **note-off velocity**, channel? | §5.3 option 1. The render config says velocity 100 and the pedalboard path sends note-off with the same 100 (`ss:pkg/data/vst/core.py:365`), where the browser host sends 0 (`sm/engine/runtime.mjs:192`). The SurgePy path that rendered the 2M dataset was not traced | Open | Read the SurgePy renderer's `playNote` and `releaseNote` calls for the dataset of Q24; if release velocity there is not 0, render the reference patch both ways and compare the audio |
| Q36 | **(note events)** What does the contract say about a note that outlasts the clip, about a note-on with velocity 0, and about more than one note? | §5.0 pins `time < frames` and leaves the first and third unsaid. Surge treats a note-on with velocity 0 as a release (`wasm.patch:929-932`). The decode caps a predicted time at `frames − 1`, so this model's note-off always falls inside the clip (`impl@27e2e8db:sm/events.mjs:22-32`) | **Narrowed.** Velocity 0 is measured: the render is silent (`impl@27e2e8db:e2e/opendaw/clap-events.test.mjs:184-189`). Open, the owner's decision: a note that outlasts the clip, and more than one note | Decide; add the two cases to the bundle checker's event validation and to the host unit tests |
| Q37 | **(contract inputs)** Is the sketch clip part of the fixed input contract, or an optional input a model may decline? | §5.0. The code allows a model without it: a bundle with `"sketch": null` is fed the content alone (`worker.mjs:66`, `:185-191`), yet the worker still validates the sketch array (`:139-146`) | Open. Owner's decision; the contract table records today's behaviour as optional | Decide; then a conforming model that declares no sketch input runs through the generic loader with no sketch supplied |
| Q38 | **(in-graph sampling)** Does an unrolled sampler of the real model export cleanly, load in ORT Web on WASM and WebGPU, and at what file size, session-creation time and parity? | Whether §15.9 form (i) is usable at any step count we offer. D3's node counts are derived, not tried | Open, and nothing waits on it since Q39 closed. Nothing tried. The precedent is five Euler steps (E23:213) | Trace `sample_batch` at 8 and at 20 steps with the noise as an input; run Appendix A's script; create a WASM session and time it; compare with the host-loop result from the same noise at L2's tolerance |
| Q39 | **(contribution)** Is a single-pass shape admitted as a second registered shape, and a step graph that returns the next state as a third? | The bound of G10: whether a model with another sampler has any route that needs no runtime change per model (§15.9) | **Closed: rejected** (owner, 2026-12-08). No in-graph sampling as a second shape. We follow the Diffusers split: the contributed model is the field; the sampler is separate and the worker runs the loop (§5.0). A step graph that returns the next state is not a field either | None. A model with another sampler gets it as a named addition to the worker's closed set (§5.5) |
| Q40 | **(contribution)** Should the `shape` key also be written into each graph's `metadata_props`, and can the exporter do it without a post-export edit? | A graph that describes itself cannot be paired with the wrong manifest; but §7.1 check 2 forbids rewriting a written file, which is how sherpa-onnx does it (E19:118-129) | Open. Not tried; whether the dynamo exporter can set the property before it writes was not checked | Set the key on the export result before saving; read it back with Appendix A's script; export twice and compare digests; have the loader compare it with the manifest's `shape` |
| Q41 | **(CLAP events)** When do the parameter events apply: "before frame 0", as §5.0 has said, or at frame 0? | The host renders no block ahead of frame 0, so the list lands at the top of the first block, ahead of any note. A note in that block then sounds different from the same note after one settling block: RMS 0.00522 against 0.00601, four runs each, run-to-run spread up to 0.00028. One block is enough, and a note in any later block is unaffected, as the shipped model's is (§5.7) | **Open. The owner has not decided, and neither option is taken.** (a) The contract says "at frame 0, before any note", which is what the code does. (b) The contract requires one settling block before frame 0, which the host then renders; it renders none now | Decide. Under (b): render the block; `impl@27e2e8db:e2e/opendaw/clap-events.test.mjs:228-257` must then find no difference between its first two arms, and the 200-step parity run must still pass |

**Q1 in full: what can and cannot be established about the export.** This is
the one statement of the export forensics; B.5 has the method.

| Claim | Established? | Evidence |
| --- | --- | --- |
| The graphs were exported by private-repository code, not public | **Yes** | The dynamo exporter records the Python stack on every node. All 62 distinct source frames across the four graphs match `ssp@d338665d` on file, line number and line text; 28 of them do not exist in the public tree at those lines (B.5) |
| `HEAD` was `d338665d` | **Yes**, as recorded | `sm/model/manifest.json:1139`, written by `ssp:pkg/cli/sketch_render.py:489-493` |
| The export ran in a worktree named after a work branch, on another machine | **Yes** | The checkout's absolute path on that machine, in every graph's node metadata (B.5). The like-named branch's head is three commits after `d338665d` |
| Every line of model code the export executed is the committed code | **Yes** | The 62 frames span `flow_onnx.py`, `music_frontend.py`, `mel_frontend.py`, `transformer.py`, `sketch_tokens.py`; those files are identical at `d338665d` and `af62302e` |
| No graph was edited after export | **Yes for two**, unknown for two | `sketch.onnx` and `frontend.onnx` re-export to the same topology and initializers; the re-exported `sketch.onnx` is deterministic run to run, has the same 307 nodes and 129 initializers, and is 8,015 bytes shorter than the shipped file, with a different digest, because the exporting checkout's path is embedded in node metadata (B.5). The flow graphs need the checkpoint |
| The tree had uncommitted changes, and at least one of them affected the bundle | **Yes** | The `-dirty` suffix; and the manifest carries a `default` on each of its 89 synth parameters (`sm/model/manifest.json:16`), which the exporter at `d338665d` does not write and the next commit, `7e4cba50`, does (`ssp:pkg/tools/export_browser_surge_bundle.py:171-175`) |
| The uncommitted changes were exactly what became `7e4cba50` | **No** | Consistent with it: `7e4cba50` was committed 77 minutes after `d338665d` on the same branch and adds that field. But a dirty tree is recorded nowhere, and the suffix also fires for one untracked file (§9.2) |
| The uncommitted changes did not touch code that affects the graphs' numbers | **No, but bounded** | A changed line on the export path would show as a line-text mismatch in the stack frames, and none does. A change to a constant or a buffer computed off the traced path would not show; for the two feature graphs the initializer comparison rules that out too |
| Which command was run: `export_browser_surge_comparison` or `export_browser_surge_bundle --checkpoint …` | **No** | Both reach the same function (`ssp:pkg/tools/export_browser_surge_comparison.py:168-174`). The site's redirects serve `/model/` from the store path `models/simple-sketch/` (`ssp:pkg/web/surge/_redirects:1-3`), the comparison tool's layout, which suggests it |
| The exact dependency versions | **Partly** | PyTorch `2.12.0+cu130` from the graphs' producer field (Appendix A). Nothing else is recorded in the artefacts |

**Which code** is answered; **is it clean** is answered yes for the code and
demonstrated for half the files; **the exact tree** cannot be proven, because a
dirty tree leaves no record. The remedy is not more forensics but §9.5 step 6:
export once more from a committed tree.

##### Risks

| # | Risk | Impact | Status |
| --- | --- | --- | --- |
| R1 | **The shipped model cannot be regenerated bit for bit**: its exporter is private, its source tree was dirty, and exports embed the exporting path | A lost or questioned artefact can be rebuilt to the same topology and weights by someone with private access, and to the same digest by nobody | Accepted for now; Q1, Q3. Mitigation: §9.5 step 6. Whether the four-graph exporter should become public is the owner's decision; nothing here requires it |
| R2 | **Exact-zero parity becomes a habit of thought**: the assumption that any improvement in §15 breaks it | A correct optimisation is rejected, or a tolerance is picked ad hoc | Narrower than assumed: host-side guidance keeps the zero (B.8); a runtime or decoder change does not, and gets the proposed 1e-4 bound (§4, §14.6) |
| R3 | **A PyTorch upgrade changes the exported graph** | New operators, new digests, possibly an EP that cannot load them | Open; the Appendix A inventory is the tripwire (§7.4) |
| R4 | **Two samplers, one tested here by proxy.** `sm/rk4.mjs` has no tests in this repository | A local edit to the integrator goes unnoticed if L3 is not re-run | Mitigation: copy `ss:pkg/web/rk4.test.mjs` and run it here |
| R5 | **Unpinned runtime.** `sm/ort/` has no digest | A swapped ORT build changes results without any check firing | Mitigation in §9.3 |
| R6 | **A hung worker locks the feature until reload** | Poor recovery from a crash or OOM | Fixed on `impl/clap-event-contract` for a worker that raises `error` or `messageerror` (§6.4). What remains follows from the owner's rule: a worker that dies without an event still hangs the feature, because openDAW has no watchdog (reasoned, not tested) |
| R7 | **Timing expectations set from one machine.** The README's "about 5 min" is the faster of the observed hosts | Users on slower machines wait roughly twice as long with no estimate | Open; Q7. The dialog shows step progress (`worker.mjs:195-196`) but no time remaining |
| R8 | **The e2e check on this branch cannot fail.** It prints and exits | A parity regression passes unnoticed in automation | Resolved on `impl/sound-match-design`, which asserts (`impl:e2e/opendaw/sound-match.mjs:67`); not merged here |
| R9 | **The published `.onnx` files disclose the exporter's environment**: a home-directory path, a worktree name, a virtual-environment path and lines of private source (D1) | Low sensitivity, but public, permanent in any copy, and present in this repository's Git LFS objects too | Open. Mitigation: export from a fixed neutral path (§9.5 step 6). The files already published cannot be recalled |
| R10 | **`safetensors` is imported but not declared** by synth-setter (D15) | A change in a transitive dependency could remove it, breaking four loaders and, after D15, the exporter | Open. Mitigation: §9.5 step 4 |
| R11 | **The one-key metadata rule is easy to break** (D15; §9.4): a second metadata key makes the weight file's digest unstable | A pinned digest that fails intermittently, on an artefact whose purpose is to be pinned | Proposed mitigation: the converter writes exactly one key and a test writes the file twice and compares digests |
| R12 | **The joint architecture and the browser exporter are on diverged lines** (merge base `43c7cd58`; 101 to 123 commits on one side, 207 on the other) | No ablation arm can be bundled, whatever the exporter's design, until they are merged; the exporter on the ablation side has no `sketch_keep` and no feature graphs | Open. §9.5 step 10 |
| R13 | **A contributed model is code, at two points**: the export and the PyTorch reference both import the contributor's package | Running either on project infrastructure executes a stranger's code with whatever that infrastructure can reach | Open. Mitigation in the design: both run on the contributor's machine; the project runs only the checks that read data (§10.7). Q23 |
| R14 | **A contributed bundle is large, untrusted input to a parser in the user's tab.** A malformed or enormous graph could crash or exhaust the worker | A tab crash, which today is also a hang (§11) | Open. Mitigations proposed: the manifest digest in the catalog, byte counts checked before download, a size limit (Q29), `onnx.checker` in the gate, and D12's failure handling |
| R15 | **Two interfaces become public and hard to change**: the `ExportableFlow` protocol and manifest schema 2 | A mistake in either is paid for by every contributor; today both can change in one commit | Open. Mitigation: `schemaVersion` is checked by the loader (`worker.mjs:60`); ship the protocol only after the acceptance model passes (§10.9) |
| R16 | **G10 depends on things that are private today**: the four-graph bundle exporter, the feature modules and the engine build (R1) | A public contribution path whose export step needs a private repository is not a path | Open. Making them public is the owner's decision; this document only records that G10 needs it |
| R17 | **The note half of the contract is not what this branch's code does** (§13 Differences): the site's host supplies velocity, channel, port and note id and discards `time` | A contributor who emits a full note event sees most of it ignored; and the shipped model's rendered sound depends on constants no bundle records | Resolved on `impl/clap-event-contract` (§5.7); not merged here. Q35 and Q41 stay open |

______________________________________________________________________

#### 13. System Overview

The whole path in one picture, then which parts are built and which are
proposed, then where the code departs from the contract, then the environments
the graphs run in.

```
 PYTORCH (synth-setter)           │ BROWSER (this repository)
                                  │
 checkpoint 87a0fcb2…             │ content audio       sketch audio
 stats      c0c45d75…             │ [1,2,176400]        [1,2,176400]
        │                         │      │                   │
        ▼                         │      ▼                   ▼
 ┌───────────────────────────┐    │ ┌──────────┐       ┌──────────┐
 │ export (private repo):    │copy│ │ frontend │       │  sketch  │ or a
 │ export_browser_surge_     │───►│ │  .onnx   │       │  .onnx   │ drawn
 │ bundle → flow_onnx.py +   │sm/ │ └────┬─────┘       └────┬─────┘ note
 │ music_frontend.py         │    │  mel │[1,2,128,401]     │[1,386,32]
 │ torch.onnx.export, dynamo,│    │      ▼                  ▼
 │ opset 18, fixed shapes    │    │ ┌──────────────────────────────┐ keep
 └───────────────────────────┘    │ │      conditioning.onnx       │◄mask
                                  │ └──────────────┬───────────────┘ [1,3]
 manifest.json: digests,          │  conditioning, │ controls,
 parameter table, sketch          │  null_controls │ (computed once)
 layout, provenance               │                ▼
                                  │ ┌──────────────────────────────┐
 seed ─► noise[92] ────────────────►│ sampler loop in JavaScript   │
 mode, cfg ─► branch_weights[4] ───►│  4 × steps calls to          │
 steps ────────────────────────────►│  velocity.onnx(x, t, …)      │
                                  │ └──────────────┬───────────────┘
                                  │                ▼ x at t = 1, [92]
                                  │ decode ─► parameter events, note
                                  │                ▼
                                  │ render in sm/engine ─► audio, FXP
                                  │                ▼
                                  │ record ─► main thread
```

Sources: `worker.mjs:159-266`; `sm/model/manifest.json:1137-1138`;
`ssp:pkg/tools/export_browser_surge_bundle.py:344-355`; shapes from Appendix A.

**Built and proposed.**

| Part                                                                                                       | State                                                                       | Where                                                             |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Four graphs, manifest, worker, sampler, decoder                                                            | Exists, copied from the site                                                | `sm/`, `sm/README.md:3-5`                                         |
| Studio driver, options dialog                                                                              | Exists                                                                      | `SurgeSoundMatch.ts`, `SoundMatchDialog.tsx`                      |
| WebGPU for conditioning and velocity                                                                       | Exists in code, never measured                                              | `worker.mjs:107-135`; §12 Q5                                      |
| Cancellation and worker-failure handling | Built on `impl/clap-event-contract`: openDAW's behaviour and three additions. A worker that dies without an event is not handled (§6.4; D12) | `impl@27e2e8db:SurgeSoundMatch.ts:97-113`, `:238-279` |
| Persistent model cache                                                                                     | **Proposed**, two routes (D11, §15.4)                                       | —                                                                 |
| Multi-threaded WASM                                                                                        | **Proposed to measure**, then decide (§14.3 D10)                            | —                                                                 |
| A one-evaluation step graph with host-side guidance                                                        | **Proposed**; saving measured, 1.95× (§5.5, B.8; D4)                        | —                                                                 |
| Export by declaration, manifest schema 2                                                                   | **Proposed** (§7.5; D16)                                                    | —                                                                 |
| The four-graph exporter                                                                                    | Exists in the private repository only                                       | `ssp:pkg/tools/export_browser_surge_bundle.py`; §12 R1            |
| A safetensors weight record beside the graphs                                                              | **Proposed** (§9.4; D15)                                                    | —                                                                 |
| The exporter reading safetensors instead of a `.ckpt`                                                      | **Proposed**, second stage (§9.5)                                           | —                                                                 |
| The parameter-event list as the model-to-synth interface | Exists (§5.0, §5.7; D18). The capacity guard and the range check are built on `impl/clap-event-contract` | `sm/engine/runtime.mjs:243`; `wasm.patch:1369-1381`; `impl@27e2e8db:sm/engine/runtime.mjs:79-83`, `:235-243` |
| The note-event list: every field the model's, `header.time` honoured | Built on `impl/clap-event-contract`; this branch's code violates it (below; §5.0, §5.7) | `wasm.patch:1383-1395`; `worker.mjs:218`; `impl@27e2e8db:host.c:238-252` |
| The shipped model's note constants declared in its manifest | Built on `impl/clap-event-contract` (§5.3) | `impl@27e2e8db:sm/model/manifest.json:1112-1118` |
| A gate on the contract in place of the gate on the class | **Proposed** (§7.5; D16) | `ssp:pkg/models/flow_onnx.py:207` |
| The contributor's path: public export command, bundle checker, catalog entry by pull request, model picker | **Proposed**, all of it (§10; G10)                                          | —                                                                 |
| A model catalog                                                                                            | Exists on the private site only; none in the studio                         | `ssp:pkg/tools/export_browser_surge_comparison.py:177-193`; §10.7 |
| A public copy of the training dataset a contributor consumes | **Proposed** (§10.2) | — |

##### Differences: where the code departs from the contract

§5.0 says the host applies two event lists as given and supplies nothing. **On
this branch the site's host does that for parameter events and not for note
events: it drops fields the event carries and substitutes values that belong to
the model.** The table states that gap. It is closed on
`impl/clap-event-contract`, where each row's contract column is what the code does
(§5.7).

| Field of the note event | Contract (§5.0) | This branch | Kind | Where |
| --- | --- | --- | --- | --- |
| `velocity`, note-on | The model's | **Substituted.** A host default of 100, divided by 127. The model predicts no velocity | Host injects | `worker.mjs:218`; `wasm.patch:1394`; `sm/model/manifest.json:1074-1090` |
| `velocity`, note-off | The model's | **Substituted.** The literal 0 | Host injects | `sm/engine/runtime.mjs:192` |
| `channel` | The model's | **Substituted.** Hard-coded 0 | Host injects | `wasm.patch:1392` |
| `port_index` | The model's | **Substituted.** Hard-coded 0 | Host injects | `wasm.patch:1391` |
| `note_id` | The model's | **Substituted.** Hard-coded −1; no id is ever issued | Host injects | `wasm.patch:1390` |
| `header.time` | Sample frames from the first rendered frame | **Dropped.** Every event is queued with `time = 0`, and the call has no time argument | Host drops | `wasm.patch:1247`, `:1384` |
| When the note sounds | At `time` | Decided by the host: the predicted window is floored (on) and ceiled (off) to 32-frame blocks, and the push precedes that block | Host alters | `sm/engine/runtime.mjs:6`, `:183-193` |
| The window's order | The model's | The host sorts the two predicted times before use | Host alters | `worker.mjs:209-211`; `SurgeSoundMatch.ts:174` |
| How many notes | The list's length | Exactly one on and one off: the render request has one `note` | Host limits | `worker.mjs:213-223` |
| A full queue | An error | Silent drop of the event | Host drops | `wasm.patch:1240-1243`, `:1371-1373`, `:1388-1389` |

`key` is the one field that arrives as the model gave it (`worker.mjs:217`;
`wasm.patch:1393`).

**What closing the gap took.** Three changes, built on
`impl/clap-event-contract` in this repository and not upstream, so the engine host
is no longer the site's binary (§5.7; G7).

| Change | In |
| --- | --- |
| Host calls that take a whole event with its time and report a full queue; a read-back of the queue; the range the plugin declares | `impl@27e2e8db:host.c:215-302` |
| The render loop queues each note before its block with `header.time = time − blockStart`: no flooring, no ceiling, no sort, no default velocity. A field the host has no place for is refused. Because a parameter event is only `{param_id, value}`, the bundle's `{param_id, name}` list travels beside it for the name check | `impl@27e2e8db:sm/engine/runtime.mjs:55-65`, `:124-139`, `:283-305`; `worker.mjs:233-243` |
| The shipped model's bundle carries the constants it does not learn, and the event head passes them and invents none | `impl@27e2e8db:sm/model/manifest.json:1112-1118`; `sm/events.mjs:8-36` (§5.3) |

On this branch the statement "the worker renders the model's prediction" is true
of the 89 parameters and the key, and false of every other field of the note.

##### Environment Matrix

Six runtimes execute these graphs or their public twins. They differ in ORT
build, EP and thread count, which is why parity has layers (§8).

| Environment                          | ORT build                                      | EP                         | Threads        | Graphs                    | Citation                                                             |
| ------------------------------------ | ---------------------------------------------- | -------------------------- | -------------- | ------------------------- | -------------------------------------------------------------------- |
| Studio worker (this repository)      | onnxruntime-web 1.29.0, WebGPU bundle          | `wasm`; optional `webgpu`  | 1              | Shipped four              | `worker.mjs:1`, `:9`, `:94-96`, `:116-120`                           |
| The live site                        | Same files as the studio worker (B.6)          | `wasm`; optional `webgpu`  | 1              | Shipped four, same bytes  | `ssp:pkg/web/surge/worker.mjs:9`; Appendix B.6                       |
| synth-setter public browser tool     | onnxruntime-web 1.29.0, `ort.wasm.min.mjs`     | `wasm`                     | 1              | Public two                | `ss:pkg/web/package.json:9`, `ss:pkg/web/flow.mjs:1`, `:8`, `:16`    |
| synth-setter unit tests              | onnxruntime (Python) 1.29.0                    | CPU                        | default        | Small model; public two, private four | `ss:tests/models/test_flow_onnx.py:107`; `ssp:tests/models/test_flow_onnx.py:117`; version from the venv |
| openDAW `lib/inference` worker       | onnxruntime-web `^1.25.1`, resolved to 1.31.1  | per task, `wasm` appended  | cores − 1      | None of ours              | `lib/inference/package.json:27`, `opendaw/package-lock.json:12055-12056`, `lib/inference/src/workers/inference.worker.ts:66`, `:119` |
| Native check for this document       | onnxruntime (Python) 1.29.0                    | CPU                        | 1, 2, 4, 8, 32 | Shipped four              | Appendix B.2                                                         |

**Timings do not carry across machines.** The recorded files give 27.62 s of
neural time at 20 steps (§1). Three git-ignored reports left in this checkout by
later runs give 48.85 s, 58.25 s and 58.89 s for the same 20 steps on the same
backend (`e2e/opendaw/headed-fast-report.json:8`,
`e2e/opendaw/headless-ab-report.json:8`, `e2e/opendaw/ui-fast-report.json:8`;
ignored by `.gitignore:9`), that is 1.8 to 2.1 times as long, with an identical
`maxAbsError` (`:11` in each). None of the files names its host. The sibling's
§1 carries a 200-step figure from the second host that this document did not
re-derive. Parity reproduces; wall time does not: every duration in this
document is given with its source, and none is a budget.

______________________________________________________________________

#### 14. Design Decisions

This section and §15 are rationale; each decision names the section that
describes the thing decided. The repositories record almost none of the
reasoning (the exceptions are quoted in D6 and D14), so the rest is rebuilt from
code and measurements and is open to correction. Numbers are stable identifiers,
not an order. D15, D17 and D18 are the owner's decisions, argued and not
reopened. Built: §14.1–§14.3, D11, D13; on `impl/clap-event-contract`, D12 and
D18's note list and guards. Proposed: D4's one-evaluation graph, §14.5, parts of
§14.6.

##### 14.1 Export: how a module becomes a graph file

###### D1. Export with the dynamo exporter at opset 18

Every graph is written by stock `torch.onnx.export`, dynamo exporter, opset 18
(§5.1). **Serves** G1. The choice is forced for the flow graphs: (a) the legacy
tracer fails all four flow wrappers, each for a reason whose fix alters model
code for the exporter (disabling runtime type checks, changing a signature,
forcing the encoder off its fused fast path), while the feature graphs trace
either way (B.3). (b) Hand-built graphs are a second implementation, G1 by
definition; (c) a newer opset is untried and nothing asks for it. No file says
why 18; the feature-graph test pins the operator set to 31 names
(`ssp:tests/models/test_music_frontend.py:36-68`, `:238-241`). **Cost.** Output
depends on the PyTorch version (R3); the digest is not portable (§1 finding 4;
Q3; D15); and the published files disclose the exporter's paths and private
source lines, 93 distinct stack frames, 62 in private files (B.5; R9). **Exit.**
(a) with its fixes, at G1's cost. For the paths: export from a fixed path;
clearing `metadata_props` afterwards would be the first breach of G1 check 2.

###### D5. Fixed shapes, float32 only, weights inline

One clip, float32, weights in the file (§5.1). **Serves** G1, G5. Not a close
call: (a) a dynamic batch axis buys nothing for a product that sends one clip;
(b) a dynamic length is unavailable, the positional grid being fixed; (c)
external weight files give up one file, one digest, one fetch, though only they
let two graphs share weights (D4 (b)); (d) float16 or quantisation is a
post-export pass (§4). **Cost.** Batching several seeds in one call is closed
off; the exit is a re-export with a dynamic batch axis and a new parity run.

###### D6. Feature extraction is exported too, as reformulated PyTorch modules

Feature extraction is two graphs, exported from modules written for export that
re-express the training-time feature code (§5.1; the six reformulations are in
§7.2). **Serves** G2: no second implementation in JavaScript. It strains G1.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) Compute the features in JavaScript | Rejected | Six numerical ports, PESTO's network and weights included, kept equal to Python by test. The public tool avoids it by computing features in Python, which a static site cannot |
| (b) Export the native code with ONNX `STFT`, a resample operator, adaptive pooling | Untested; the exit | Needs exporter mappings and ORT Web kernels on both EPs. The code's comments say they are missing; nobody tried (Q16). If it works: delete most of `music_frontend.py`, re-prove parity |
| (c) A server; (d) Pyodide in the tab | Rejected | (c) is a non-goal (§4). (d) is a second multi-megabyte runtime for a few hundred milliseconds of work (G6) |

**This is where the export path works around operators, a finding against a
strict reading of G1**, though none is graph surgery, a monkey-patch or a custom
operator. **Cost.** A second implementation of the features exists after all, in
PyTorch, mirrored by hand when the training code changes (§7.3 row 12); kernels
are stored as weights, most of the two files' bytes; and one host-computed
buffer keeps `sketch.onnx` from being bit-reproducible across hosts (B.5).

##### 14.2 The graph–host boundary: what is a run-time input

###### D2. Split the model into a conditioning graph and a velocity graph

Conditioning runs once, velocity per field evaluation (§5.1). **Serves** G6, and
G3 through D3. Not a close call: the conditioning does not depend on `x` or `t`,
so (a) one graph would re-run a third of the weights on every call (B.7); (b)
three graphs add a file for nothing; (c) folding it into the feature graphs
breaks the drawn-sketch path. **Cost.** 147,456 bytes of tensors re-fed per
call, noise against the compute (§1); and only the manifest digests catch a pair
from different checkpoints (§9).

###### D3. Integrate in JavaScript; the graph is one field evaluation

The sampling loop, the time grid and the step count are host code: the sampler
stage of §5.0 (§5.5). **Serves** G3, then G1 and G4.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) An ONNX `Loop` or `Scan` around the field | Rejected; the last-resort exit, as a G1 exception under a full-trajectory parity test | The Python loop unrolls on export, so a real `Loop` is a rewritten sampler or a hand-assembled node (G1). One `session.run` per match: no progress, nothing to interrupt (G4), no per-step parity seam. ORT Web's WebGPU operator table lists `If` and neither `Loop` nor `Scan` (E27:65) |
| (b) One unrolled graph per step count; (c) one fixed unrolled sampler | Rejected here; (c) is argued in §15.9 | G3: steps stops being a setting, and the dialog accepts any N from 1 to 20000. (b) is also a file and a session per N. (c) is shipped practice elsewhere: Matcha-TTS fixes its Euler step count at export (E22:35-49, E23:213) |
| (d) The whole sample in one call, noise included | Rejected | All of the above, and with in-graph noise G2: a random operator is not reproducible across runtimes |

Derived, not tried: 1,591 nodes hold four field evaluations (Appendix A), so one
RK4 step is about 6,400 nodes and 200 steps about 1.3 million; 200 Euler steps
about 320,000. The alternatives would save one round trip per field call, worth
little: the per-call cost is the same at 80 calls and at 800 (§1). **Cost.** Two
samplers, kept equal by test (§5.5; R4). **Exit.** None: the forms of §15.9 are
rejected (§12 Q39).

###### D4. Guidance: four branches inside the graph today; one evaluation per needed branch proposed

**Built:** every call evaluates four branches under host-supplied weights
(§5.5). Weights as a run-time input is sound (G3). Always evaluating four is
**wrong as shipped**: no reason is recorded, the PyTorch sampler evaluates three
(`ssp:pkg/models/vst_flow_matching_module.py:337-339`), and every mode zeroes at
least one. **Proposed:** a one-evaluation step graph, summed on the host over
non-zero weights (§5.5). **Serves** G3, G6, and G9 as the form D16 needs.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) Bake the strengths in; (b) one graph per mode | Rejected | (a) fails G3. (b) duplicates 108.7 MB of field weights per mode unless shared in an external file, which D5 rules out |
| (c) Four-in-one with a weights input | Built; the exit | Wastes 2 of 4 evaluations at the defaults. Staying costs nothing: the worker change is one callback and the manifest can name either form |
| (d) Batch the needed branches in one call, as Diffusers does | Rejected | Needs a dynamic batch axis (D5); on one WASM thread a batch of k costs k evaluations anyway |
| (e) One evaluation per call, k calls, host-side sum | **Proposed** | 1.95× at the defaults with a bit-identical result (§5.5; B.8) |

**Cost.** The guidance sum leaves the per-call parity test for a trajectory test
(D16). The null token must be expanded over the content slots, untested at 8
slots (Q19). B.8 cut the shipped graph apart, so it is evidence about where
guidance sits, not about a re-export. Two single-branch calls took 2.7 % longer
than half a four-branch call. A re-export, new digests and a re-copy (§9.5).

###### D14. Sketch groups are selected by a float mask that is a graph input

`sketch_keep` is a float input of the conditioning graph, thresholded inside it
(§5.4). **Serves** G3; G1 by using a tensor operation, not a Python branch.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) Bake "all groups on"; (b) one graph per group subset | Rejected | (a) fails G3; commit `de358973` says the graph "takes a float (1, groups) keep mask instead of baking every group in". (b) is eight 55 MB exports |
| (c) The host zeroes the dropped channels | **Viable; a near tie** | Numerically the same operation (`ssp:pkg/models/components/sketch_tokens.py:61`, `:103`). It copies the channel layout into JavaScript; the in-graph mask keeps it in the checkpoint and under the per-call parity test |
| (d) A bool mask; (e) a Python `if` on the mask | Rejected | (d): "ONNX Runtime Web feeds float32 tensors, so the host never builds a bool tensor" (`ssp:pkg/models/flow_onnx.py:79`), a statement about this host, not a tested limit. (e) is frozen at the export-time value (§7.3 rows 5, 6) |

**Cost.** The threshold is hidden: 0.4 drops a group, silently. "All groups
dropped" and `mel_only` are two ways to ask for no sketch, not tested for
equality. **Exit**, for per-group strength: pass the float through, untrained.

##### 14.3 Runtime: where inference runs, and on what

###### D7. Inference runs in a dedicated Web Worker

One module Worker, kept for the page session (§6.1). **Serves** G4. Not a close
call: (a) the main thread and (c) the audio worklet fail G4; (d) a worker per
match reloads 203 MB each time; (b) openDAW's shared worker runs tasks one at a
time (`lib/inference/src/EngineHost.ts:87-105`), so a match would block stem
separation and tempo detection, and they it. **Cost.** A second ONNX Runtime in
the tab and the memory of a never-terminated worker (§6.1). Exit: D8's port.

###### D8. Reuse the site's worker unchanged; do not port to `lib/inference`

The worker is the site's, byte for byte, on this branch (§6.1). **Serves** G2,
and G7 on the site side; it trades away G7 on the openDAW side and part of G6.
**`impl/clap-event-contract` has left this decision for option (a)**: its
`worker.mjs` and engine runtime are edited and its engine host is rebuilt (§5.7,
§6.4), still without a port to `lib/inference`.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) The site worker with a few lines changed (§15.1) | Rejected on this branch; what `impl/clap-event-contract` does | The copy stops being byte-identical, and a re-sync re-applies the edits. The expected loss of exact-zero parity did not happen: with RK4 named, the 200-step run matches the published record at max abs error 0 (`impl@27e2e8db:e2e/opendaw/results/run-2026-12-09-euler-default.log:1046`) |
| (b) A registered `lib/inference` task (§15.2) | Rejected | A task holds **one** model (`lib/inference/src/Task.ts:21-26`): four need a structural change to a vendored package, or merged graphs (G1) |
| (c) `lib/inference`'s host with four keyed sessions (§15.3) | An exit | TypeScript ports of five `.mjs` files and an export the package does not make. Changes ORT version, backend reporting (D9) and thread policy (D10) at once |
| (d) The site worker plus an OPFS store (§15.4) | An exit | A larger edit to the copy than (a) |

Unchanged code is why parity with the site is exact and cheap to show (§8 L3); a
port makes it a tolerance with its own test. **Cost.** What `lib/inference`
already solves stays unsolved: a persistent store (D11) and threads (D10);
cancellation and crash handling were copied from it by hand (D12). **The
decision is right while the feature lives
only in this private repository and parity with the site is the acceptance test.
It stops being right when the feature is offered upstream**, where a second
vendored runtime and a private worker protocol would not be accepted as is (an
expectation, not a recorded position).

###### D9. Execution provider: WASM by default, WebGPU opt-in with fallback

`auto` tries WebGPU and falls back to WASM; WebGPU sessions have per-operator
CPU fallback disabled (§6.2). **Serves** G6, bounded by G2.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) WASM only; (b) WebGPU only | Rejected | (a) gives up a possible speed-up, itself unmeasured. (b) fails without a working adapter |
| (c) Per-operator CPU fallback, as openDAW does | Rejected | A `webgpu` label could then hide CPU execution |
| (d) `wasm` as the default, WebGPU only when chosen | **Looks better than what is built; the exit** | WebGPU has never produced a recorded result (§6.2), so `auto` takes a path of unknown speed, parity and coverage on any machine with a GPU. Two constants (`SurgeSoundMatch.ts:68`, `SoundMatchDialog.tsx:36`), until Q5 closes |

###### D10. One WASM thread

One thread, as on the site (§6.2). **Serves** G2 and G7 by inheritance; no goal
asks for it and no file gives a reason. It is not isolation: the site is
isolated too (`ssp:pkg/web/surge/_headers:1-3`). One thread does keep results
bit-identical across core counts: a possible motive, not a recorded one.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) A fixed small count, 4 or 8 | **Looks better than what is built** | Natively about 4× at 8 threads, moving the result in the eighth decimal (B.2): hypotheses for the browser until Q4. One line, `worker.mjs:9`; made upstream and re-copied it costs G7 nothing |
| (b) `cores − 1`, as `lib/inference` does; (c) a user setting | Rejected | (b): natively 32 threads are slower than 8 (B.2). (c): a setting few users can choose well |

##### 14.4 The worker's edges: files in, a run ended, a result out

###### D11. Model files are static assets, fetched per page session, verified by digest

Fetched every page session, digest-checked, never stored (§6.3). **Serves** G5;
leaves G6 unserved. Inherited from the site (D8), where hashing what arrives is
the only integrity a redirect to an object store allows. (b) Long-lived cache
headers cost no code where the host can be configured; (c) a service worker is a
cross-cutting change to vendored openDAW; (d) no digest check fails G5.
**Exit.** (a) an OPFS store keyed by digest (§15.4).

###### D12. Cancellation and worker-failure handling

**Decided by the owner: do exactly what openDAW does for its other neural
workers, nothing more and nothing less.** Built on `impl/clap-event-contract`: §6.4
has the copied behaviour, and the three additions that deviate from the rule
with their reasons. **Serves** G4. Every reference tests a flag **between** runs
and none interrupts a started `session.run`: `lib/inference`
(`lib/inference/src/EngineHost.ts:76`, `:157-170`), Diffusers' `interrupt` (E2;
its ONNX pipeline has none, E1), ONNX Runtime's `RunOptions.terminate` (E6, E7).

| Option | Verdict | Why |
| --- | --- | --- |
| (a) Terminate only; (f) a shared flag between runs, with terminate and a silence watchdog as backstops | Rejected by the rule | openDAW terminates a worker only once it has died, and times nothing out. (f) was this document's earlier choice; none of it was built |
| (b) Shared flag only; (d) `RunOptions.terminate` | Rejected | (b) is not openDAW's mechanism. (d) is set when the call is made, and the worker's thread is inside the call (not tested) |
| (e) `lib/inference`'s behaviour, copied into `SurgeSoundMatch.ts`: a signal tested before each dispatch, a race for what cannot be stopped, death listeners, a serial queue | **Chosen** | The rule. It is not D8's port: the worker and its protocol stay |
| (c) A `cancel` message to the worker, with a yield so that it is delivered | **Added; a deviation** | (e) alone cannot stop a run, because the loop is inside the worker (§6.4). The earlier objection, that a message may not arrive between two `session.run` calls, holds on WASM without the yield and not on WebGPU |

**Cost.** A worker that dies without raising `error` hangs the feature until
reload (R6); a cancel outside the sampling loop stops nothing; one yield per
velocity call, whose cost neither report measures.

###### D13. The patch leaves the worker as a decoded parameter list; the FXP is dropped

The studio takes the list, the note and the backend and drops the rest (§5.6).
On `impl/clap-event-contract` it takes the event lists and uses the FXP's state for
the device, which is option (a).
**Serves** G2, G7: the smallest consumer of an unchanged worker. (a) Using the
FXP as plugin state is the sibling's D4; (b) decoding on the main thread is a
second decoder; (c) skipping the render edits the copy, so it comes only with
D8's exit. **Cost.** A render and a second frontend pass per match for a mel
error nobody shows; the recorded runs spent 2.5 s and 3.0 s on everything
outside the neural loop (`docs/results/*.json:5`, `:8`), so it is not the delay.

###### D18. The model-to-synth interface is two lists of CLAP events

A parameter-event list and a note-event list of complete events with times,
applied as given over a base preset (§5.0; the path in §5.7). **Serves**
G10: a standard audio developers know, inert, the same for every architecture.
G2: a field the host invents cannot be attributed to the model.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) A plugin state blob, the FXP | Rejected; the exit for a synth whose patch is not parameter values | A format per synth, opaque to comparison and to checking against the live plugin |
| (b) The raw vector plus the contributor's decoder code | Rejected | A stranger's JavaScript in the tab; `parameters[]` does the job as data |
| (c) A 0-to-1 fraction converted by the host | Rejected | CLAP defines no such conversion (§5.0): the host would invent a taper |
| (d) Names for ids; (e) MIDI CC or VST3 ids; (f) "89 parameters and a note" | Rejected | (d): names may repeat. (e): a mapping layer for nothing. (f): the count is Surge's; the contract is the event |
| (g) CLAP events, plain values | **Chosen** | The parameter half is built and checked hop by hop (§5.7) |
| (h) Note: the host fills what the model does not predict (the site's host) | Rejected | The sound then depends on a host constant no model, manifest or test names, and two hosts render one prediction differently |
| (i) Note: one interleaved list | Rejected | A host cannot tell where "set parameters, settle" ends and "fire notes" begins |
| (j) Note: two lists, every field the model's | **Chosen** | Costs a model one block of declared constants (§5.3) and the host a call carrying a whole event (§13) |
| (k) Time in seconds; (l) time in render blocks | Rejected | (k): the rate and the rounding become host decisions applied to model output. (l): the block length is the host's and the plugin's |
| (m) `header.time`, sample frames from the first rendered frame | **Chosen** | The host does no arithmetic beyond subtracting a block start |

**Cost.** The 1024-event limit per render call; no converter between synths
(Q28); an engine host rebuilt here and no longer the site's (§5.7); the frame-0
question (Q41); ids stable per plugin build only; no time on parameter events,
so no parameter change within the clip; four decode encodings (Q30).

##### 14.5 Proposed: the pipeline around the export

D15 and D16 are unbuilt, upstream, and leave the browser's computation alone.

###### D15. safetensors as the canonical weight format around the export (Proposed)

**Decision.** The flow model's weights are published as `model.safetensors`
with a JSON config beside it; that file, not the Lightning `.ckpt`, is what the
exporter reads and a bundle names as its weights (§9.4). It covers contributed
weights too: a stranger's `.ckpt` is a pickle whose load runs its author's code.
**Serves** G8; G5 through finding 4 of §1; G10. G1 is intact: a small model
filled from the file exports byte-identical graphs, and no browser path changes.
Not a new dependency: four synth-setter modules already read encoders with
`safetensors` 0.8.0 (`ss:pkg/same.py:72-77`, `ss:uv.lock:4522-4523`); it is
written only in tests and undeclared (`ss:pyproject.toml:321` is another
package's metadata; R10). The record follows that house pattern.

| Option | Verdict | Why |
| --- | --- | --- |
| (a) Keep the `.ckpt` | Rejected | G8 entirely: reading it executes a pickle with `weights_only=False`, the format is Lightning's, two thirds of it is optimizer state, and a bundle cannot be checked against it without trusting it |
| (b) The ONNX initializers as the weight record | Rejected | Not a loadable weight set: in the shipped `conditioning.onnx` 77 of 110 float initializers keep a module name and 33 are anonymous (`val_64`, …), the largest included; some are transposed; they span two files, each mixed with 18 integer constants (B.7); the container's digest is path-dependent (§1 finding 4). Rebuilding a state dict from them is graph surgery run backwards |
| (c) GGUF | Rejected | A new dependency, a naming and metadata convention of our own, and a loader PyTorch lacks, for the container of the llama.cpp family; nothing in this pipeline reads it |
| (d) NumPy `.npz`; (e) a `weights_only=True` state-dict file | Rejected | (d): no metadata header, zip bytes depend on the writer, object arrays reintroduce pickle unless every reader passes `allow_pickle=False`; already used for the mel statistics (`ssp:pkg/tools/export_browser_surge_bundle.py:276`). (e): still a pickle stream and PyTorch-only, safer than (a), no more portable |
| (f) Digests in the manifest and no weight file | The fallback | A digest names a file and does not let anyone inspect it; the file is a pickle in a private store. Enough if the only aim were drift detection for this repository, which is why place 3 of §9.4 is rejected |
| (g) ONNX external data, a `.bin` beside each graph | Rejected | Breaks D5 and touches the browser path; gives no state dict |
| safetensors | **Taken** | A header and raw little-endian bytes with readers outside Python; loading runs no code; byte-stable under the one-key rule and comparable tensor by tensor with the graphs (§9.4). That it is the industry default is background, not evidence from this codebase |

**Cost.** At least 160.5 MB more per model in the bundle directory and object
store, not here or on the site; a converter and a verifier. The one-key rule was
measured on 0.8.0 only (Q15). Stage 2 needs the architecture rebuildable from a
config; the checkpoint's hyper-parameters omit the encoder
(`ssp:pkg/models/vst_flow_matching_module.py:669`; Q17). One trusted pickle load
remains, at conversion. **Exit**: (f), with a digest over the state dict.

###### D16. Export by declaration (Proposed)

**Decision.** Can the pipeline compile a different architecture unchanged,
blind to its internals? **General no, scoped yes.** A model declares its inside
in one method, and exporter, verifier and loader read only that, the contract
and the manifest (§7.5; §10.1): "export any model that satisfies a fixed input
and output contract". **Serves** G9, G10; completes D4. **Today the test case
fails**: the joint class subclasses the base module
(`ssp@a613b5e0:pkg/models/joint_sketch_flow_matching_module.py:91`) and is
rejected by type identity (§5.5); bypassed, export fails with "`.numpy()` is not
supported", because its token hook draws noise from a BLAKE2 hash of the sketch
through NumPy (`…:195-212`, `:322-345`; B.9). Below, *incidental* is a type
check, a literal or one more declared input; *structural* is another
decomposition or a missing graph.

| Architecture | Differs at inference | The export path needs | Kind |
| --- | --- | --- | --- |
| A1 `cond_music` | Nothing: the shipped architecture | The four-graph exporter on a branch that has the arm | None in code |
| A5 `cond_mel` | A fourth group: the stored mel, channel-averaged, mean-pooled to 32 frames (`ssp@7f042ba7:pkg/configs/sketch/music_mel.yaml:3-7`) | Flow graphs export today (B.9). The bundle's and worker's literals; a pooled-mel block on the existing frontend | Incidental, plus a small feature module |
| A3 `cond_same_l` | A fourth group: the SAME-L latent, mean-pooled from 44 frames (`…/sketch/music_same_l.yaml:3-6`) | Flow graphs export today (B.9). The same literals; **the SAME-L encoder as an exported graph**, which exists nowhere (Q21) | Incidental in the flow graphs; **structural in the feature stage** |
| A2 `joint_music` | Sketch tokens carry a sketch-time embedding; the unconditional sketch branch is tokenised noise; every group kept (`ssp@a613b5e0:pkg/models/joint_sketch_flow_matching_module.py:215-235`, `:322-345`). The sketch head and `forward_joint` are training-side (`…/joint_sketch_transformer.py:75`, `:89`) | The type check; a host-drawn `sketch_noise` input on the run-once graph; no `sketch_keep` | Incidental. Same decomposition |
| A6 `joint_mel`, A4 `joint_same_l` | A2's differences and A5's or A3's | The union | As A5 and A3 |
| JDF, `JointFlowMatchingModule` on `JointDiT` | The field takes a second state with its own time; branches differ in `(y, t_y)`; two or three guidance branches (`ssp@dc2f2bb9:pkg/models/joint_flow_matching_module.py:143`, `:363-417`) | A step graph with its own input list; branches declared as feeds | Structural against the fixed six-input signature; incidental once branches are declared. Not prototyped |
| `VSTFlowRAMModule` | Samples from an EMA copy of the field (`ssp:pkg/models/vst_flow_ram_module.py:278-300`) | The step graph wraps that copy | Incidental |
| `VSTFlowFinetuneModule` | Simulator feedback scored against the target audio inside the velocity (`ssp:pkg/models/vst_flow_finetune_module.py:405-440`) | A synth render inside every field evaluation | **Structural. Out of scope** |
| Endpoint parameterisation | Velocity as `(guided − x) / (1 − t)`, Euler on the last step (`ssp@7f042ba7:pkg/models/vst_flow_matching_module.py:1201-1203`, `:513`) | A second host integrator path | Structural on the host. Out of the first version |

**The verdict.** No class read overrides `_warp_time`, and the joint arms and
JDF use the base sampler
(`ssp@7f042ba7:pkg/models/vst_flow_matching_module.py:1241-1266`), so for the
six arms every flow-graph need is incidental. **A general framework is not
achievable**: a blind exporter compiles only what a model can express through a
fixed execution contract; a sampler that feeds back through a simulator, steps
stochastically or branches on tensor values has nothing to declare. The feature
stage (SAME-L) is a separate, unsolved axis. **The joint arms are the harder
case, not the target** (§10.9):

| | A conforming model, different architecture | The joint ablation arms |
| --- | --- | --- |
| Input | The contract's audio, existing feature graphs | The same for `music`; two arms need wider conditioning, 514 or 642 channels in four groups, and SAME-L an unexported feature graph |
| Training objective | Unchanged | A sketch loss: a second head, training-side only |
| Inference inputs | The contract's | One more: sketch noise drawn through NumPy, which must become a seeded host input (B.9, B.10) |
| Tests | That the framework is blind to the architecture | That, and that the host-input list and the feature stage stretch to a changed conditioning |
| Grade | **The acceptance criterion** | **The stretch goal** |

Failing the arms may be for a reason a contributor's model never meets. **The
prototype** (B.10): one exporter and sampler importing no model class exported
all six arms from two declarations and matched `sample_batch` at 8 steps within
2.4 × 10⁻⁷ at strengths (2, 2) and (2, 3): small random-weight models, native
onnxruntime, no browser.

| Option | Verdict | Why |
| --- | --- | --- |
| Be the accepted class; relax the check to `isinstance`; or a base class to inherit | Rejected | Nothing is gained: the joint export then fails in the noise draw (B.9); had the draw been traceable it would have been frozen at the example's value, silently. Subclassing also forces a contributor to read our internals |
| A registry entry or config class per architecture in our tree, as Optimum does, and as synths have (`ss:docs/guides/adding-a-new-synth.md:15-21`) | Rejected | A change of ours per architecture, holding the model's internals in a second place. Right for synths, which the pipeline must render. The exit for one architecture the protocol cannot take |
| A configuration file alone | Rejected | It can carry the wiring and coefficients, and does, as the manifest. It cannot carry the two modules, which are code |
| Keep the four-branch graph with an overridable conditioning hook; or trace `sample_batch` whole | Rejected | The second gives up D3's goals: steps as a setting, progress, abort between steps (§15.9). The first: JDF's branches are not "content or not, sketch or not"; the browser's feeds stay fixed |
| A Python entry point discovered among installed packages | Rejected | No file of ours changes, but it is a packaging convention that exists only here, and discovery imports every installed plugin |
| Bundle only: any tool may write the graphs | Kept as the admission layer | With no reference there is nothing for the parity checks to compare with |
| A structural protocol, the class named by a config's `_target_` as training already does (`ss:pkg/cli/train.py:647`), the bundle the product | **Taken** | Admission is by the bundle, generation by the protocol. Adding an arm touches the arm's file only; a change of internals breaks a check in the same commit |

**Cost.** The declaration is code that knows internals, run on the
contributor's machine (Q23). New worker load and feed code, upstream (G7), after
a merge (R12). Two public interfaces (R15). Toy-model evidence (Q20); no feature
work (Q21). **Exit**: for the conditional arms alone, lift three literals.

**The field survey.** Nobody drives an unknown iterative model from metadata
alone: metadata drives one graph and one pass, and a loop has a class the key
picks. Contributors are held to an interface by code behind a declared entry
point (competitions, `trust_remote_code`; E36, E37) or by weights against a
fixed harness with a closed registry (every row below). The first puts a
stranger's JavaScript in the user's tab, so only the second fits a browser; the
data-only route to another loop is a loop inside the graph (§15.9). The registry
is keyed by execution shape, and this design has one unnamed entry. Copied
(**Proposed**): a `shape` key the loader refuses by name (§7.5); Q40.

| Project | What it dispatches on; what it does with an unknown model | Source |
| --- | --- | --- |
| transformers.js | `config.model_type` into a class per architecture; the one flow-style model, Supertonic (E34), has its loop as a method. Unknown: falls back to a one-session, one-pass base class, or throws `Unsupported model type` | E8:115-137; E9:168-170; E10:62-72 |
| Optimum (optimum-onnx) | The pipeline's class name, one `ORT…Pipeline` per Diffusers pipeline. Unknown: raises; the generic class takes "any single-file ONNX model" | E11:463, :910-1053, :1196-1205; E12:2029-2030 |
| `onnxruntime-genai` | `model.type` in `config.json`; the loop is autoregressive decoding only. Unknown: throws | E13:11; E14:1830 |
| KServe V2; Triton ensembles | Tensor names, types and shapes, or a dataflow of steps between models; no code. Run anything as one forward pass or pipeline; no construct for iteration | E17:151-153; E18:42-43 |
| sherpa-onnx | `model_type` in the graph's own `metadata_props`, written at export; a C++ implementation per type, flow solver included. Refuses a graph without the key | E19:118-129, :189-199; E20:125-153 |

##### 14.6 The Diffusers shape

###### D17. The ONNX structure mirrors Diffusers, deliberately

**Decision.** A model is exported into the shape of a Diffusers ONNX pipeline,
in its vocabulary; rows 1, 2, 3 and 8 were so by accident and it becomes the
documented contract (§10.1). The mirror is of the shape, not the package: a
bundle is not loadable by Diffusers. **Serves** G10; G6 through rows 4 and 5.

| # | Practice | Diffusers | Ours | Verdict; what changes |
| --- | --- | --- | --- | --- |
| 1 | One session per component | Separate `OnnxRuntimeModel`s; Optimum one session per sub-model (E1, E4) | Roles `feature` and `once`, and `step`: four sessions | Aligned |
| 2 | Encode once, denoise per step | `_encode_prompt` before the loop (E1) | Conditioning once, velocity per stage | Aligned |
| 3 | Scheduler as a host object | `scheduler.step` outside every graph, interchangeable (E1, E4) | A closed set in the worker; the bundle names one (`impl@27e2e8db:sm/samplers.mjs:44-66`) | Aligned (§5.0). Only RK4 has a PyTorch twin (§5.5) |
| 4 | Guidance arithmetic on the host | numpy, outside the graph (E1) | An `Einsum` in the graph | **Differs arbitrarily.** D4; a re-export, result bit-identical (B.8) |
| 5 | Evaluate only the branches guidance needs | Two for CFG, one when the scale is at most 1 (E1); three for two conditions (E3) | Four, always; our PyTorch sampler three | **Differs; wrong.** D4; 1.95× per stage at the defaults (B.8) |
| 6 | Needed branches batched into one call | `np.concatenate([latents] * 2)` (E1) | Proposed: one call per branch at batch 1 | Differs for a reason: fixed shapes (D5) and one WASM thread, where a batch of two costs two evaluations. Unmeasured with threads on |
| 7 | Abort between steps | PyTorch pipeline: `self.interrupt` (E2); the ONNX pipeline has none (E1) | None on this branch. On `impl/clap-event-contract`, a flag tested before each field call (§6.4) | **Aligned** there. D12 |
| 8 | Per-step progress callback | `callback(step_idx, t, latents)` (E1) | "Sampling n/N" | Aligned |
| 9 | Parity validation | Optimum: `np.allclose` per output inside the export, on by default; off for its Diffusers export (E5, E4) | L1 and L2p as tests, outside the export call (§8) | Differs for a reason: ours checks more, later. The allclose moves into the export call (D16) |
| 10 | The loader follows the model's description | Sub-models and scheduler loaded entry by entry (E4) | A generated manifest read by a worker with hard-coded names and shapes | **Differs arbitrarily.** D16 |

We also skip on a weight of exactly zero, not a scale at most 1 (§5.5).
Rejected: an accidental or home-named structure (G10); one graph for the sampler
(D3); loadable by Diffusers, which needs dynamic batch axes (D5). **The
bit-exact constraint** (§8, B.8): host-side guidance keeps max abs error 0 at
200 steps with two and three non-zero branches; another runtime build or audio
decode loses it; threads untested (Q4). Only `impl:e2e/opendaw/sound-match.mjs`
asserts it. **Cost**: new digests (§9.5 step 9). **Exit**: a second shape.

______________________________________________________________________

#### 15. Alternatives Considered

##### 15.0 Comparison

| Option | Threads | ORT copies in the tab | Model persistence | Cancel | Parity proof needed before shipping | Divergence: copied or vendored code that changes (G7) | Files that change |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Site worker unchanged (current, D8)** | 1 | 2 | None | None; on `impl/clap-event-contract`, a `cancel` message (D12) | None: L3 is exact | None | `SurgeSoundMatch.ts`, `WclapDeviceEditor.tsx` for cancel |
| 14.1 Site worker, tuned | Chosen | 2 | None | A `cancel` message (§6.4) | L3 at a tolerance | Site copy: a few lines of `worker.mjs` | `worker.mjs:9`, optionally `sm/rk4.mjs` |
| 14.2 `lib/inference` task | cores − 1 | 1 | OPFS | Between calls | L3 at a tolerance; new ORT | Vendored `lib/`: a task that does not fit | `lib/inference/src/registry.ts`, a new file in `src/tasks/`, `src/Task.ts` |
| 14.3 `lib/inference` host, four keyed sessions | cores − 1 | 1 | OPFS | Between calls | L3 at a tolerance; new ORT | Vendored `lib/`: export the host, or a new entry point | `lib/inference/src/index.ts`, a new service in `app/src/service/`, ports of four `sm/*.mjs` |
| 14.4 Site worker plus an OPFS store | 1 | 2 | OPFS | Terminate only | None: bytes are still hashed | Site copy: `worker.mjs` accepts bytes | `worker.mjs:52-105`, `SurgeSoundMatch.ts` |
| 14.5 Single-branch velocity graph, host-side CFG | any | any | any | any | L1 and L2 again; L3 expected exact (B.8) | synth-setter exporter; the worker's field callback | `ssp:pkg/models/flow_onnx.py`, `worker.mjs:185-206`, `sm/guidance.mjs` |

##### 15.1 Site worker, tuned

| What | Requires | Buys | Costs | Choose it when |
| --- | --- | --- | --- | --- |
| Keep the site's worker; change the thread count (D10) and add the cancel flag of §6.4 | `worker.mjs:9` set to a small fixed number; a measurement that the page's isolation reaches the worker (§12 Q4); the flag, the message and the yield in `worker.mjs` (D12) | Up to about 4× on neural time if the browser behaves like native onnxruntime (D10), with a one-line diff | The copy is no longer byte-identical to the site, so every re-sync re-applies the change. The exact-zero parity result is expected to become a small non-zero one | Time-to-result is the main complaint and the port is not yet justified. **It is the best next step** |

##### 15.2 A task in `lib/inference`

| What | Requires | Buys | Costs | Choose it when |
| --- | --- | --- | --- | --- |
| Register Sound Match as a fifth entry in the task registry and run it through `Inference.run` (`lib/inference/src/Inference.ts:86-102`) | A `TaskDefinition` has exactly one `model` (`lib/inference/src/Task.ts:21-26`) and the store writes one `model.onnx` per task key (`lib/inference/src/ModelStore.ts:20-23`), so four graphs do not fit. Either the type grows a list of models, changing every existing task and the host's load path (`lib/inference/src/EngineHost.ts:45-66`), or the four graphs are merged into one file, which is graph surgery and breaks G1. The registry is a `const` in vendored code (`lib/inference/src/registry.ts:4-9`) | The house pattern end to end: OPFS storage, download progress, abort, one runtime | A structural change to a vendored package for one consumer. The match sits in the shared serial queue (`lib/inference/src/EngineHost.ts:124-132`) | Upstream openDAW itself wants multi-model tasks. Not before |

##### 15.3 `lib/inference`'s host with four keyed sessions

| What | Requires | Buys | Costs | Choose it when |
| --- | --- | --- | --- | --- |
| Skip the task layer. `EngineHost.ensureLoaded` takes any key and any model descriptor, and the worker keeps a session per key (`lib/inference/src/EngineHost.ts:45-66`; `lib/inference/src/workers/inference.worker.ts:8`, `:62-71`). Load the four graphs under four keys and run the sampler on the main thread against `sessionRunFor` (`lib/inference/src/EngineHost.ts:74-85`), testing the abort signal before each of the `4 × steps` velocity calls | One new export or method in vendored `lib/`: `EngineHost` is not exported (`lib/inference/src/index.ts:1-13`) and the installed instance is private (`lib/inference/src/Inference.ts:45`). Four `ModelDescriptor`s (`url`, `sha256`, `bytes`, `version`; `lib/inference/src/Task.ts:4-9`) pointing at `/sound-match/model/`. TypeScript ports of `sm/rk4.mjs`, `sm/guidance.mjs`, `sm/sketch_groups.mjs`, `sm/surge/decode.mjs`, `sm/fdn/noise.mjs`. A decision about the render: without `sm/engine/` there is no FXP (D13), so the engine is kept and called from the new service, or the sibling's apply step takes parameters only | OPFS storage, cancellation between any two calls (`lib/inference/src/EngineHost.ts:76`), crash handling (`:158-166`), one runtime, threads | A new ORT version, 1.31.1 against 1.29.0 (§13), so parity moves to a tolerance and needs L3 re-run and a new bound; L4 suggests 10⁻⁵ is the scale. The provider list always gains `wasm` (`lib/inference/src/workers/inference.worker.ts:66`), so a WebGPU run can fall back per operator without saying so (D9). Threads are `cores − 1`, too many on large machines by the native measurement (D10). Each call copies the three conditioning tensors through `postMessage` both ways with no transfer list (`lib/inference/src/EngineHost.ts:202`; `lib/inference/src/workers/inference.worker.ts:10-12`, `:77`): 147 KB per call, small beside the compute, unmeasured. The loop must bypass or occupy the serial queue | The feature is being prepared for upstream, or cancellation, persistence and threads are all wanted and 15.1 plus 15.4 would add up to the same divergence. **The right long-term home, not the right next step**: it changes the runtime, the thread count and the host at once, and each moves the numbers |

##### 15.4 Site worker plus a persistent store

| What | Requires | Buys | Costs | Choose it when |
| --- | --- | --- | --- | --- |
| Keep inference where it is and stop re-downloading: store verified bytes in OPFS and hand them to the worker | A branch in the worker that accepts bytes in the `load` message: it fetches by URL inside `loadModel` (`worker.mjs:52-89`) and its `new URL(name, root)` cannot express a `blob:` scheme. A small store in `app/src/service/` modelled on `ModelStore`, which is not exported and is single-file per task (15.2), or reuse of the plugin bundle store the sibling describes | 203 MB once per profile. No change to the numbers: the worker still hashes what it is given | A divergence in `worker.mjs`; 203 MB of origin storage; an eviction story (`ModelStore.evict` exists for the house store, `lib/inference/src/ModelStore.ts:54-58`) | Repeat-visit load time is the complaint and Q9 shows the HTTP cache does not already solve it |

##### 15.5 A single-branch velocity graph with host-side guidance

D4's proposed decision (§5.5; B.8). It changes the graphs, not where they run,
so it composes with every option above.

##### 15.6 Rejected at the export stage

In-graph integration, per-step-count, unrolled and whole-sample graphs: D3 and
§15.9. Baked guidance strengths: D4. Dynamic shapes, external weight files: D5.
The legacy tracer: D1. JavaScript features, native-operator export: D6. Baked or
host-side group masking: D14.

##### 15.7 Weight formats

The `.ckpt`, ONNX initializers, GGUF, `.npz`, a `weights_only` state dict, a
digest-only manifest, ONNX external data, safetensors as drift mechanism: D15.

##### 15.8 Model admission and the contributor-facing interfaces

| Compared | In |
| --- | --- |
| Being the accepted class, subclassing, a registry entry, an entry point, an exporter-side config class, a bundle with no Python contract, a configuration file with no code; a gate on the class against a gate on the contract; contributor code behind an entry point against a fixed harness with a closed registry (the field survey) | D16 |
| Structures other than the Diffusers shape | D17 |
| A state blob, contributor-supplied decoder code, a 0-to-1 fraction converted by the host, names, other standards' addressing; one interleaved event list against two; the three ways to express note timing; host-supplied note fields | D18 |
| Other weight formats for contributed weights | D15 |

##### 15.9 In-graph sampling: the solver inside the graph

The integration moves out of host JavaScript and into ONNX: in its full form a
bundle is feature graphs and one graph that takes the features and the noise and
returns the final state, and the host has no integrator. D3 weighs this by what
it breaks for the shipped model. It is developed here because it is shipped
practice for a flow-matching model, and because "one graph, one call" is the
only contract anything drives generically from data (§1 finding 7): the one
route by which a model whose sampler we do not implement (another integrator, a
warped time grid, an endpoint parameterisation, a distilled few-step sampler)
could run with no runtime change and no contributor JavaScript (G10, past its
bound). It also removes the `4 × steps` host round trips, which D3 measures as
worth little (G6).

**The forms.** (v) is built; under RK4, (iii) and (iv) step four evaluations.

| Form | Precedent | What the host does | Steps a run-time setting | Progress and stop between steps | Clean by §7.1 |
| --- | --- | --- | --- | --- | --- |
| (i) The whole solver, unrolled at export | Matcha-TTS, flow matching: the exported function is the whole `synthesise` call with `n_timesteps` a Python number (E22:35-49), around an Euler loop (E24:55-79). "you should specify it during export (not during inference)", default 5 (E23:213) | One `session.run` | No: fixed at export | No | Yes for checks 1 to 4: a plain trace, no `Loop` |
| (ii) An ONNX `Loop` around the field | None found in a shipped diffusion or flow model | One `session.run` | Yes: the trip count | No | No: check 4. ORT Web's WebGPU table lists `If` and neither `Loop` nor `Scan` (E27:65) |
| (iii) The update rule inside the step graph | Supertonic as run by transformers.js: the graph takes `timestep` and `num_inference_steps` and returns `denoised_latents`; the host only counts (E10:62-72) | A counted loop with no arithmetic | Yes | Yes | Yes |
| (iv) The update rule as its own small graph | The WebNN z-image-turbo demo: `scheduler_step_model_f16.onnx`, listed at 4 KB, "Use ONNX helper model for the scheduler Euler step" (E25:120-124, :1052). The time schedule stays in the demo's JavaScript | A counted loop, two calls per step, and the schedule | Yes | Yes | Yes |
| (v) The integrator on the host (built, D3) | Diffusers and Optimum (D17); sherpa-onnx's ZipVoice solver in C++ (E20:139-150); every Stable Audio port (§15.10) | The loop and the arithmetic | Yes | Yes | Yes |

**Why not chosen** for the shipped model and for the first registered shape.

| Goal | What in-graph sampling does to it |
| --- | --- |
| Step count (G3) | Under (i) it is fixed at export. The dialog accepts 1 to 20000 and the menu offers 20 and 200 (D3). Matcha's precedent is five Euler steps, so five field evaluations; ours is 200 Euler steps, 200 graph calls and 800 field evaluations (§5.5), for which D3 derives about 320,000 nodes. The precedent shows the form works two to three orders of magnitude below our default; whether it loads at 20 steps was not tried (§12 Q38) |
| A live tab (G4) | Under (i) and (ii) a match is one `session.run`: no "Sampling n/N" and no point between steps at which to stop, so D12's cancellation has no step at which to act. At the recorded 344 ms per call (§1) that is over four minutes without progress |
| Replay (G2) | Matcha draws its noise inside the traced call (`torch.randn_like`, E24:51). Here the noise is a host input so that a run can be replayed in PyTorch (§5.5), and the hygiene gate refuses a random operator (§7.5). This constrains the form and does not rule it out: the noise stays an input |
| The parity seam | The per-call check at 2e-5 (§8 L1) has nothing to compare under (i) or (ii). The trajectory check is all that remains |
| Forms (iii) and (iv) | Keep G3 and G4 and lose little. Not chosen because the model has one integrator, it is already on the host and tested against its PyTorch twin (§5.5), and nothing measured says the host loop costs time (D3) |

**Cost of adopting it as a second registered shape.** One more value of the
manifest's `shape` key (§7.5) and one loader branch with no loop. The cost lands
on the contributor: under (i) "fast" and "full" are two bundles, with no
progress and no stop short of terminating the worker; graph size and
session-creation time grow with the step count, unmeasured. The one numerical
check left is the trajectory. **Cost of not adopting it.** G10's bound stands: a
model with another sampler waits for a reviewed addition to the worker's closed
set (§5.5; D16). **Status.** Rejected by the owner, for the shipped model and as
a second registered shape (§12 Q39): the contributed model is the field, the
sampler is separate and the worker runs the loop. Two research reports had
recommended a single-pass shape with form (iii) beside it.

##### 15.10 Adopting an existing sampler runtime

Drive the graphs with a maintained browser library for diffusion or flow models
over ONNX instead of owning `sm/rk4.mjs`. **None exists**, so the sampler stays
ours to test (§12 R4); the field too keeps it in host code, the shape D17
mirrors. **Choose it when** one appears; watch `onnxruntime-genai` (E15).

| Project | Runs where | Where the sampler lives | State |
| --- | --- | --- | --- |
| `dakenf/diffusers.js` | Browser, a fork of onnxruntime-web | In the library: a JavaScript port of Diffusers pipelines | Dead: last commit 2024-06-27 (E21) |
| transformers.js | Browser, onnxruntime-web | No diffusion pipeline. One iterative denoiser, Supertonic, as a per-model method (E10:62-72) | Maintained; a model type it does not know is not run (E8:133-137) |
| `onnxruntime-genai` | Native, bindings | An autoregressive loop only (E13:11). "The bottleneck is the C++ `Generator`, which assumes autoregressive token generation"; diffusion is "in scope for schema design, out of scope for v2.0 implementation"; its design issue sketches a dedicated denoising executor as a later phase (E15) | "Stable diffusion" is "Under development" (E13:17-19); the pull request for it closed unmerged on 2026-01-16 (E16) |
| optimum-onnx | Python | Diffusers' own Python pipeline and scheduler classes; ONNX supplies the sessions (E11:910-1053) | Maintained; not a browser runtime |
| ONNX Runtime's own SD tools | Python | A `diffusion_schedulers.py` beside the pipeline (E33) | A benchmark and demo |
| WebNN developer-preview demos | Browser, onnxruntime-web | Inline in each demo: `const sigma = 14.6146` and a step function headed "Poor mens EulerA step" (E26:384, :418) | Demos, not a library |
| Other browser ports | Browser | Inline in an adapter, or model-specific, some not over ONNX (E41) | — |
| `stable-audio-tools` (Stability) | Python | Python functions. No export tooling: 0 code-search hits for `onnx`, `torchscript`, `tensorrt`; its one "export", `unwrap_model.py`, saves a PyTorch checkpoint (E28) | No browser path |
| Stable Audio 3 (Stability) | MLX, LiteRT, TensorRT (E30:8-10) | Official ONNX exists (E29) as a build input: "download ONNX from HF, compile to TRT for the local GPU" (E31:9). The "Web UI" is a Gradio app (E30:32). An ONNX Runtime backend is an open outside pull request (E32) | No official browser path; third-party browser ports keep the sampler in JavaScript (E39) |

______________________________________________________________________

#### Appendix A: Graph Inspection

```python
import onnx, collections
for name in ["frontend", "sketch", "conditioning", "velocity"]:
    m = onnx.load(f"{name}.onnx"); g = m.graph
    print(name, m.ir_version, m.producer_name, m.producer_version,
          [(o.domain, o.version) for o in m.opset_import], len(m.functions))
    print([(v.name, v.type.tensor_type.elem_type,
            [d.dim_value for d in v.type.tensor_type.shape.dim])
           for v in [*g.input, *g.output]])
    print(collections.Counter((n.domain, n.op_type) for n in g.node))
    print(any(i.data_location == 1 for i in g.initializer))  # external?
    onnx.checker.check_model(m)
```

| Graph | Nodes | Initializers | Operator types (count) |
| --- | --- | --- | --- |
| `frontend` | 49 | 17 | Mul 8, Max 6, Div 6, Sub 6, Unsqueeze 4, Log 4, ReduceMax 4, Gather 2, Conv 2, Split 2, Add 2, MatMul 2, Concat 1 |
| `sketch` | 307 | 129 | Slice 72, Unsqueeze 69, ReduceMean 34, ReduceMax 33, Conv 12, Div 9, Mul 9, Clip 7, LeakyRelu 7, Add 6, Concat 6, Reshape 5, Pow 5, Sub 4, Pad 3, Transpose 3, Log 3, Where 3, ReduceSum 3, Split 2, Max 2, Abs 2, Sqrt 2, Equal 1, IsNaN 1, LayerNormalization 1, Squeeze 1, Softmax 1, GreaterOrEqual 1 |
| `conditioning` | 376 | 128 | Reshape 73, Transpose 68, Add 53, MatMul 44, Mul 35, Gather 27, LayerNormalization 16, Unsqueeze 11, Squeeze 8, Softmax 8, Gemm 8, Div 8, Erf 8, Slice 4, Greater 1, Cast 1, Expand 1, Conv 1, Concat 1 |
| `velocity` | 1591 | 147 | Add 272, Transpose 252, Mul 249, Reshape 192, MatMul 164, Gather 104, LayerNormalization 62, Unsqueeze 53, Gemm 50, Div 44, Erf 44, Squeeze 32, Softmax 32, Split 16, Einsum 11, Concat 6, Slice 4, Cos 1, Sin 1, Expand 1, Tile 1 |

Run on `sm/model/` with `onnx` 1.22.0. All four: IR version 10, producer
`pytorch 2.12.0+cu130`, opset imports `('', 18)` only, 0 functions, no external
data, checker passes, every input and output `FLOAT` with static dimensions
(§5.1). No random operator, no `STFT`, no `Loop`, `Scan` or `If`. This table is
the baseline for §7.4: a re-export whose inventory differs is a change to
review.

#### Appendix B: Experiments Run for This Document

**All of B:** 2026-12-08; AMD Ryzen Threadripper 7980X, `nproc` 128;
synth-setter's venv: `torch` 2.12.0+cu130, `onnx` 1.22.0, `onnxruntime` 1.29.0,
`onnxscript` 0.7.2, `safetensors` 0.8.0, `torchaudio` 2.11.0+cu130, `pesto`
2.0.1, `librosa` 0.11.0; Node 26.14.0 (B.8). Private code from `git archive`s of
`af62302e`, `7f042ba7` in scratch. No private storage access, so no real checkpoint was run.

##### B.1 The public export tests

Ran: §3.1 step 1, `-p no:cacheprovider -n0`: **42 passed, 15 warnings in 17.21
s** (14 + 1 `FutureWarning`, `isinstance(treespec, LeafSpec)`, PyTorch's own);
logs "Skipped deduplication of initializer 'expand_1' as it is a graph input or
output".

##### B.2 The shipped graphs under native onnxruntime

Ran: Python ports of `sm/fdn/noise.mjs` (seed 17), `sm/rk4.mjs` (float32
rounding kept), `sm/surge/decode.mjs`; `CPUExecutionProvider`; weights `(−1, 0,
0, 2)`, all groups. On: `e2e/opendaw/reference.wav` (16-bit stereo, 44.1 kHz,
176400 frames) over 32768. Errors: 89 values by id, `reference-expected.json`.

| Steps | Threads | Calls | Neural s | ms per call (median) | Max abs error | Mean abs error | Pitch | Note window (s) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20 | 1 | 80 | 11.98 | 149.9 | 0.0023828656 | 1.3455e-4 | 67 | 0.2298863, 2.3460084 |
| 20 | 2 | 80 | 6.96 | 86.5 | 0.0023828656 | 1.3455e-4 | 67 | 0.2298863, 2.3460084 |
| 20 | 4 | 80 | 4.40 | 52.9 | 0.0023828656 | 1.3455e-4 | 67 | 0.2298863, 2.3460084 |
| 20 | 8 | 80 | 3.59 | 38.0 | 0.0023828750 | 1.3455e-4 | 67 | 0.2298862, 2.3460084 |
| 20 | 32 | 80 | 5.57 | 69.6 | 0.0023828414 | 1.3454e-4 | 67 | 0.2298863, 2.3460084 |
| 200 | 1 | 800 | 121.29 | 151.8 | 2.1558e-5 | 1.4456e-6 | 67 | 0.2268338, 2.3390121 |
| 200 | 8 | 800 | 31.25 | 37.7 | 2.1718e-5 | 1.4466e-6 | 67 | 0.2268338, 2.3390121 |
| Published record (`docs/results/sound-match-full-2026-12-02.json:20-25`) | — | — | — | — | — | — | 67 | 0.22683358, 2.33901259 |
| Browser, recorded (`docs/results/*.json:11`) | 1 | — | — | — | 0.0023829066 at 20 steps (the port agrees to 4 × 10⁻⁸); 0 at 200 | — | — | — |

##### B.3 The legacy tracer on the public and private wrappers

Ran: `torch.onnx.export(..., opset_version=18, external_data=False)`. On: small
models from `ss:tests/models/test_flow_onnx.py:21-60` and
`ssp:tests/models/test_flow_onnx.py:20-100` (`ssp@af62302e`); feature modules on
a `[1, 2, 176400]` zero waveform. Every `dynamo=True` export: checker passes,
only `('', 18)`, 0 functions, no `Loop`, `Scan` or `If`.

| Module | `dynamo=True` | `dynamo=False` |
| --- | --- | --- |
| Public `FlowConditioning` | OK, 73 nodes; inputs `mel`, `sketch_ctrl`, `sketch_keep` | `TypeCheckError` in `synth_setter.sketch.resample_sketch_controls`: parameter `output_frames`, "Actual value: i64[](torch)", "Expected type: <class 'int'>" |
| Public `FlowVelocity` | OK, 279 nodes; inputs `x`, `t`, `conditioning`, `controls`, `null_controls`, `branch_weights` | `TypeError: too many positional arguments` |
| Private `FlowConditioning` | OK, 74 nodes | `TypeCheckError` in `synth_setter.sketch.pool_sketch_controls`, parameter `output_frames`, "Actual value: i64[](torch)" |
| Private `FlowVelocity` | OK, 279 nodes | `TypeError: too many positional arguments` |
| `BaselineFlowConditioning` | OK, 51 nodes | `UnsupportedOperatorError`: `aten::_transformer_encoder_layer_fwd` at opset 18 |
| `BaselineFlowVelocity` | OK, 163 nodes | `TypeError: too many positional arguments` |
| `StereoMelFrontend` | OK, 49 nodes | OK |
| `MusicSketchFrontend` | OK, 307 nodes | OK |

##### B.4 The private export tests

Ran: §3.1 step 3 with `-p no:cacheprovider -n0 -q`. On: the scratch copy of
`ssp@af62302e`. Result: **2 failed, 55 passed, 8 errors**.

| File under `tests/` | Passed | Failed or errored | Why |
| --- | --- | --- | --- |
| `models/test_flow_onnx.py` | 38 | 0 | — |
| `models/test_mel_frontend.py` | 7 | 0 | — |
| `models/test_music_frontend.py` | 4 | 3 errors | Fixture downloads `stats.npz` |
| `tools/test_export_browser_surge_bundle.py` | 2 | 1 failed, 5 errors | Fixtures download `stats.npz`; one test the default checkpoint |
| `tools/test_export_browser_surge_comparison.py` | 1 | 1 failed | Downloads the configured checkpoints |
| `tools/test_export_browser_surge_preset_defaults.py` | 3 | 0 | — |
| All ten non-passes | — | — | One cause: `rclone copyto` from `r2:experiments/browser-evaluation/<sha>/` exits 1, "Source doesn't exist or is a directory and destination is a file". None reached an assertion. Not run as a result: the real-bundle tests (`ssp:tests/tools/test_export_browser_surge_bundle.py:245-268`, `:292-332`) and the graph-versus-module comparison (`ssp:tests/models/test_music_frontend.py:213-241`) |

##### B.5 Provenance and re-export of the shipped graphs

Ran: each `…/src/synth_setter/` frame of every node's
`pkg.torch.onnx.stack_trace`, by file, line and text, `git show <rev>:<path>`.

| Graph | Nodes with a trace | Distinct repository frames | Files (under `models/`) | Match `ssp@d338665d` | Match `ssp@af62302e` | Match public `ss:` |
| --- | --- | --- | --- | --- | --- | --- |
| `frontend` | 47 | 13 | `mel_frontend.py`, `music_frontend.py` | 13 | 13 | 10 |
| `sketch` | 305 | 6 | `music_frontend.py` | 6 | 6 | 0 |
| `conditioning` | 376 | 16 | `components/sketch_tokens.py`, `components/transformer.py`, `flow_onnx.py` | 16 | 16 | 3 |
| `velocity` | 1575 | 27 | `components/transformer.py`, `flow_onnx.py` | 27 | 27 | 21 |
| **Total** | | **62** | | **62** | **62** | **34** |
| Path prefix | | | Every repository frame: `<checkout>/src/synth_setter/`. A further 31 distinct frames under that checkout's `.venv/lib/python3.12/site-packages/` | | | |

Ran: `MusicSketchFrontend(sample_rate=44100, output_frames=32,
pitch_zero_threshold=0.1)` exported twice (`export_music_sketch_onnx`);
`StereoMelFrontend` once, from the shipped `frontend.onnx`'s own `left.mean`,
`left.std`, `right.mean`, `right.std`, each `(1, 128, 401)` (source untested).

| Comparison with the shipped file | `sketch.onnx` | `frontend.onnx` |
| --- | --- | --- |
| Two exports here, same path | Byte-identical: both 27,499,677 bytes, SHA-256 `a0ba5167…` | Exported once |
| Size here / shipped | 27,499,677 / 27,507,692 | 11,576,502 / 11,578,871 |
| Node list (operator, inputs, outputs), in order | Equal, 307 nodes | Equal, 49 nodes |
| Initializer names | Equal, 129 | Equal, 17 |
| Initializer values | Equal but one: `unsqueeze_5`, shape `(1, 251, 1)`, 49 of 251 entries differ, largest difference 7.6 × 10⁻⁶ on values up to 76.6, one unit in the last place of float32. It is PESTO's CQT length factors, recomputed at construction (`ssp:pkg/models/music_frontend.py:171-172`) | All equal. For reference: `left.kernels`, `right.kernels` `(1104, 1, 1102)`; `left.mel_basis`, `right.mel_basis` `(128, 552)` |
| Node metadata bytes here / shipped | 199,925 / 207,741; first difference is the path prefix in `stack_trace` | Not measured |
| Shipped graph against the private PyTorch module, max abs difference. Input `e2e/opendaw/reference.wav`, `[1, 2, 176400]` float32; `onnxruntime` 1.29.0, one thread | 6.7174 × 10⁻⁵ (largest value 1.0); 108 non-zero pitch entries in both, identical pattern of zeros | 1.0014 × 10⁻⁵ (largest value 5.676) |

##### B.6 The live site

Ran: `curl` against `https://synth.tinaudio.com/`; `sha256sum` against
`git show <rev>:<path> | sha256sum` in the private repository and against `sm/`.

| Comparison | Result |
| --- | --- |
| Live vs `sm/`: `surge/{worker,decode,author,audio}.mjs`, `rk4.mjs`, `guidance.mjs`, `sketch_groups.mjs`, `fdn/noise.mjs`, `engine/runtime.mjs`, `model/manifest.json`, `engine/manifest.json` | 11 of 11 identical |
| Live vs private commits, 17 worker, sampler, designer and engine-runtime sources | `366db0aa`, `af62302e`, `136cc0ca`, `af49e39b`: 17 of 17. `d338665d`: 7. `7e4cba50`: 9. `0800abb9`: 16 |
| Live vs private commits, 16 poster pages, styles and figure images | `366db0aa`, `136cc0ca`, `af49e39b`: 16 of 16. `af62302e`: 15 (`figures/browser-artifact-path.svg`). `4d2d3f1c`, `0800abb9`: 13 |
| Live `models/simple-sketch/manifest.json` vs live `model/manifest.json` | Identical |
| Live `model/frontend.onnx`, `model/preset.fxp` | 11,578,871 and 52,662 bytes; SHA-256 equal to `sm/model/manifest.json:1120-1127` |
| Live `model/{sketch,conditioning,velocity}.onnx` | **Not obtained.** HTTP 302 to the object store, which answered `401 Unauthorized` with a 16,794-byte HTML body |
| Response headers on `/` and on the redirect | `cross-origin-opener-policy: same-origin`, `cross-origin-embedder-policy: require-corp`; on `/`, `cache-control: public, max-age=0, must-revalidate` |
| `surge/start.mjs` | `location.replace("/");`, the body written by the site exporter's poster-only mode (`ssp:pkg/web/surge/export-site.mjs:146-148`) |
| All 33 compared files | Three commits match: `366db0aa`, `136cc0ca`, `af49e39b` (branches in §1). `af49e39b` is `af62302e` plus one commit, "restore the browser label on the inference figure" |
| Other branches containing `d338665d` | `4d2d3f1c` (head of one fix branch) and `0800abb9` (head of one feature branch) each differ from the live site in three or more files |

##### B.7 safetensors experiments

Ran: `safetensors` 0.8.0. On: the small sketch model of
`ssp:tests/models/test_flow_onnx.py:20-60`, 53 state-dict tensors, all float32.
The second table is the shipped graphs' initializers.

| Experiment | Result |
| --- | --- |
| `save_file(state_dict, path, metadata=None)`, 6 writes, tensor insertion order alternately reversed | 1 distinct SHA-256 |
| Same, `metadata` with 1 key | 1 distinct SHA-256 |
| Same, `metadata` with 3 keys | 4 distinct SHA-256 |
| Same, `metadata` with 8 keys | 6 distinct SHA-256. A header read back listed the keys as `k5, k7, k4, k0, k1, k3, k6, k2` |
| Header of a written file | 5,280 bytes of JSON; first `__metadata__`, then tensors by name; an entry is `{"dtype": "F32", "shape": [16], "data_offsets": [0, 64]}` |
| Zero every parameter of a fresh model, then `load_state_dict(load_file(path), strict=True)` | "All keys matched successfully" |
| `export_flow_onnx` from the original model and from the safetensors-loaded model, same directory | `conditioning.onnx` and `velocity.onnx` byte-identical between the two |
| Each state-dict tensor searched for among the initializers of the two exported graphs | 53 of 53 found: 39 bit-identical as stored, 14 bit-identical after transpose, 0 unmatched |
| How the search works (prototype of §9.4's verifier) | Pool every initializer of the two graphs by `(shape, bytes)`; a tensor is "identical" if its contiguous bytes are in the pool, "transposed" if it is two-dimensional and its transpose is, else "unmatched" |

| Graph | Initializers | float32 | int64 | float32 values | Named after a module parameter | Largest |
| --- | --- | --- | --- | --- | --- | --- |
| `conditioning.onnx` | 128 | 110 | 18 | 13,617,156 | 77, prefix `model.`, holding 2,667,520 values | `val_64` and five like it, `(512, 1536)` |
| `velocity.onnx` | 147 | 129 | 18 | 26,519,684 | 124, prefix `field.`, holding 26,519,168 values | `field.layers.N.cond.1.weight`, `(3072, 512)` |
| Both | | | | 40,136,840; × 4 bytes = 160,547,360 bytes, the size lower bound of §9.4 | | |

##### B.8 Host-side guidance on the shipped graph, in the deployed runtime

Ran: the worker's neural path (`worker.mjs:159-208`) under Node 26.14.0: the
vendored `sm/ort/ort.webgpu.min.mjs` (1.29.0), `executionProviders: ["wasm"]`,
`numThreads = 1`, and `sm/`'s `rk4.mjs`, `guidance.mjs`, `sketch_groups.mjs`,
`fdn/noise.mjs`, `surge/decode.mjs` unchanged. On: `e2e/opendaw/reference.wav`,
seed 17, mode `both`, all groups. "Bit-identical": the 92 float32 as integers.

| Setup | Detail |
| --- | --- |
| Decodes | "PCM": 16-bit samples over 32768. "Chromium": the body of `decodeStereo` (`sm/surge/audio.mjs:72-89`) run in headless Chromium 153.0.8010.12 through Playwright and saved. They differ in 46,034 of 352,800 samples, by at most 1.47 × 10⁻⁶ |
| Single-branch graphs | Cut from the shipped `velocity.onnx` with `onnx.utils.extract_model`, one per input of the final stack: `einsum_3` (unconditional), `einsum_7` (sketch only), `einsum_11` (content only), `einsum_15` (full); 434, 434, 484 and 484 nodes against 1,591; 106.8 MB to 106.9 MB each. Scratch only: cutting a graph is the surgery G1 forbids, used to measure, not proposed as a way to ship |
| Host-guided field | One call per non-zero weight; float32 weighted sum in branch order. Saving per stage: 1.95× with two live branches (the defaults), 1.24× with three, results unchanged |
| Threads | More than one: the runtime failed to initialise under Node ("no available backend found"), so no thread figures (Q4). Up to six runs shared the host, one thread each; stage times agree across them to about 3 % |
| Native onnxruntime 1.29.0, the Chromium samples and the same noise, float32-storing port of the integrator, 20 steps, against the WASM result below, raw 92-vector | 1 thread: 81 of 92 values differ, max abs difference 4.57 × 10⁻⁶. 8 threads: 77, 5.16 × 10⁻⁶ |

| Decode | Field | c, s | Steps | Field evaluations | Neural s | ms per stage (median) | Max abs error vs the published record | 92-vector vs four-branch |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PCM | Four-branch | 2, 2 | 20 | 320 | 40.35 | 505.9 | 0.0023828991688787937 | — |
| PCM | Host-guided | 2, 2 | 20 | 160 | 21.21 | 261.4 | 0.0023828991688787937 | Bit-identical |
| PCM | Four-branch | 2, 3 | 20 | 320 | 40.35 | 506.1 | Not comparable: other strengths | — |
| PCM | Host-guided | 2, 3 | 20 | 240 | 32.16 | 408.2 | Not comparable | Bit-identical |
| PCM | Four-branch | 2, 2 | 200 | 3200 | 396.64 | 491.9 | 2.2880733 × 10⁻⁵ | — |
| PCM | Host-guided | 2, 2 | 200 | 1600 | 203.80 | 252.5 | 2.2880733 × 10⁻⁵ | Bit-identical |
| Chromium | Four-branch | 2, 2 | 20 | 320 | 41.03 | 516.4 | 0.0023829066194593906 | — |
| Chromium | Host-guided | 2, 2 | 20 | 160 | 21.76 | 268.3 | 0.0023829066194593906 | Bit-identical |
| Chromium | Four-branch | 2, 2 | 200 | 3200 | 405.57 | 504.4 | **0** | — |
| Chromium | Host-guided | 2, 2 | 200 | 1600 | 208.79 | 259.3 | **0** | Bit-identical |

##### B.9 The ablation arms against the exporter on their own branch

Ran: `export_flow_onnx` (the two-graph exporter; no bundle, feature graph or
worker) at `ssp@7f042ba7`, whose `flow_onnx.py` is the same blob as at
`a613b5e0` (`7f7dbc37`). On: six small models, the suite's encoder and field
(`ssp@7f042ba7:tests/models/test_flow_onnx.py:20-60`) on a 32-frame sketch grid.

| Arm | Class | Controls, groups | `export_flow_onnx` | With the type check bypassed (`_export_graphs`) |
| --- | --- | --- | --- | --- |
| cond, music | `VSTFlowMatchingModule` | 386, 3 | Exports. Tokens equal PyTorch's within 2.4 × 10⁻⁷ on a second sketch | — |
| cond, mel | `VSTFlowMatchingModule` | 514, 4 | Exports. Within 1.5 × 10⁻⁷ | — |
| cond, SAME-L | `VSTFlowMatchingModule` | 642, 4 | Exports. Within 2.4 × 10⁻⁷ | — |
| joint: music, mel, SAME-L | `JointSketchFlowMatchingModule` | 386, 3; 514, 4; 642, 4 | All three: `ValueError: ONNX export requires the standard velocity-parameterized flow model` | All three: `TorchExportError`, caused by `RuntimeError: .numpy() is not supported for tensor subclasses.` |
| Calibration | | | That branch's own `tests/models/test_flow_onnx.py`: 31 of 31 pass | |
| All six | | | `isinstance(model, VSTFlowMatchingModule)` is true | The `.numpy()` call is in `sketch_noise` (`ssp@7f042ba7:pkg/models/joint_sketch_flow_matching_module.py:324-326`) |

##### B.10 Export by declaration, prototype

Ran: `generic_export` and `generic_sample`, which import no model class and read
no model attribute, with two declarations standing in for each class's method
(§7.5); step graph `field(x, t, conditioning, control_tokens=controls)`; export
at `opset_version=18, dynamo=True` with the hygiene rules asserted; sampling
from the manifest alone, float32 RK4. On: B.9's six models, native onnxruntime;
reference `model.sample_batch`, 8 steps, same noise (joint arms: the model's own
sketch-noise draw, fed in). All twelve comparisons pass `rtol = atol = 2e-5`.

| Arm | Run-once graph: nodes, inputs | Step graph, nodes | Max abs difference from `sample_batch`, (2, 2) | (2, 3) | Branches per stage |
| --- | --- | --- | --- | --- | --- |
| cond, music | 68; `mel`, `sketch_ctrl` | 90 | 1.19 × 10⁻⁷ | 1.19 × 10⁻⁷ | 2, 3 |
| cond, mel | 76; `mel`, `sketch_ctrl` | 90 | 1.19 × 10⁻⁷ | 1.19 × 10⁻⁷ | 2, 3 |
| cond, SAME-L | 76; `mel`, `sketch_ctrl` | 90 | 1.19 × 10⁻⁷ | 1.19 × 10⁻⁷ | 2, 3 |
| joint, music | 87; `mel`, `sketch_ctrl`, `sketch_noise` | 90 | 1.19 × 10⁻⁷ | 2.38 × 10⁻⁷ | 2, 3 |
| joint, mel | 103; `mel`, `sketch_ctrl`, `sketch_noise` | 90 | 2.38 × 10⁻⁷ | 2.38 × 10⁻⁷ | 2, 3 |
| joint, SAME-L | 103; `mel`, `sketch_ctrl`, `sketch_noise` | 90 | 1.19 × 10⁻⁷ | 2.38 × 10⁻⁷ | 2, 3 |
| cond, music: the branch's four-branch `velocity.onnx` fed one-hot weights against the prototype's step graph, one thread, 20 random states and times | Run-once outputs bit-identical | — | Exactly 0 on all four branches. The small model has one conditioning slot; the real one has 8 (Q19) | — | — |

______________________________________________________________________

#### Appendix C: External Sources for the Field Survey

Cited by key, as `E8:115` for line 115 of E8. E1 to E7 are D12's and D17's.
**Read** = fetched on 2026-12-08 and the cited line found there; a GitHub file
is `main` or `master` on that day, so a line number can move. **Reported** =
taken from one of the five research reports at the URL the report gives, not
re-read. Star and download counts and the reports' effort estimates were not
verified and are not used.

| Key | Source | Status | Used for |
| --- | --- | --- | --- |
| E1 | `https://raw.githubusercontent.com/huggingface/diffusers/v0.30.0/src/diffusers/pipelines/stable_diffusion/pipeline_onnx_stable_diffusion.py` | Read | Diffusers' ONNX pipeline: components, host loop, guidance, callback |
| E2 | `https://raw.githubusercontent.com/huggingface/diffusers/v0.30.0/src/diffusers/pipelines/stable_diffusion/pipeline_stable_diffusion.py` | Read | The PyTorch pipeline's `interrupt` between steps |
| E3 | `https://raw.githubusercontent.com/huggingface/diffusers/main/src/diffusers/pipelines/stable_diffusion/pipeline_stable_diffusion_instruct_pix2pix.py` | Read | Three guidance branches for two conditions |
| E4 | `https://raw.githubusercontent.com/huggingface/optimum/v1.23.3/optimum/onnxruntime/modeling_diffusion.py` | Read | Optimum loads sub-models and scheduler by description |
| E5 | `https://raw.githubusercontent.com/huggingface/optimum-onnx/main/optimum/exporters/onnx/convert.py` | Read | Optimum's per-output `np.allclose` validation at export |
| E6 | `https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.RunOptions.html` | Read | ORT's JavaScript `RunOptions`; no abort signal |
| E7 | `https://onnxruntime.ai/docs/api/python/api_summary.html` | Read | ORT's Python `RunOptions.terminate` |
| E8 | `https://github.com/huggingface/transformers.js/blob/main/packages/transformers/src/models/auto/modeling_auto.js` | Read: 115-137 | Dispatch on `config.model_type`; `Unsupported model type` |
| E9 | `https://github.com/huggingface/transformers.js/blob/main/packages/transformers/src/models/modeling_utils.js` | Read: 168-170 | The default model type's forward is `encoder_forward` |
| E10 | `https://github.com/huggingface/transformers.js/blob/main/packages/transformers/src/models/supertonic/modeling_supertonic.js` | Read: 62-72 | A per-model class holding a counted denoising loop |
| E11 | `https://github.com/huggingface/optimum-onnx/blob/main/optimum/onnxruntime/modeling_diffusion.py` | Read: 463, 910-1053, 1196-1205 | One class per Diffusers pipeline; lookup by class name |
| E12 | `https://github.com/huggingface/optimum-onnx/blob/main/optimum/onnxruntime/modeling.py` | Read: 655-1941, 2029-2030 | One `ORTModelFor…` class per task; `ORTModelForCustomTasks` |
| E13 | `https://github.com/microsoft/onnxruntime-genai/blob/main/README.md` | Read: 11, 17-19 | "the generative AI loop"; Stable diffusion "Under development" |
| E14 | `https://github.com/microsoft/onnxruntime-genai/blob/main/src/models/model.cpp` | Read: 1830 | The throw on an unknown `model_type` |
| E15 | `https://github.com/microsoft/onnxruntime-genai/issues/2114` | Read via the GitHub API: issue body, open | Generator assumes autoregression; diffusion out of v2.0 |
| E16 | `https://github.com/microsoft/onnxruntime-genai/pull/1478` | Read via the GitHub API | "[WIP]Stable Diffusion in GenAI", closed unmerged 2026-01-16 |
| E17 | `https://github.com/kserve/kserve/blob/master/docs/predict-api/v2/required_api.md` | Read: 151-153; no word "loop" or "iterat…" on the page | Model metadata is names, versions, platform, inputs, outputs |
| E18 | `https://github.com/triton-inference-server/server/blob/main/docs/user_guide/ensemble_models.md` | Read: 42-43; no word "loop" or "iterat…" on the page | An ensemble is a dataflow of steps between models |
| E19 | `https://github.com/k2-fsa/sherpa-onnx/blob/master/scripts/vits/export-onnx-ljs.py` | Read: 118-129, 189-199 | `model_type` written into `metadata_props` at export |
| E20 | `https://github.com/k2-fsa/sherpa-onnx/blob/master/sherpa-onnx/csrc/offline-tts-zipvoice-model.cc` | Read: 125-153 | A flow solver in runtime C++, Euler, per-step callback |
| E21 | `https://github.com/dakenf/diffusers.js` | Read via the GitHub API: last commit, `pushed_at` | JavaScript port of Diffusers; last commit 2024-06-27 |
| E22 | `https://github.com/shivammehta25/Matcha-TTS/blob/main/matcha/onnx/export.py` | Read: 35-49, 121, 137, 172-173 | Whole `synthesise` call exported; `n_timesteps` an export argument |
| E23 | `https://github.com/shivammehta25/Matcha-TTS/blob/main/README.md` | Read: 213 | `n_timesteps` a hyper-parameter, not a model input; default 5 |
| E24 | `https://github.com/shivammehta25/Matcha-TTS/blob/main/matcha/models/components/flow_matching.py` | Read: 51, 55-79 | The traced Euler solver; noise drawn inside the call |
| E25 | `https://github.com/microsoft/webnn-developer-preview/blob/main/demos/z-image-turbo/index.js` | Read: 120-124, 1052 | The scheduler step as its own 4 KB ONNX graph |
| E26 | `https://github.com/microsoft/webnn-developer-preview/blob/main/demos/sd-turbo/index.js` | Read: 384, 418 | A sampler written inline in a demo |
| E27 | `https://github.com/microsoft/onnxruntime/blob/main/js/web/docs/webgpu-operators.md` | Read: 65, and the whole table searched | WebGPU operators: `If` listed, `Loop` and `Scan` not |
| E28 | `https://github.com/Stability-AI/stable-audio-tools` | Read: `README.md:97`; `stable_audio_tools/inference/sampling.py:367`, `:409`, `:528`; repository code search, 0 hits each for `onnx`, `torchscript`, `tensorrt` | No export tooling; `unwrap_model.py`; samplers as Python functions |
| E29 | `https://huggingface.co/stabilityai/stable-audio-3-optimized` | Read via the Hugging Face API: top-level directories, last modified 2026-10-30 | Official ONNX beside TFLite, TensorRT and MLX |
| E30 | `https://github.com/Stability-AI/stable-audio-3/blob/main/optimized/README.md` | Read: 8-10, 32 | The official runtimes; "Web UI" is a Gradio app |
| E31 | `https://github.com/Stability-AI/stable-audio-3/blob/main/optimized/tensorRT/build/README.md` | Read: 9; code search for `torch.onnx` in the repository, 0 hits | ONNX as the input to a TensorRT build |
| E32 | `https://github.com/Stability-AI/stable-audio-3/pull/122` | Read via the GitHub API: title, state, author | ONNX Runtime (DirectML) backend, an open outside pull request |
| E33 | `https://github.com/microsoft/onnxruntime/tree/main/onnxruntime/python/tools/transformers/models/stable_diffusion` | Read: the listing has `diffusion_schedulers.py`. Its contents: Reported | ONNX Runtime's SD tools keep schedulers in Python |
| E34 | `https://github.com/supertone-inc/supertonic/blob/main/README.md` | Reported | That Supertonic is a flow-matching model |
| E36 | `https://github.com/huggingface/diffusers/blob/main/src/diffusers/pipelines/pipeline_loading_utils.py` | Reported | `trust_remote_code` as the escape from the pipeline registry |
| E37 | `https://github.com/adefossez/sdx23`; `https://www.music-ir.org/mirex/wiki/2025:Audio_Chord_Estimation` | Reported; the report read mirrors and archive copies | Competitions taking code behind an entry point, or a container |
| E39 | `https://huggingface.co/lsb/stable-audio-3-small-music-onnx`; `https://huggingface.co/moonbox-dev/stable-audio-3-small-music-ONNX` | Reported | Third-party ONNX ports of Stable Audio 3, one for the browser |
| E41 | `https://github.com/lacerbi/web-txt2img`; `https://github.com/mlc-ai/web-stable-diffusion`; `https://github.com/zeon-net/ACE-Step-1.5-WebGPU` | Reported | Other browser diffusion code, sampler inline or model-specific |
