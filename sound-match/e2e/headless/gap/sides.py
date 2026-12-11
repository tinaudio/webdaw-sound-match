"""The Python sides of the gap measurement, on the feeds the worker recorded (fed.json, fed-*.f32).

    python sides.py ort   --bundle <dir> --run <dir of sample folders> [--provider cpu|cuda] [--solve <probe solve.onnx>]
    python sides.py torch --carve <checkout> --run <dir>      (the carve's interpreter; Solve on the CPU)
ort writes <sample>/ort-<provider>.npz: every output of the solve graph (the probe's too) and the event columns.
torch writes <sample>/torch-cpu.npz: the state and, with --trace, the state after every step.
The event columns of the torch side come from events.onnx on the CPU, as everywhere.
"""

import argparse
import json
import sys
from pathlib import Path

import numpy as np

CUDA_OPTIONS = {"use_tf32": "0", "cudnn_conv_algo_search": "DEFAULT"}  # trusted.py's


def feeds(folder, inputs, rows):
    """The graph's feeds from what the host was given: trusted.py's arithmetic."""
    given = json.loads((folder / "fed.json").read_text())
    env = {}
    for name, kind, shape in inputs:
        row = rows[name]
        if row["kind"] == "audio":
            channels = np.frombuffer((folder / given["audio"][name]).read_bytes(), dtype="<f4").reshape(given["channels"], -1)
            count, length = shape[1], shape[2]
            if channels.shape[0] != count:
                channels = np.repeat(channels, count, axis=0) if channels.shape[0] == 1 else channels.mean(axis=0, keepdims=True)
            fitted = np.zeros((count, length), np.float32)
            fitted[:, : min(length, channels.shape[1])] = channels[:, :length]
            env[name] = fitted[None]
        elif row["kind"] == "noise":
            env[name] = np.asarray(given["noise"][name], dtype=np.float32).reshape(shape)
        else:
            env[name] = np.array([given["values"][name]], dtype=np.int64 if kind == "int64" else np.float32).reshape(shape)
    return env


def folders(run, only):
    return [fed.parent for fed in sorted(run.glob("*/fed.json")) if not only or fed.parent.name in only]


def ort(args):
    import onnxruntime

    manifest = json.loads((args.bundle / "manifest.json").read_text())
    rows = {row["name"]: row for row in manifest["inputs"]}
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = args.threads
    options.log_severity_level = 3
    if args.provider == "cuda":
        onnxruntime.preload_dlls()
    providers = [("CUDAExecutionProvider", CUDA_OPTIONS), "CPUExecutionProvider"] if args.provider == "cuda" else ["CPUExecutionProvider"]
    solve = onnxruntime.InferenceSession(args.solve or args.bundle / manifest["graphs"][0]["file"], sess_options=options, providers=providers)
    events = onnxruntime.InferenceSession(args.bundle / manifest["graphs"][1]["file"], sess_options=options, providers=["CPUExecutionProvider"])
    inputs = [(i.name, "int64" if i.type == "tensor(int64)" else "float32", i.shape) for i in solve.get_inputs()]
    for folder in folders(args.run, args.only):
        out = folder / f"ort-{args.provider}{args.tag}.npz"
        if out.exists():
            continue
        solved = dict(zip([o.name for o in solve.get_outputs()], solve.run(None, feeds(folder, inputs, rows)), strict=True))
        columns = dict(zip([o.name for o in events.get_outputs()], events.run(None, {"state": solved["state"]}), strict=True))
        np.savez(out, **solved, **columns)
        print(f"{folder.parent.name}/{folder.name}: ort {solve.get_providers()[0]}", flush=True)


def torch_side(args):
    import onnxruntime
    import torch

    sys.path.insert(0, str(args.carve / "src"))
    from synth_setter.export import Solve
    from synth_setter.model import VSTFlowMatchingModule

    torch.set_grad_enabled(False)
    torch.set_num_threads(args.threads)
    demo = args.carve / "local/demo"
    with np.load(demo / "stats.npz") as stats:
        mean, std = stats["mean"], stats["std"]
    model = VSTFlowMatchingModule.load_from_checkpoint(demo / "converted.ckpt", map_location="cpu", weights_only=False).eval()
    module = Solve(model, mean, std, "euler").eval()
    trace = []
    carved = module._integrate

    def stepped(velocity, noise, steps):
        """Solve._integrate's arithmetic as a Python loop, keeping the state after every step."""
        dt = 1.0 / steps.to(torch.float32)
        x, t = noise.clone(), torch.zeros(1, 1)
        for _ in range(int(steps)):
            next_t = t + dt
            x, t = module.step(velocity, x, t, next_t - t), next_t
            trace.append(x)
        return x

    manifest = json.loads((args.bundle / "manifest.json").read_text())
    rows = {row["name"]: row for row in manifest["inputs"]}
    inputs = [(row.name, row.dtype, {"audio": (1, 2, 176400), "noise": (1, module.width), "value": (1,)}[row.kind]) for row in module.inputs]
    events = onnxruntime.InferenceSession(args.bundle / manifest["graphs"][1]["file"], providers=["CPUExecutionProvider"])
    for folder in folders(args.run, args.only):
        out = folder / "torch-cpu.npz"
        if out.exists():
            continue
        env = feeds(folder, inputs, rows)
        given = [torch.from_numpy(env[name]) for name, _, _ in inputs]
        module._integrate = carved
        state = module(*given).numpy()
        columns = dict(zip([o.name for o in events.get_outputs()], events.run(None, {"state": state}), strict=True))
        extra = {}
        if args.trace:
            trace.clear()
            module._integrate = stepped
            again = module(*given).numpy()
            # the trajectory is the carve's own loop only if its end is the carve's state
            extra = {"trajectory": np.stack([x.numpy() for x in trace]), "trajectory_end_difference": np.abs(again - state).max()}
        np.savez(out, state=state, **extra, **columns)
        print(f"{folder.parent.name}/{folder.name}: torch {torch.__version__}", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("side", choices=("ort", "torch"))
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--carve", type=Path)
    parser.add_argument("--solve", type=Path)
    parser.add_argument("--provider", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument("--tag", default="")
    parser.add_argument("--trace", action="store_true")
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--only", type=lambda text: text.split(","))
    args = parser.parse_args()
    (ort if args.side == "ort" else torch_side)(args)


if __name__ == "__main__":
    main()
