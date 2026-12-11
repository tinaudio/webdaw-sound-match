"""The gap measurement's tables, from what gap.sh's stages left under --run. Asserts nothing; what is missing is 'not run'.

    python table.py --run <dir> [--results <file.md>]     writes <dir>/gap.md and <dir>/gap.json; --results a copy of gap.md
Reference side: (c) onnxruntime on the CPU. Differences are the largest absolute difference.
"""

import argparse
import base64
import json
from pathlib import Path

import numpy as np

FLOAT_COLUMNS = ("param_time", "param_value", "note_time", "note_velocity")
INT_COLUMNS = ("param_id", "note_type", "note_key", "note_channel", "note_port_index", "note_id")
STEPS = (5, 20, 200)
SHOWN = (1, 2, 5, 10, 20, 50, 100, 200)
LIMIT = 1e-5


def probe(path):
    types = {"float32": "<f4", "int64": "<i8"}
    return {name: np.frombuffer(base64.b64decode(entry["data"]), types[entry["type"]]).reshape(entry["dims"]) for name, entry in json.loads(path.read_text()).items()}


def worker(folder):
    """The worker's state (what it fed events.onnx) and its event columns, or None."""
    path = folder / "record.json"
    if not path.exists():
        return None
    record = json.loads(path.read_text())
    return {"state": np.asarray(record["lastInputs"]["state"], np.float32), **{name: np.asarray(record["outputs"][name]) for name in FLOAT_COLUMNS + INT_COLUMNS}}


def difference(a, b, names):
    return max(float(np.abs(np.asarray(a[name], np.float64).ravel() - np.asarray(b[name], np.float64).ravel()).max()) for name in names)


