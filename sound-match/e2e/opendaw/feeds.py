"""A bundle's graphs on the CPU, on the feeds a browser run was posted: the event columns both made, compared.

feeds.py <bundle directory> <dump.json> [tolerance]

dump.json is written by choice.mjs --parity: the feeds by input name as the studio posted them to its worker (audio as
channels at the input's rate, noise, one value per value input), the event columns the browser's run returned
(`outputs`) and what its last graph was fed (`lastInputs`). Prints one JSON line: per event column the largest
absolute difference, whether the integer columns are equal, the largest difference over what the last graph was fed,
and `pass`. Exits 1 when a column differs by more than the tolerance (default 1e-5) or an integer column differs.
Needs numpy and onnxruntime only.
"""

import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort

TYPES = {"tensor(float)": np.float32, "tensor(int64)": np.int64, "tensor(double)": np.float64}
# no more threads than a busy machine gives: the runtime's threads spin while they wait
THREADS = 4


def audio(channels: list[list[float]], shape: list[int]) -> np.ndarray:
    """host.mjs audioData: one channel is repeated, several are averaged to one, short audio is zero-padded."""
    _, count, length = shape
    source = [np.asarray(channel, dtype=np.float32) for channel in channels] or [np.zeros(0, dtype=np.float32)]
    if len(source) != count:
        if len(source) == 1:
            source = source * count
        elif count == 1:
            frames = min(len(channel) for channel in source)
            mean = np.zeros(frames, dtype=np.float32)
            for channel in source:
                mean += channel[:frames] / np.float32(len(source))
            source = [mean]
        else:
            raise SystemExit(f"audio has {len(source)} channels, the input takes {count}")
    data = np.zeros((1, count, length), dtype=np.float32)
    for index, channel in enumerate(source):
        data[0, index, : min(length, len(channel))] = channel[:length]
    return data


def main(bundle: Path, dump: Path, tolerance: float) -> int:
    manifest = json.loads((bundle / "manifest.json").read_text())
    record = json.loads(dump.read_text())
    kinds = {entry["name"]: entry["kind"] for entry in manifest["inputs"]}
    options = ort.SessionOptions()
    options.intra_op_num_threads = THREADS
    options.inter_op_num_threads = 1
    env: dict[str, np.ndarray] = {}
    last: dict[str, np.ndarray] = {}
    for index, graph in enumerate(manifest["graphs"]):
        session = ort.InferenceSession(str(bundle / graph["file"]), options, providers=["CPUExecutionProvider"])
        if index == 0:
            for node in session.get_inputs():
                given = record["feeds"][node.name]
                env[node.name] = audio(given, node.shape) if kinds[node.name] == "audio" else np.asarray(given, dtype=TYPES[node.type]).reshape(node.shape)
        last = {node.name: env[node.name] for node in session.get_inputs()}
        env = dict(zip([node.name for node in session.get_outputs()], session.run(None, last)))
    columns = {}
    integers = True
    for name, values in record["outputs"].items():
        mine = np.asarray(env[name]).reshape(-1)
        theirs = np.asarray(values, dtype=np.float64)
        if mine.shape != theirs.shape:
            columns[name] = float("inf")
        else:
            columns[name] = float(np.max(np.abs(mine.astype(np.float64) - theirs))) if mine.size else 0.0
        if np.issubdtype(mine.dtype, np.integer) and (mine.shape != theirs.shape or not np.array_equal(mine, theirs.astype(np.int64))):
            integers = False
    fed = {name: float(np.max(np.abs(np.asarray(last[name], dtype=np.float64).reshape(-1) - np.asarray(values, dtype=np.float64))))
           for name, values in record.get("lastInputs", {}).items() if name in last and np.asarray(last[name]).size == len(values)}
    worst = max(columns.values(), default=0.0)
    result = {"columns": columns, "worst": worst, "integersEqual": integers, "lastGraphFed": fed, "tolerance": tolerance,
              "pass": worst <= tolerance and integers, "onnxruntime": ort.__version__}
    print(json.dumps(result))
    return 0 if result["pass"] else 1


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]), Path(sys.argv[2]), float(sys.argv[3]) if len(sys.argv) > 3 else 1e-5))
