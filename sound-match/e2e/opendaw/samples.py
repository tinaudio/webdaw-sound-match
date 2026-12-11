"""The renders of a parity run as plain folders, an index, a Lance dataset and a zip. Started by ``parity.sh``.

``parity`` runs the carve's ``scripts/parity_matrix.py`` and keeps every render it makes: the leg's events through
the real WCLAP module. ``pack`` adds ``reference.wav`` and ``metrics.json`` to each folder and writes ``index.json``,
``index.md``, ``samples.lance`` and the zip. Nothing is left out: a failed row is in the index as failed.

A threshold in the index is a tolerance of ``parity_matrix.py``. The distance of a render from ``reference.wav``
has no recorded tolerance and is reported as a number.
"""

import argparse
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path

import numpy as np
import soundfile

SAMPLE_RATE = 44100


def band_profile(samples: np.ndarray) -> np.ndarray:
    """Third-octave band levels in dB relative to the loudest band, floored at -60: parity_matrix.py's measure."""
    spectrum = np.abs(np.fft.rfft(samples * np.hanning(len(samples)))) ** 2
    freqs = np.fft.rfftfreq(len(samples), 1 / SAMPLE_RATE)
    edges = 50 * 2 ** (np.arange(25) / 3)
    energy = np.array([spectrum[(freqs >= lo) & (freqs < hi)].sum() for lo, hi in zip(edges, edges[1:])])
    level = 10 * np.log10(energy + 1e-12)
    return np.maximum(level - level.max(), -60)


def envelope_db(mono: np.ndarray) -> np.ndarray:
    """RMS level of each 100 ms of the clip, in dB."""
    window = SAMPLE_RATE // 10
    return np.array([20 * np.log10(np.sqrt(np.mean(mono[at:at + window] ** 2)) + 1e-9) for at in range(0, len(mono), window)])


def loud_seconds(mono: np.ndarray) -> list[float]:
    """Start of the first and end of the last 100 ms within 40 dB of the clip's loudest 100 ms."""
    level = envelope_db(mono)
    loud = np.flatnonzero(level >= level.max() - 40)
    return [round(float(loud[0]) / 10, 1), round(float(loud[-1] + 1) / 10, 1)]


def against_reference(rendered: np.ndarray, reference: np.ndarray) -> dict[str, object]:
    """What separates a render from the reference sound, both as mono mixes of ``(frames, 2)`` clips."""
    ours, theirs = rendered.mean(axis=1), reference.mean(axis=1)
    rms = [float(np.sqrt(np.mean(clip**2))) for clip in (ours, theirs)]
    return {
        "band_profile_distance_db": float(np.abs(band_profile(ours) - band_profile(theirs)).mean()),
        "rms_rendered": rms[0],
        "rms_reference": rms[1],
        "rms_ratio": rms[0] / rms[1] if rms[1] > 0 else None,
        "peak_rendered": float(np.abs(rendered).max()),
        "peak_reference": float(np.abs(reference).max()),
        "loud_seconds_rendered": loud_seconds(ours),
        "loud_seconds_reference": loud_seconds(theirs),
        "envelope_db_rendered": np.round(envelope_db(ours), 1).tolist(),
        "envelope_db_reference": np.round(envelope_db(theirs), 1).tolist(),
    }


def with_steps(script: Path, steps: list[int]) -> object:
    """Load the parity script with its step counts replaced: they are two literals in it, not an argument."""
    import types

    source = script.read_text()
    for literal, wanted in (
        ("steps_list = (20, 200)", f"steps_list = {tuple(steps)!r}"),
        ('for setting in ("euler 20", "euler 200"):', f"for setting in {tuple(f'euler {count}' for count in steps)!r}:"),
    ):
        if source.count(literal) != 1:
            raise SystemExit(f"{script} no longer holds `{literal}`: the step counts cannot be set")
        source = source.replace(literal, wanted)
    module = types.ModuleType("parity_matrix")
    module.__file__ = str(script)
    sys.modules["parity_matrix"] = module
    exec(compile(source, str(script), "exec"), module.__dict__)
    return module


