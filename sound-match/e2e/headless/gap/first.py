"""Where the sketch front end first differs: the probe graph's tensors before the solver, in graph order, WebGPU against CPU.

    python first.py --run <dir>/webgpu-<steps>
Reads, per sample, ort-cpu-sketch.npz and probe-webgpu-sketch.json (probe.py --main, gap.sh stage `first`).
"""

import argparse
from pathlib import Path

import numpy as np

from table import probe


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", type=Path, required=True)
    args = parser.parse_args()
    for folder in sorted(path.parent for path in args.run.glob("*/probe-webgpu-sketch.json")):
        web, cpu = probe(folder / "probe-webgpu-sketch.json"), np.load(folder / "ort-cpu-sketch.npz")
        print(f"\n### {folder.name}\n\n| tensor | shape | largest difference | largest value (CPU) | NaN on WebGPU | NaN on CPU |\n| --- | --- | --- | --- | --- | --- |")
        for name in web:
            if not name.startswith("main:"):
                continue
            a, b = web[name].astype(np.float64), cpu[name].astype(np.float64)
            with np.errstate(invalid="ignore"):
                worst, largest = np.nanmax(np.abs(a - b)), np.nanmax(np.abs(b))
            print(f"| {name[5:]} | {'x'.join(map(str, a.shape)) or 'scalar'} | {worst:.1e} | {largest:.1e} | {int(np.isnan(a).sum())} | {int(np.isnan(b).sum())} |")


if __name__ == "__main__":
    main()
