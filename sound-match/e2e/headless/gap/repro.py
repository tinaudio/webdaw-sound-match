"""The minimal reproduction: LayerNormalization on a row that is constant or nearly so, and Softmax on a row of NaN.

    python repro.py make  --out <dir>     writes <dir>/repro.onnx and <dir>/<case>/fed.json (probe.mjs's feed format)
    python repro.py table --out <dir>     after probe.mjs on webgpu and wasm: onnxruntime (CPU) beside both, as markdown
The graph, opset 18, one input x of shape [1, 1, 219], the shape and attributes of solve.onnx's node layer_norm_16
(axis -2, epsilon 1e-5), scale 1 and bias 0:
    normalized = LayerNormalization(x)       softmax = Softmax(normalized)
    root = Sqrt(x)                           softmax_of_root = Softmax(root)        (x < 0: a row of NaN on every runtime)
    magnitude = Sqrt(Pow(x, 2) + Pow(x, 2))  as solve.onnx takes a spectrum's magnitude from its two parts (sqrt)
Cases: `constant` every element -31.884825, the floor the pitch front end's log spectrum is clamped to (a silent
frame); `quiet` that floor plus 0.0045 * standard normal (default_rng(0)), the spread of noise-burst's frame 237;
`loud` -13 + 2.2 * standard normal, a frame with sound in it; `tiny` 10 ** (-22 + 4 i / 218), the size of a spectrum
in a decayed tail: its squares are below float32's smallest normal number (1.18e-38) for x under 1.1e-19.
"""

import argparse
import base64
import json
from pathlib import Path

import numpy as np

WIDTH, FLOOR = 219, -31.884825


def cases():
    draw = np.random.default_rng(0).standard_normal((2, WIDTH))
    return {
        "constant": np.full(WIDTH, FLOOR, np.float32),
        "quiet": (FLOOR + 0.0045 * draw[0]).astype(np.float32),
        "loud": (-13 + 2.2 * draw[1]).astype(np.float32),
        "tiny": (10.0 ** (-22 + 4 * np.arange(WIDTH) / (WIDTH - 1))).astype(np.float32),
    }


def make(out):
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    nodes = [
        helper.make_node("LayerNormalization", ["x", "scale", "bias"], ["normalized"], axis=-2, epsilon=1e-5),
        helper.make_node("Softmax", ["normalized"], ["softmax"], axis=-1),
        helper.make_node("Sqrt", ["x"], ["root"]),
        helper.make_node("Softmax", ["root"], ["softmax_of_root"], axis=-1),
        helper.make_node("Pow", ["x", "two"], ["real"]),
        helper.make_node("Pow", ["x", "two"], ["imaginary"]),
        helper.make_node("Add", ["real", "imaginary"], ["power"]),
        helper.make_node("Sqrt", ["power"], ["magnitude"]),
    ]
    shape = [1, 1, WIDTH]
    graph = helper.make_graph(
        nodes, "repro", [helper.make_tensor_value_info("x", TensorProto.FLOAT, shape)],
        [helper.make_tensor_value_info(name, TensorProto.FLOAT, shape) for name in ("normalized", "softmax", "root", "softmax_of_root", "magnitude")],
        [numpy_helper.from_array(np.ones((1, WIDTH), np.float32), "scale"), numpy_helper.from_array(np.zeros((1, WIDTH), np.float32), "bias"),
         numpy_helper.from_array(np.array(2, np.float32), "two")],
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=9)
    onnx.checker.check_model(model)
    out.mkdir(parents=True, exist_ok=True)
    onnx.save(model, out / "repro.onnx")
    for name, row in cases().items():
        (out / name).mkdir(exist_ok=True)
        (out / name / "fed.json").write_text(json.dumps({"audio": {}, "values": {}, "noise": {"x": [float(v) for v in row]}}) + "\n")
    print(f"{out}/repro.onnx and {len(cases())} cases")


def described(row):
    row = np.asarray(row, np.float64).ravel()
    nans = int(np.isnan(row).sum())
    if nans == row.size:
        return "all NaN"
    if (row == 0).all():
        return "all 0"
    return f"{'%d NaN, ' % nans if nans else ''}{np.nanmin(row):.4g} to {np.nanmax(row):.4g}, sum {np.nansum(row):.4g}"


def table(out):
    import onnxruntime

    session = onnxruntime.InferenceSession(out / "repro.onnx", providers=["CPUExecutionProvider"])
    names = [output.name for output in session.get_outputs()]
    print("| case | output | onnxruntime CPU | onnxruntime-web WASM | onnxruntime-web WebGPU |\n| --- | --- | --- | --- | --- |")
    for case, row in cases().items():
        sides = [dict(zip(names, session.run(None, {"x": row.reshape(1, 1, WIDTH)}), strict=True))]
        for backend in ("wasm", "webgpu"):
            path = out / case / f"probe-{backend}.json"
            sides.append({name: np.frombuffer(base64.b64decode(entry["data"]), "<f4") for name, entry in json.loads(path.read_text()).items()} if path.exists() else None)
        for name in names:
            if name == "magnitude":
                # against the exact value, sqrt(2) |x| in float64
                exact = np.sqrt(2) * np.abs(row.astype(np.float64))
                cells = ["not run" if side is None else f"{int((np.asarray(side[name]).ravel() == 0).sum())} of {WIDTH} zero, largest relative error {np.nanmax(np.abs(np.asarray(side[name], np.float64).ravel() - exact) / exact):.2g}" for side in sides]
                print(f"| {case} | {name} | " + " | ".join(cells) + " |")
                continue
            print(f"| {case} | {name} | " + " | ".join("not run" if side is None else described(side[name]) for side in sides) + " |")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("make", "table"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    (make if args.action == "make" else table)(args.out)