def cell(value):
    return "not run" if value is None else f"{value:.1e}"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--results", type=Path)
    args = parser.parse_args()
    run = args.run
    rows, lines = [], []
    samples = sorted(folder.name for folder in (run / "webgpu-5").iterdir() if (folder / "fed.json").exists())
    for name in samples:
        for steps in STEPS:
            base = run / f"webgpu-{steps}" / name
            row = {"sample": name, "steps": steps}
            reference = np.load(base / "ort-cpu.npz") if (base / "ort-cpu.npz").exists() else None
            sides = {"a": worker(base), "b": worker(run / f"wasm-{steps}" / name),
                     "d": np.load(base / "torch-cpu.npz") if (base / "torch-cpu.npz").exists() else None}
            wasm_fed = run / f"wasm-{steps}" / name / "fed.json"
            row["same feeds a, b"] = None if not wasm_fed.exists() else wasm_fed.read_bytes() == (base / "fed.json").read_bytes() and all(
                (wasm_fed.parent / file).read_bytes() == (base / file).read_bytes() for file in ("fed-content.f32", "fed-sketch.f32"))
            for key, side in sides.items():
                both = side is not None and reference is not None
                row[f"state {key}"] = difference(side, reference, ("state",)) if both else None
                row[f"events {key}"] = difference(side, reference, FLOAT_COLUMNS) if both else None
                row[f"integers {key}"] = all(np.array_equal(np.asarray(side[c], np.int64).ravel(), reference[c].ravel()) for c in INT_COLUMNS) if both else None
            row["events a-b"] = difference(sides["a"], sides["b"], FLOAT_COLUMNS) if sides["a"] and sides["b"] else None
            # the probe graph under onnxruntime-web: its state against the worker's, its tensors against the reference's
            for backend in ("webgpu", "wasm"):
                path = base / f"probe-{backend}.json"
                if not path.exists() or reference is None:
                    continue
                got = probe(path)
                host = sides["a"] if backend == "webgpu" else sides["b"]
                row[f"probe {backend} = worker"] = None if host is None else float(np.abs(got["state"].ravel() - host["state"]).max())
                row[f"content {backend}"] = float(np.abs(got["pre:linear_32"] - reference["pre:linear_32"]).max())
                row[f"sketch {backend}"] = float(np.abs(got["pre:add_26"] - reference["pre:add_26"]).max())
                row[f"trajectory {backend}"] = np.abs(got["trajectory"] - reference["trajectory"]).reshape(steps, -1).max(axis=1).tolist()
            if sides["d"] is not None and "trajectory" in sides["d"] and reference is not None:
                row["trajectory torch"] = np.abs(sides["d"]["trajectory"] - reference["trajectory"]).reshape(steps, -1).max(axis=1).tolist()
            rows.append(row)

    lines += ["# Gap: the worker on WebGPU against the Python prediction", "",
              f"Largest absolute difference against (c) onnxruntime CPU on the same feeds. The `events` limit is {LIMIT:g}; **bold** is over it.", "",
              "## Four ways", "",
              "| sample | steps | state (a) worker WebGPU | state (b) worker WASM | state (d) torch CPU | events (a) | events (b) | events (d) | events (a) against (b) | integer columns equal | a, b fed the same |",
              "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    bold = lambda value: cell(value) if value is None or value <= LIMIT else f"**{cell(value)}**"
    for row in rows:
        integers = [row[f"integers {key}"] for key in "abd" if row[f"integers {key}"] is not None]
        lines.append(f"| {row['sample']} | {row['steps']} | " + " | ".join(cell(row[f"state {key}"]) for key in "abd") + " | "
                     + " | ".join(bold(row[f"events {key}"]) for key in "abd") + f" | {bold(row['events a-b'])} | {'not run' if not integers else 'yes' if all(integers) else 'NO'} | "
                     + f"{'not run' if row['same feeds a, b'] is None else 'yes' if row['same feeds a, b'] else 'NO'} |")
    lines += ["", "## Before the solver: the two tensors its loop reads", "",
              "The probe graph is solve.onnx with more outputs, under the studio's onnxruntime-web. `= worker` is its state against the worker's own.", "",
              "| sample | steps | WebGPU = worker | WebGPU content conditioning | WebGPU sketch tokens | WASM = worker | WASM content conditioning | WASM sketch tokens |",
              "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for row in rows:
        if "sketch webgpu" in row or "sketch wasm" in row:
            lines.append(f"| {row['sample']} | {row['steps']} | " + " | ".join(cell(row.get(f"probe {backend} = worker" if what == "probe" else f"{what} {backend}")) for backend in ("webgpu", "wasm") for what in ("probe", "content", "sketch")) + " |")
    lines += ["", "## Along the solver: the state after step k against (c)'s", "",
              "| sample | steps | side | " + " | ".join(f"k={k}" for k in SHOWN) + " |", "| --- | --- | --- |" + " --- |" * len(SHOWN)]
    for row in rows:
        for side in ("webgpu", "wasm", "torch"):
            trajectory = row.get(f"trajectory {side}")
            if trajectory:
                lines.append(f"| {row['sample']} | {row['steps']} | {side} | " + " | ".join(f"{trajectory[k - 1]:.1e}" if k <= len(trajectory) else "" for k in SHOWN) + " |")
    audio = run / "audio.json"
    if audio.exists():
        measured = json.loads(audio.read_text())
        lines += ["", "## In rendered audio", "", measured["what"], "",
                  "| sample | steps | side | events against (c) | largest sample difference | third-octave profile, dB | level, RMS ratio - 1 |", "| --- | --- | --- | --- | --- | --- | --- |"]
        for entry in measured["rows"]:
            lines.append(f"| {entry['sample']} | {entry['steps']} | {entry['side']} | {entry['events']:.1e} | {entry['samples']:.2e} | {entry['profile']:.3f} | {entry['level']:.2e} |")
    else:
        lines += ["", "## In rendered audio", "", "not run"]
    for title, file in (("Where the sketch front end first differs (5 steps, WebGPU against CPU)", "first.md"), ("Minimal reproduction", "repro.md"), ("The reproduction under other onnxruntime-web versions (WASM not run)", "versions.md"),
                        ("The two causes mended (5 steps)", "mended.md")):
        lines += ["", f"## {title}", "", (run / file).read_text().strip() if (run / file).exists() else "not run"]
    (run / "gap.md").write_text("\n".join(lines) + "\n")
    if args.results:
        args.results.write_text("\n".join(lines) + "\n")
    (run / "gap.json").write_text(json.dumps(rows, indent=1) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