def run_torch_on(parity_matrix: object, device: str) -> None:
    """Make the script's torch legs run on ``device``: it loads the model and builds ``Solve`` on the CPU.

    The script hands CPU tensors in and reads CPU tensors back, so both are moved at the two calls it makes:
    ``model.sample_batch`` and ``Solve(...)(*inputs)``. Its onnxruntime legs stay on the CPU: the carve's locked
    environment has no GPU build of onnxruntime.
    """
    import torch

    module_class, solve_class = parity_matrix.VSTFlowMatchingModule, parity_matrix.Solve

    class OnDevice:
        @staticmethod
        def load_from_checkpoint(*arguments: object, **options: object) -> object:
            model = module_class.load_from_checkpoint(*arguments, **options).to(device)
            sample = model.sample_batch

            def sample_batch(batch: dict[str, torch.Tensor], noise: torch.Tensor, **settings: object) -> torch.Tensor:
                moved = {name: value.to(device) for name, value in batch.items()}
                return sample(moved, noise=noise.to(device), **settings).cpu()

            model.sample_batch = sample_batch
            return model

    def solve(*arguments: object) -> object:
        module = solve_class(*arguments).to(device)
        forward = module.forward
        module.forward = lambda *inputs: forward(*(value.to(device) for value in inputs)).cpu()
        return module

    parity_matrix.VSTFlowMatchingModule, parity_matrix.Solve = OnDevice, solve


def parity(args: argparse.Namespace) -> int:
    """Run the carve repository's parity matrix and keep every render it makes."""
    sys.path.insert(0, str(args.carve / "scripts"))
    parity_matrix = with_steps(args.carve / "scripts/parity_matrix.py", args.steps)
    from synth_setter.render_wclap import WclapRenderer

    if args.device != "cpu":
        run_torch_on(parity_matrix, args.device)
    captured: list[dict[str, object]] = []
    render = WclapRenderer.render_event_tensors

    def keeping(self: WclapRenderer, events: object, samples: int) -> np.ndarray:
        audio = render(self, events, samples)
        columns = {name: np.asarray(column).tolist() for name, column in events._asdict().items()}
        captured.append({"seed": self._seed, "events": columns, "audio": np.array(audio)})
        return audio

    WclapRenderer.render_event_tensors = keeping
    matrix_out = args.out / "matrix"
    code = 0
    try:
        parity_matrix.main(["--daw", str(args.daw), "--out", str(matrix_out), *args.rest])
    except SystemExit as stop:
        code = int(stop.code or 0)
    matrix = json.loads((matrix_out / "matrix.json").read_text())
    names = {digest: name for name, digest in matrix["render_sha256"].items()}
    seen: dict[str, int] = {}
    for index, item in enumerate(captured):
        audio = item.pop("audio")
        digest = hashlib.sha256(np.ascontiguousarray(audio).tobytes()).hexdigest()
        leg = names.get(digest, f"unnamed render {index}")
        seen[leg] = seen.get(leg, 0) + 1
        title = leg if seen[leg] == 1 else f"{leg} repeat {seen[leg] - 1}"
        folder = args.out / "samples" / f"parity {title} seed {item['seed']}".replace(" ", "-")
        folder.mkdir(parents=True, exist_ok=True)
        soundfile.write(folder / "rendered.wav", audio.T, SAMPLE_RATE, subtype="FLOAT")
        source = "scripts/parity_matrix.py: the leg's events through the seeded WCLAP host (Node)"
        (folder / "params.json").write_text(
            json.dumps({"source": source, "leg": leg, "seed": item["seed"], "sha256": digest, "events": item["events"]}, indent=1) + "\n"
        )
        # the rows of the matrix that compare this leg's render, with the script's tolerance
        setting = " ".join(leg.split()[-2:])
        rows = [
            row for row in matrix["rows"]
            if row["pair"].startswith("render") and row["what"].startswith(f"{setting},") and leg.split()[0] in row["pair"]
        ]
        (folder / "checks.json").write_text(json.dumps(rows, indent=1) + "\n")
    print(f"{len(captured)} renders kept under {args.out / 'samples'}; parity exit code {code}")
    return code


