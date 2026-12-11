"""The trusted prediction: the bundle under onnxruntime (contract Part I section 4), on the same audio, noise and values
the host was fed. Writes <run>/<sample>/trusted.npz, the last graph's outputs. Skips a sample that has one.

    uv run --with 'onnxruntime-gpu[cuda,cudnn]' --with numpy python trusted.py --bundle <dir> --run <dir>
A device "any" graph runs on CUDA when this onnxruntime has it, else on a small CPU pool; a "cpu" graph on CPU.
"""

import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime


# float32 as the graph says: no TF32 (10-bit mantissas in convolutions and matmuls on this GPU's generation), and
# cuDNN's default convolution algorithm instead of the one a timing search picks, which changes from run to run
CUDA_OPTIONS = {"use_tf32": "0", "cudnn_conv_algo_search": "DEFAULT"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--provider", choices=("cuda", "cpu"), default="cuda")
    args = parser.parse_args()
    manifest = json.loads((args.bundle / "manifest.json").read_text())
    if hasattr(onnxruntime, "preload_dlls"):
        onnxruntime.preload_dlls()
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = args.threads
    options.log_severity_level = 3
    cuda = args.provider == "cuda" and "CUDAExecutionProvider" in onnxruntime.get_available_providers()
    sessions = [
        onnxruntime.InferenceSession(
            args.bundle / graph["file"], sess_options=options,
            providers=[("CUDAExecutionProvider", CUDA_OPTIONS), "CPUExecutionProvider"] if cuda and graph["device"] == "any" else ["CPUExecutionProvider"],
        )
        for graph in manifest["graphs"]
    ]
    rows = {row["name"]: row for row in manifest["inputs"]}
    for fed in sorted(args.run.glob("*/fed.json")):
        folder = fed.parent
        if (folder / "trusted.npz").exists():
            continue
        given = json.loads(fed.read_text())
        env = {}
        for graph_input in sessions[0].get_inputs():
            row = rows[graph_input.name]
            dtype = np.int64 if graph_input.type == "tensor(int64)" else np.float32
            if row["kind"] == "audio":
                # the channels the host was given; the worker's own fit (contract section 2) is repeated here
                channels = np.frombuffer((folder / given["audio"][row["name"]]).read_bytes(), dtype="<f4").reshape(given["channels"], -1)
                count, length = graph_input.shape[1], graph_input.shape[2]
                if channels.shape[0] != count:
                    channels = np.repeat(channels, count, axis=0) if channels.shape[0] == 1 else channels.mean(axis=0, keepdims=True)
                fitted = np.zeros((count, length), np.float32)
                fitted[:, : min(length, channels.shape[1])] = channels[:, :length]
                env[row["name"]] = fitted[None]
            elif row["kind"] == "noise":
                env[row["name"]] = np.asarray(given["noise"][row["name"]], dtype=np.float32).reshape(graph_input.shape)
            else:
                env[row["name"]] = np.array([given["values"][row["name"]]], dtype=dtype).reshape(graph_input.shape)
        for session in sessions:
            feeds = {graph_input.name: env[graph_input.name] for graph_input in session.get_inputs()}
            env = dict(zip([output.name for output in session.get_outputs()], session.run(None, feeds), strict=True))
        np.savez(folder / "trusted.npz", **env)
        (folder / "trusted.json").write_text(json.dumps({"onnxruntime": onnxruntime.__version__, "providers": sessions[0].get_providers()}) + "\n")
        print(f"{folder.name}: trusted on {sessions[0].get_providers()[0]}", flush=True)


if __name__ == "__main__":
    main()
