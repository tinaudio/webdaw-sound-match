"""What the difference between two predictions is in rendered audio: every side's events through the trusted renderer
(the carve's seeded WclapRenderer, inputs.Hosts) at the declared clock seed, against (c) onnxruntime CPU's.

    <carve>/.venv/bin/python audio.py --carve <carve> --run <dir> --zip <samples.zip>
Per sample and step count: largest absolute sample difference, third-octave band profile distance (sounds.py, the
metric of render-profile), |RMS ratio - 1|. The torch row is the floor: what a difference of 1e-6 in the events
does, since Surge is sensitive to its inputs. Writes <run>/audio.json and the zip: per sample and step count
reference.wav (the input), cpu.wav (c), webgpu.wav (a), wasm.wav (b) where it ran, and index.md.
"""

import argparse
import json
import sys
import zipfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import sounds  # noqa: E402
from inputs import Hosts  # noqa: E402
from table import FLOAT_COLUMNS, INT_COLUMNS, STEPS, difference, worker  # noqa: E402


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--carve", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--zip", type=Path, required=True)
    parser.add_argument("--node", default="node")
    args = parser.parse_args()
    seed = sounds.DECLARATION["trustedRenderSeed"]
    hosts = Hosts(args.carve, args.node)
    rows, files = [], {}
    for folder in sorted((args.run / "webgpu-5").iterdir()):
        name = folder.name
        if not (folder / "fed.json").exists():
            continue
        for steps in STEPS:
            base = args.run / f"webgpu-{steps}" / name
            if not (base / "ort-cpu.npz").exists():
                continue
            reference = np.load(base / "ort-cpu.npz")
            sides = {"webgpu": worker(base), "wasm": worker(args.run / f"wasm-{steps}" / name),
                     "torch": np.load(base / "torch-cpu.npz") if (base / "torch-cpu.npz").exists() else None}
            expected = hosts.render(seed, reference)
            files[f"{name}/steps-{steps}/cpu.wav"] = expected
            files[f"{name}/steps-{steps}/reference.wav"] = sounds.read_wav(base / "input.wav")[1].T.astype(np.float32)
            for side, got in sides.items():
                if got is None:
                    continue
                # the columns a side does not carry here are constants of the events graph: the reference's
                columns = {column: reference[column] for column in reference.files} | {column: got[column] for column in FLOAT_COLUMNS + INT_COLUMNS}
                audio = hosts.render(seed, columns)
                if side != "torch":
                    files[f"{name}/steps-{steps}/{side}.wav"] = audio
                rows.append({"sample": name, "steps": steps, "side": side, "events": difference(got, reference, FLOAT_COLUMNS),
                             "samples": float(np.abs(audio - expected).max()), "profile": float(sounds.profile_distance(audio, expected)),
                             "level": float(abs(sounds.rms(audio) / max(sounds.rms(expected), 1e-12) - 1)), "rms": float(sounds.rms(expected))})
                print(rows[-1], flush=True)
    hosts.close()
    what = (f"Each side's events rendered by the trusted renderer at clock seed {seed}, against (c)'s rendered the same way. "
            "torch is the floor: Surge turns an event difference of 1e-6 into this much.")
    (args.run / "audio.json").write_text(json.dumps({"what": what, "rows": rows}, indent=1) + "\n")
    index = ["# gap samples", "", what, "", "| sample | steps | side | events against (c) | largest sample difference | profile, dB | level |", "| --- | --- | --- | --- | --- | --- | --- |"]
    index += [f"| {r['sample']} | {r['steps']} | {r['side']} | {r['events']:.1e} | {r['samples']:.2e} | {r['profile']:.3f} | {r['level']:.2e} |" for r in rows]
    scratch = args.run / "gap-samples"
    with zipfile.ZipFile(args.zip, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("index.md", "\n".join(index) + "\n")
        for path, audio in files.items():
            (scratch / path).parent.mkdir(parents=True, exist_ok=True)
            sounds.write_float_wav(scratch / path, np.asarray(audio, np.float32))
            archive.write(scratch / path, path)
    print(f"{args.zip}: {len(files)} files")


if __name__ == "__main__":
    main()