def pack(args: argparse.Namespace) -> int:
    """Add the reference and the metrics to every sample folder, then write the index, the dataset and the zip."""
    import lance
    import pyarrow

    reference_path = args.reference
    reference, rate = soundfile.read(reference_path, always_2d=True)
    assert rate == SAMPLE_RATE
    out = args.out
    if out.exists():
        shutil.rmtree(out)
    (out / "samples").mkdir(parents=True)
    index, table = [], []
    for source in sorted(folder for directory in args.dirs for folder in directory.iterdir() if (folder / "rendered.wav").exists()):
        folder = out / "samples" / source.name
        shutil.copytree(source, folder)
        shutil.copy(reference_path, folder / "reference.wav")
        rendered, rendered_rate = soundfile.read(folder / "rendered.wav", always_2d=True)
        assert rendered_rate == SAMPLE_RATE
        checks: list[dict[str, object]] = []
        if (folder / "checks.json").exists():
            for row in json.loads((folder / "checks.json").read_text()):
                checks.append({"metric": f"{row['pair']}: {row['what']}", "value": row["max_abs"], "threshold": row["tolerance"], "pass": row["ok"] if row["tolerance"] is not None else None})
        distance = against_reference(rendered, reference)
        for metric, value in distance.items():
            checks.append({"metric": f"against reference.wav: {metric}", "value": value, "threshold": None, "pass": None})
        failed = [check["metric"] for check in checks if check["pass"] is False]
        verdict = "FAIL" if failed else "pass"
        (folder / "metrics.json").write_text(json.dumps({"sample": source.name, "verdict": verdict, "checks": checks}, indent=1) + "\n")
        index.append({"sample": source.name, "verdict": verdict, "failed": failed, "checks": checks})
        params = (folder / "params.json").read_text()
        table.append({
            "sample": source.name, "verdict": verdict, "checks": json.dumps(checks), "params": params, "sample_rate": SAMPLE_RATE,
            "rendered_left": rendered[:, 0].astype(np.float32), "rendered_right": rendered[:, 1].astype(np.float32),
            "reference_left": reference[:, 0].astype(np.float32), "reference_right": reference[:, 1].astype(np.float32),
        })
    (out / "index.json").write_text(json.dumps(index, indent=1) + "\n")
    lines = ["| Sample | Metric | Value | Threshold | |", "| --- | --- | --- | --- | --- |"]
    for entry in index:
        for check in entry["checks"]:
            # the envelopes are in metrics.json
            if "envelope_db" in check["metric"]:
                continue
            value = check["value"]
            shown = f"{value:.4g}" if isinstance(value, float) else json.dumps(value)
            threshold = "none recorded" if check["threshold"] is None else check["threshold"]
            verdict = "reported" if check["pass"] is None else "pass" if check["pass"] else "FAIL"
            lines.append(f"| {entry['sample']} | {check['metric']} | {shown} | {threshold} | {verdict} |")
    (out / "index.md").write_text("\n".join(lines) + "\n")
    for extra in args.include:
        shutil.copy(extra, out / extra.name)
    lance.write_dataset(pyarrow.Table.from_pylist(table), out / "samples.lance", mode="overwrite")
    with zipfile.ZipFile(args.zip, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(out.rglob("*")):
            if path.is_file() and "samples.lance" not in path.parts:
                archive.write(path, path.relative_to(out))
    failures = [entry["sample"] for entry in index if entry["verdict"] == "FAIL"]
    print(f"{len(index)} samples, {len(failures)} failed: {out / 'index.md'}, {out / 'samples.lance'}, {args.zip}")
    return 1 if failures else 0


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    one = commands.add_parser("parity")
    one.add_argument("--carve", type=Path, required=True)
    one.add_argument("--daw", type=Path, required=True)
    one.add_argument("--out", type=Path, required=True)
    one.add_argument("--steps", type=lambda text: [int(count) for count in text.split(",")], default=[20, 200])
    one.add_argument("--device", default="cpu", help="Where the torch legs run; cpu leaves the script as it is.")
    one.add_argument("rest", nargs="*")
    two = commands.add_parser("pack")
    two.add_argument("dirs", type=Path, nargs="+")
    two.add_argument("--reference", type=Path, required=True)
    two.add_argument("--with", dest="include", type=Path, nargs="*", default=[])
    two.add_argument("--out", type=Path, required=True)
    two.add_argument("--zip", type=Path, required=True)
    args = parser.parse_args()
    sys.exit(parity(args) if args.command == "parity" else pack(args))


if __name__ == "__main__":
    main()
