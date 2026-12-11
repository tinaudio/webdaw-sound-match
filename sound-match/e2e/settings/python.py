"""The Python stage of the settings check: the browser's own feeds through the bundle and through the carve, on the CPU.

For every row dialog.mjs wrote, the exact tensors the worker fed the first graph are run
  onnx   through the bundle's graphs in onnxruntime,
  torch  through the carve's Solve module and the parameter spec's event module,
and the event columns of each are compared with the studio's record. onnxruntime's events are rendered by the carve's
WclapRenderer as python.wav. Each audio tensor is also compared with this script's own decode of the chosen file.
The bounds are settings.json's, committed before the run.

Run with the carve's interpreter (carve.sh prepares the checkout):
    <carve>/.venv/bin/python python.py --carve <carve> --bundle <bundle dir> --out <dir> [--follow n]
    <carve>/.venv/bin/python python.py --carve <carve> --out <dir> --full [--shard k/n]
    <carve>/.venv/bin/python python.py --out <dir> --index [--zip <file>]
--full reads what full.py wrote and compares each supported row with the carve's torch path under RK4.
Each process takes rows nobody has claimed and writes its results into the row's metrics.json; --follow n runs
beside the studio stage, taking each row as it is finished, until its n shards have written their lists; --index reads them all, writes
index.md and index.json, zips the folders, and exits 1 on a mismatch, a silent row or a row that did not run.
"""

import argparse
import json
import shutil
import subprocess
import sys
import time
import wave
from pathlib import Path

import numpy as np

DECLARATION = json.loads((Path(__file__).parent / "settings.json").read_text())
COLUMN_TOLERANCE = DECLARATION["bounds"]["columnTolerance"]
SILENT_PEAK = DECLARATION["bounds"]["silentPeak"]
NEAR_SILENT_RMS = DECLARATION["bounds"]["nearSilentRms"]
THREADS = 4
SAMPLE_RATE = 44_100
FLOAT_COLUMNS = ("param_time", "param_value", "note_time", "note_velocity")
INT_COLUMNS = ("param_id", "note_type", "note_key", "note_channel", "note_port_index", "note_id")


def level(audio: np.ndarray) -> dict:
    return {"peak": float(np.abs(audio).max()), "rms": float(np.sqrt(np.mean(np.square(audio, dtype=np.float64))))}


