"""The mended graph (probe.py --mend) on WebGPU against onnxruntime CPU: are the two named causes the whole gap?

    python mended.py --bundle <dir> --run <dir>/webgpu-<steps>
Reads, per sample, ort-cpu.npz (the published graph, CPU), ort-cpu-mended.npz (mended, CPU) and
probe-webgpu-mended.json (mended, onnxruntime-web WebGPU); the events of the last come from events.onnx on the CPU.
"""

import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime

from table import FLOAT_COLUMNS, difference, probe


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    args = parser.parse_args()
    manifest = json.loads((args.bundle / "manifest.json").read_text())
    events = onnxruntime.InferenceSession(args.bundle / manifest["graphs"][1]["file"], providers=["CPUExecutionProvider"])
    print("| sample | sketch tokens, WebGPU mended against CPU mended | events, WebGPU mended against CPU mended | events, WebGPU mended against CPU published | events, CPU mended against CPU published |\n| --- | --- | --- | --- | --- |")
    for folder in sorted(path.parent for path in args.run.glob("*/probe-webgpu-mended.json")):
        published, mended, web = np.load(folder / "ort-cpu.npz"), np.load(folder / "ort-cpu-mended.npz"), probe(folder / "probe-webgpu-mended.json")
        columns = dict(zip([output.name for output in events.get_outputs()], events.run(None, {"state": web["state"].astype(np.float32)}), strict=True))
        print(f"| {folder.name} | {np.abs(web['pre:add_26'] - mended['pre:add_26']).max():.1e} | {difference(columns, mended, FLOAT_COLUMNS):.1e} | "
              f"{difference(columns, published, FLOAT_COLUMNS):.1e} | {difference(mended, published, FLOAT_COLUMNS):.1e} |")


if __name__ == "__main__":
    main()
