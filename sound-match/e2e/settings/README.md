# Settings

The Sound Match dialog's settings as one check: each row is set in the dialog of the built studio as a user sets it,
matched on WebGPU by the studio's own worker, and the prediction is compared with Python on the same feeds.

```
row -> the dialog in headless Chromium -> the studio's worker (onnxruntime-web, WebGPU) -> events -> the plugin -> match.wav
       the tensors the worker built    -> onnxruntime, CPU -> events -> the carve's WclapRenderer -> python.wav
                                       -> the carve's torch Solve, CPU -> events
```

## Run

Local only: it needs a GPU, the plugin bundle (not published) and the export code's checkout (`carve.sh`). CI runs `matrix.test.mjs`.

```bash
npm ci && (cd sound-match && npm ci) && sound-match/bundle.sh && sound-match/plugin.sh <archive>
npx turbo build --filter=@opendaw/app-studio
sound-match/e2e/settings/run.sh
```

`run.sh` prepares the carve at the commit `sound-match/carve.pin` names (`carve.sh`), takes the bundle
`sound-match/bundle/bundle.pin` names (`bundle/fetch.mjs`), serves the build on 127.0.0.1, checks that the served page is
the build's, runs the studio stage in shards with the Python stage following it row by row, and stops its server.
Exit code 0 only if every row completed, matched and is not silent.

- `ONLY=<row,row>` runs those rows alone.
- `PYTHON=0` runs the studio stage alone: no carve, no comparison.
- `FULL=<checkout>` adds a third leg: the full repository's own prediction for the rows its sketch path supports
  (`full.py`), compared with the carve's torch path under RK4. That repository is not pinned here.

A studio shard pays about three minutes before its first row (the plugin, then the model); a row after that takes
about seven seconds at the low step count.

## Rows

`settings.json` declares the bounds, the sounds, the step counts and the hand-picked combinations; it is committed
before a run. `matrix.mjs` makes the rows:

- derived from the bundle's manifest and the synth's controls (`synths.json`): every switch flipped, every ranged
  value at each end, every audio input given the second sound. A bundle with another input gets rows without an edit;
- the combinations of `settings.json`, named as hand-picked;
- every row at the low step count, and the rows `steps.atDefault` names again with the Steps row untouched.

`node sound-match/e2e/settings/matrix.mjs <manifest.json> <synths.json>` prints them.

## Verdict

- A row matches when every event column of the studio's record is within `bounds.columnTolerance` of onnxruntime's
  and of the carve's torch path, integer columns equal.
- A row is silent when the peak of the studio's render is under `bounds.silentPeak`, near-silent when its RMS is
  under `bounds.nearSilentRms`. Both fail the run and are listed by name.
- A row that is silent, or whose every note ends on the frame it starts, must not be announced as a success: the
  studio's notice must say so and give the note's on and off times. Every other row must say `Created ...`.
- Each value row must reach the worker with the value the dialog shows, each audio row must show the file chosen.

The audio of the two renders is not compared sample by sample: `metrics.json` records the difference, no bound is
set on it.

## Guidance

`guidance.sh` is a measurement, not a verdict: the rows of `settings.json` `guidance` (one guidance value raised, one
sound, the dialog's default steps, the render's clock pinned) through the same dialog, and a table of the note's
times, the clip's level and the studio's notice at each value. `TABLE=<file.md>` names the table. `SOUNDS=first`
takes one sound (at the default steps two sounds take over ten minutes), `STEPS=<n>` another step count; runs add up
in `<out>/steps-<count>/` and the table is written from all of them.

## Outputs

`out/rows/<row>/`: `source.wav`, `<input>.wav` for a file chosen in another audio row, `match.wav`, `python.wav`,
`feeds.json`, `events.json`, `metrics.json`. `out/rows/index.md` and `index.json` list every row. `ZIP` names the zip.

## Files

| File | What it is |
| --- | --- |
| `settings.json` | The declaration |
| `matrix.mjs`, `matrix.test.mjs` | The rows, and their unit test |
| `dialog.mjs` | The studio stage |
| `python.py` | The Python stage and the index |
| `full.py` | The optional full-repository leg |
| `carve.sh` | The pinned carve, ready for `python.py` |
| `run.sh` | The one command |
| `guidance.sh`, `guidance.mjs` | The guidance sweep and its table |