def write_wav(path: Path, audio: np.ndarray) -> None:
    pcm = np.round(np.clip(audio, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as out:
        out.setnchannels(audio.shape[0])
        out.setsampwidth(2)
        out.setframerate(SAMPLE_RATE)
        out.writeframes(pcm.T.tobytes())


def compare(browser: dict, python: dict) -> dict:
    """Largest difference per float column, equality of the integer columns, against COLUMN_TOLERANCE."""
    worst = {name: float(np.max(np.abs(np.asarray(browser[name], dtype=np.float64) - python[name]))) for name in FLOAT_COLUMNS}
    integers = all(np.array_equal(np.asarray(browser[name], dtype=np.int64), python[name]) for name in INT_COLUMNS)
    most = max(worst, key=worst.get)
    return {"largest": worst[most], "column": most, "integersEqual": integers,
            "within": bool(worst[most] <= COLUMN_TOLERANCE and integers), "tolerance": COLUMN_TOLERANCE,
            "noteTime": [float(value) for value in python["note_time"]], "noteKey": int(python["note_key"][0])}


def own_decode(path: Path, shape: tuple[int, ...]) -> np.ndarray:
    """The file as this script reads it: soundfile, torchaudio's resampler, cut or zero-filled, mono repeated."""
    import soundfile
    import torch
    import torchaudio

    data, rate = soundfile.read(str(path), dtype="float32", always_2d=True)
    audio = torch.from_numpy(data.T.copy())
    if rate != SAMPLE_RATE:
        audio = torchaudio.functional.resample(audio, rate, SAMPLE_RATE)
    channels, frames = shape[1], shape[2]
    if audio.shape[0] != channels:
        audio = audio.expand(channels, -1) if audio.shape[0] == 1 else audio.mean(0, keepdim=True).expand(channels, -1)
    fitted = torch.zeros(channels, frames)
    fitted[:, : min(frames, audio.shape[1])] = audio[:, :frames]
    return fitted.numpy()[None]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--carve", type=Path)
    parser.add_argument("--bundle", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--zip", type=Path)
    parser.add_argument("--shard", default="0/1")
    parser.add_argument("--index", action="store_true")
    parser.add_argument("--follow", type=int, default=0)
    parser.add_argument("--full", action="store_true")
    parser.add_argument("--no-torch", action="store_true")
    args = parser.parse_args()
    folders, tensors = args.out / "rows", args.out / "tensors"
    shard, count = (int(part) for part in args.shard.split("/"))
    if args.index or args.full:
        shards = [each for each in (json.loads(path.read_text()) for path in sorted(folders.glob("browser-*.json"))) if "title" in each]
        browser_index = {**shards[0], "rows": sorted((entry for each in shards for entry in each["rows"]), key=lambda entry: entry["row"])}
        if args.index:
            index(args, folders, browser_index)
        else:
            full(args, folders, tensors, browser_index, shard, count)
        return

    import onnxruntime as ort
    import torch

    from synth_setter.params import SURGE_SIMPLE_PARAM_SPEC, EventTensors
    from synth_setter.render import RenderConfig, WclapConfig
    from synth_setter.render_wclap import WclapRenderer

    torch.set_num_threads(THREADS)
    carve_commit = subprocess.run(["git", "-C", str(args.carve), "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    options = ort.SessionOptions()
    options.intra_op_num_threads = THREADS
    options.log_severity_level = 3
    solve = ort.InferenceSession(str(args.bundle / "solve.onnx"), options, providers=["CPUExecutionProvider"])
    events = ort.InferenceSession(str(args.bundle / "events.onnx"), options, providers=["CPUExecutionProvider"])
    kinds = {"tensor(float)": np.float32, "tensor(int64)": np.int64}
    declared = {entry.name: (kinds[entry.type], tuple(entry.shape)) for entry in solve.get_inputs()}

    module = None
    if not args.no_torch:
        from synth_setter.export import Solve
        from synth_setter.model import VSTFlowMatchingModule

        demo = args.carve / "local" / "demo"
        model = VSTFlowMatchingModule.load_from_checkpoint(demo / "original.ckpt", map_location="cpu", weights_only=False).eval()
        with np.load(demo / "stats.npz") as stats:
            module = Solve(model, stats["mean"], stats["std"], "euler").eval()
        torch.backends.mha.set_fastpath_enabled(False)

    renderer = WclapRenderer(RenderConfig(
        sample_rate=SAMPLE_RATE, channels=2, velocity=100, signal_duration_seconds=4.0,
        plugin_state_path=str(args.carve / "presets" / "surge-simple.fxp"), synth_version="1.3.master.f7b97c68",
        backend="wclap", wclap=WclapConfig(module_path=str(args.carve / "wclap" / "module.wasm")),
    ))

    def finished() -> list[str]:
        return sorted(path.parent.name for path in tensors.glob("*/done"))

    def claim(name: str) -> bool:
        # one follower a row: making the folder is atomic
        try:
            (tensors / name / "claimed").mkdir()
        except FileExistsError:
            return False
        return True

    def pending() -> list[str]:
        # asked before the rows are listed: a row finished in between is still seen
        over = len(list(folders.glob("browser-*.json"))) >= args.follow
        todo = [name for name in finished() if name not in taken]
        while not todo and not over:
            time.sleep(1)
            over = len(list(folders.glob("browser-*.json"))) >= args.follow
            todo = [name for name in finished() if name not in taken]
        return todo

    taken: set[str] = set()
    while todo := pending():
        for name in todo:
            taken.add(name)
            if not claim(name):
                continue
            folder, raw = folders / name, tensors / name
            metrics = json.loads((folder / "metrics.json").read_text())
            given = json.loads((raw / "fed.json").read_text())
            feeds_json = json.loads((folder / "feeds.json").read_text())
            record = json.loads((raw / "record.json").read_text())
            feeds = {}
            for input_name, (dtype, shape) in declared.items():
                if (raw / f"{input_name}.f32").is_file():
                    feeds[input_name] = np.fromfile(raw / f"{input_name}.f32", dtype="<f4").reshape(shape)
                else:
                    feeds[input_name] = np.asarray([given["values"][input_name]], dtype=dtype).reshape(shape)

            started = time.perf_counter()
            state = solve.run(None, feeds)[0]
            columns = dict(zip((output.name for output in events.get_outputs()), events.run(None, {"state": state}), strict=True))
            onnx_seconds = time.perf_counter() - started
            onnx = compare(record["outputs"], columns)
            onnx["stateLargest"] = float(np.max(np.abs(np.asarray(record["lastInputs"]["state"], dtype=np.float32) - state[0])))
            onnx["seconds"] = onnx_seconds
            # the two raw note columns before the decode clips them to [0, 4] s: (state + 1) / 2 * 4
            window = SURGE_SIMPLE_PARAM_SPEC.event_module._note_columns
            onnx["rawNoteSeconds"] = [float((value + 1) / 2 * 4) for value in state[0, window[0]:window[1]]]

            torch_result = None
            if module is not None:
                started = time.perf_counter()
                with torch.no_grad():
                    torch_state = module(*(torch.from_numpy(feeds[row.name]) for row in module.inputs))
                    torch_events = SURGE_SIMPLE_PARAM_SPEC.event_module(torch_state)
                torch_columns = {field: getattr(torch_events, field).numpy() for field in EventTensors._fields}
                torch_result = compare(record["outputs"], torch_columns)
                torch_result["stateLargest"] = float(np.max(np.abs(np.asarray(record["lastInputs"]["state"], dtype=np.float32) - torch_state[0].numpy())))
                torch_result["againstOnnx"] = float(max(np.max(np.abs(torch_columns[column] - columns[column])) for column in FLOAT_COLUMNS))
                torch_result["seconds"] = time.perf_counter() - started

            audio = renderer.render_event_tensors(EventTensors(**{field: torch.from_numpy(np.asarray(columns[field])) for field in EventTensors._fields}), record["frames"])
            write_wav(folder / "python.wav", audio)
            match = np.fromfile(raw / "match.f32", dtype="<f4").reshape(2, -1)
            python_level = level(audio)
            render = {**python_level, "silent": python_level["peak"] < SILENT_PEAK,
                      "nearSilent": python_level["peak"] >= SILENT_PEAK and python_level["rms"] < NEAR_SILENT_RMS,
                      "againstMatchRmse": float(np.sqrt(np.mean(np.square(audio - match, dtype=np.float64)))),
                      "againstMatchLargest": float(np.abs(audio - match).max())}

            decode = {}
            for input_name, described in feeds_json["audio"].items():
                if described.get("path"):
                    own = own_decode(Path(described["path"]), declared[input_name][1])
                    difference = own - feeds[input_name]
                    decode[input_name] = {"file": described["file"], "largest": float(np.abs(difference).max()),
                                          "rmse": float(np.sqrt(np.mean(np.square(difference, dtype=np.float64)))), "ownRms": level(own)["rms"], "browserRms": level(feeds[input_name])["rms"]}

            metrics["python"] = {"carveCommit": carve_commit, "onnxruntime": ort.__version__, "onnxruntimeCpu": onnx, "carveTorchCpu": torch_result, "render": render, "ownDecodeAgainstBrowserTensor": decode,
                                 "silentAgrees": render["silent"] == metrics["silent"]}
            (folder / "metrics.json").write_text(json.dumps(metrics, indent=1) + "\n")
            failed = [label for label, result in (("onnxruntime", onnx), ("torch", torch_result)) if result is not None and not result["within"]]
            torch_text = "not run" if torch_result is None else f"{torch_result['largest']:.2e}"
            print(f"{'MISMATCH' if failed else 'match   '} {name}: browser vs onnxruntime {onnx['largest']:.2e} ({onnx['column']}), vs torch {torch_text}; "
                  f"browser peak {metrics['peak']:.2e} python peak {render['peak']:.2e}; onnx {onnx_seconds:.1f} s", flush=True)
    renderer.close()


def full(args: argparse.Namespace, folders: Path, tensors: Path, browser_index: dict, shard: int, count: int) -> None:
    """Compare the full repository's row (full.py) with the carve's torch path under RK4 on the same tensors."""
    import torch

    from synth_setter.export import Solve
    from synth_setter.model import VSTFlowMatchingModule
    from synth_setter.params import SURGE_SIMPLE_PARAM_SPEC, EventTensors

    torch.set_num_threads(THREADS)
    torch.backends.mha.set_fastpath_enabled(False)
    demo = args.carve / "local" / "demo"
    model = VSTFlowMatchingModule.load_from_checkpoint(demo / "original.ckpt", map_location="cpu", weights_only=False).eval()
    with np.load(demo / "stats.npz") as stats:
        module = Solve(model, stats["mean"], stats["std"], "rk4").eval()
    todo = [entry["row"] for entry in browser_index["rows"] if (tensors / entry["row"] / "full.json").is_file()]
    for position, name in enumerate(todo):
        if position % count != shard:
            continue
        raw = tensors / name
        theirs = json.loads((raw / "full.json").read_text())
        metrics = json.loads((folders / name / "metrics.json").read_text())
        if not theirs["supported"]:
            metrics["fullRepository"] = theirs
        else:
            given = json.loads((raw / "fed.json").read_text())
            feeds = []
            for row in module.inputs:
                dims = given["dims"][row.name]
                feeds.append(torch.from_numpy(np.fromfile(raw / f"{row.name}.f32", dtype="<f4").reshape(dims)) if (raw / f"{row.name}.f32").is_file()
                             else torch.tensor([given["values"][row.name]], dtype=torch.int64 if row.dtype == "int64" else torch.float32).reshape(dims))
            with torch.no_grad():
                ours = module(*feeds)
                columns = [{field: getattr(events, field).numpy() for field in EventTensors._fields}
                           for events in (SURGE_SIMPLE_PARAM_SPEC.event_module(ours), SURGE_SIMPLE_PARAM_SPEC.event_module(torch.tensor([theirs["state"]], dtype=torch.float32)))]
            worst = {column: float(np.max(np.abs(columns[0][column] - columns[1][column]))) for column in FLOAT_COLUMNS}
            most = max(worst, key=worst.get)
            integers = all(np.array_equal(columns[0][column], columns[1][column]) for column in INT_COLUMNS)
            metrics["fullRepository"] = {"supported": True, "solver": "rk4", "comparedWith": "the carve's torch Solve under RK4, the same tensors", "largest": worst[most], "column": most,
                                         "integersEqual": integers, "within": bool(worst[most] <= COLUMN_TOLERANCE and integers), "tolerance": COLUMN_TOLERANCE,
                                         "stateLargest": float(np.max(np.abs(ours[0].numpy() - np.asarray(theirs["state"], dtype=np.float32)))),
                                         "noteTime": [float(value) for value in columns[1]["note_time"]], "noteKey": int(columns[1]["note_key"][0])}
            print(f"{'match   ' if metrics['fullRepository']['within'] else 'MISMATCH'} {name}: full repository vs carve torch (RK4) {worst[most]:.2e} ({most})", flush=True)
        (folders / name / "metrics.json").write_text(json.dumps(metrics, indent=1) + "\n")


def index(args: argparse.Namespace, folders: Path, browser_index: dict) -> None:
    """Write index.md and index.json from every setting's metrics.json, zip the folders, exit 1 on a mismatch."""
    rows, mismatched, missing, silent, full_mismatched = [], [], [], [], []
    for entry in browser_index["rows"]:
        name = entry["row"]
        metrics = json.loads((folders / name / "metrics.json").read_text())
        if not entry["completed"]:
            rows.append({"row": name, "origin": entry["origin"], "completed": False, "notice": entry["notice"]})
            mismatched.append(name)
            continue
        python = metrics.get("python")
        if python is None:
            missing.append(name)
            continue
        onnx, torch_result = python["onnxruntimeCpu"], python["carveTorchCpu"]
        rows.append({"row": name, "origin": entry["origin"], "completed": True, "steps": metrics["steps"], "backend": metrics["backend"], "browser": {key: metrics[key] for key in ("peak", "rms", "silent", "nearSilent")},
                     "note": {key: metrics["note"][key] for key in ("key", "onSeconds", "offSeconds", "lengthFrames")},
                     "rawNoteSeconds": onnx["rawNoteSeconds"], "onnx": onnx, "torch": torch_result, "pythonRender": python["render"],
                     "decode": python["ownDecodeAgainstBrowserTensor"], "full": metrics.get("fullRepository"), "notice": metrics["notice"]})
        if rows[-1]["full"] is not None and rows[-1]["full"]["supported"] and not rows[-1]["full"]["within"]:
            full_mismatched.append(name)
        if not onnx["within"] or (torch_result is not None and not torch_result["within"]) or not python["silentAgrees"]:
            mismatched.append(name)
        if metrics["silent"] or metrics["nearSilent"]:
            silent.append(name)

    def cell(value: float) -> str:
        return f"{value:.2e}"

    ran = next((json.loads((folders / row["row"] / "metrics.json").read_text())["python"] for row in rows if row["completed"]), {})
    lines = [
        "# Sound Match dialog settings: the studio against Python", "",
        f"Bundle {browser_index['source']}, manifest {browser_index['manifestSha256']}; plugin {browser_index['pluginSha256']}; carve {ran.get('carveCommit')}.",
        f"Studio: headless Chromium {browser_index['chromium']}, {rows[0]['backend'] if rows and rows[0]['completed'] else ''}, through the dialog. Python: onnxruntime {ran.get('onnxruntime')} and the carve's torch Solve, CPU, "
        f"{THREADS} threads, fed the tensors the worker built.",
        f"Bounds, from settings.json: event columns within {COLUMN_TOLERANCE}, integer columns equal; silent is peak < {SILENT_PEAK}; near-silent is RMS < {NEAR_SILENT_RMS}.", "",
        "Per folder: source.wav (the first audio input as the model heard it), <input>.wav (a file chosen in another audio row), match.wav (the studio's render), "
        "python.wav (the carve's render of onnxruntime's events), feeds.json, events.json, metrics.json.", "",
        "| Row | Origin | Steps | Silent | Studio peak | Studio RMS | Key | On s | Off s | Raw note s | vs onnxruntime | vs torch | Python peak | Result | Full repository vs carve (RK4) |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for row in rows:
        if not row["completed"]:
            lines.append(f"| {row['row']} | {row['origin']} | | DID NOT COMPLETE | | | | | | | | | | {row['notice'][:120]} |")
            continue
        browser, note, onnx, torch_result = row["browser"], row["note"], row["onnx"], row["torch"]
        silence = "SILENT" if browser["silent"] else "near-silent" if browser["nearSilent"] else "no"
        result = "match" if onnx["within"] and (torch_result is None or torch_result["within"]) else "MISMATCH"
        theirs = "not run" if row["full"] is None else "not supported" if not row["full"]["supported"] else f"{cell(row['full']['largest'])} {'match' if row['full']['within'] else 'MISMATCH'}"
        lines.append(f"| {row['row']} | {row['origin']} | {row['steps']} | {silence} | {cell(browser['peak'])} | {cell(browser['rms'])} | {note['key'][0]} | {note['onSeconds'][0]:.4f} | {note['offSeconds'][0]:.4f} | "
                     f"{row['rawNoteSeconds'][0]:.3f}, {row['rawNoteSeconds'][1]:.3f} | {cell(onnx['largest'])} | {'not run' if torch_result is None else cell(torch_result['largest'])} | {cell(row['pythonRender']['peak'])} | {result} | {theirs} |")
    (folders / "index.md").write_text("\n".join(lines) + "\n")
    (folders / "index.json").write_text(json.dumps({**{key: browser_index[key] for key in ("chromium", "source", "manifestSha256", "pluginSha256")}, "carveCommit": ran.get("carveCommit"),
                                                    "bounds": DECLARATION["bounds"], "rows": rows, "mismatched": mismatched, "silent": silent, "notRunInPython": missing, "fullRepositoryMismatched": full_mismatched}, indent=1) + "\n")
    if args.zip:
        args.zip.unlink(missing_ok=True)
        staging = args.out / "settings-samples"
        shutil.rmtree(staging, ignore_errors=True)
        shutil.copytree(folders, staging)
        subprocess.run(["zip", "-q", "-r", str(args.zip.resolve()), staging.name], cwd=args.out, check=True)
        shutil.rmtree(staging)
        print(f"samples: {args.zip}")
    print(f"index: {folders / 'index.md'}")
    print(f"{len(rows)} rows; {len(mismatched)} mismatched or not completed; {len(silent)} silent or near-silent; {len(missing)} not run in Python")
    for label, names in (("MISMATCH", mismatched), ("SILENT", silent), ("NOT RUN IN PYTHON", missing), ("FULL REPOSITORY MISMATCH", full_mismatched)):
        if names:
            print(f"{label}: {', '.join(names)}")
    if mismatched or silent or missing or full_mismatched:
        sys.exit(1)


if __name__ == "__main__":
    main()
