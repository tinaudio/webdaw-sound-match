"""The optional third leg of the settings check: the full repository's own prediction, where its sketch path has the setting.

Run with the full repository's interpreter (it imports that repository's synth_setter); run.sh does when FULL names
the checkout:
    <full>/.venv/bin/python full.py --checkpoint <original.ckpt> --stats <stats.npz> --out <dir> [--shard k/n]

For each row the audio tensors the worker built go through the full repository's features (make_spectrogram with the
training statistics; extract_profile_controls) and its sample_batch with the studio's noise. Writes
<out>/tensors/<row>/full.json: the model-space row, or why the row is not supported.

Supported: both sounds on, or the content switch off (content guidance 0, the same velocity); the keep switches (as
enabled_sketch_groups); both guidance values; the step count. Not supported by sample_batch: the sketch switch off
and the drawn note. Rows at the dialog's default step count are left out: this leg is about the code path, not the
count. The full repository integrates with RK4 only and the bundle is Euler, so python.py --full compares the row
with the carve's torch path under RK4 on the same tensors, never with the bundle.
"""

import argparse
import json
from pathlib import Path

import numpy as np
import torch
from synth_setter.cli.sketch_render import _load_model, _prepare_inputs, load_render_config

THREADS = 4


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--stats", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--shard", default="0/1")
    args = parser.parse_args()
    torch.set_num_threads(THREADS)
    shard, count = (int(part) for part in args.shard.split("/"))
    render = load_render_config()
    device = torch.device("cpu")
    model = _load_model(args.checkpoint, render, device)
    folders, tensors = args.out / "rows", args.out / "tensors"
    settings = sorted((entry for path in folders.glob("browser-*.json") for entry in json.loads(path.read_text())["rows"]), key=lambda entry: entry["row"])
    for position, entry in enumerate(settings):
        if position % count != shard or not entry["completed"] or "@" in entry["row"]:
            continue
        raw = tensors / entry["row"]
        given = json.loads((raw / "fed.json").read_text())
        values, dims = given["values"], given["dims"]
        unsupported = "the drawn note" if values["draw_note"] else "the sketch switch off" if not values["use_sketch"] else None
        if unsupported is not None:
            (raw / "full.json").write_text(json.dumps({"supported": False, "why": f"sample_batch has no input for {unsupported}"}) + "\n")
            print(f"not supported {entry['row']}: {unsupported}", flush=True)
            continue
        audio = {name: np.fromfile(raw / f"{name}.f32", dtype="<f4").reshape(dims[name])[0] for name in ("content", "sketch")}
        batch = _prepare_inputs(sketch_audio=audio["sketch"], content_audio=audio["content"], stats_path=args.stats, model=model, render=render, device=device)
        noise = torch.from_numpy(np.fromfile(raw / "noise.f32", dtype="<f4").reshape(dims["noise"]))
        groups = [name for name in model.sketch_tokens.layout.group_names if values[f"keep_{name}"]]
        state = model.sample_batch(batch, noise=noise, content_cfg_strength=float(values["content_cfg"]) if values["use_content"] else 0.0,
                                   sketch_cfg_strength=float(values["sketch_cfg"]), sample_steps=int(values["steps"]), enabled_sketch_groups=groups)
        (raw / "full.json").write_text(json.dumps({"supported": True, "solver": "rk4", "groups": groups, "state": state[0].tolist()}) + "\n")
        print(f"sampled {entry['row']}", flush=True)


if __name__ == "__main__":
    main()
