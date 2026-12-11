"""The spread of the checks over the plugin's clock: what host.mjs --renders kept, judged per render.

For every sample and every <sample>/renders/<backend>-<steps>/ this takes each render (an entry `real` had no seed,
an integer entry was pinned to that seed) and computes what the checks compute: the match's band profile distance
to the reference (report.py's whole-clip profile and the UI check's 8192-frame profile), and, where the trusted
prediction of the same settings exists (trusted.npz, the declared steps), the render checks against the trusted
render. Per mode it writes every value, the range and how many are over the limit; nothing is asserted.

--node-renders N adds, for every sample the host has a record of, the events the worker predicted at the declared
settings rendered by the carve's host under Node: N times with the real clock and once per seed 0..N-1. A match at
the declared 200 steps takes 30 s in the worker, so its renders are not repeated there; what ties the two hosts
together is measured instead: the worker's render of a seed against the Node host's render of the same events and
seed, sample by sample (`worker_vs_node`).

    <carve>/.venv/bin/python spread.py --carve <carve> --run <dir> [--node-renders 10] [--out <dir>/spread]
"""

import argparse
import json
import time
from pathlib import Path

import numpy as np

import sounds
from inputs import FLOAT_COLUMNS, Hosts

# Surge seeds itself from the wall clock's whole seconds: two unpinned renders inside one second are the same render
REAL_CLOCK_GAP_SECONDS = 1.05


def judged(reference, audios, expected):
    """Every check's value for a list of renders of one prediction."""
    metrics = {
        "match_profile_db": summary([sounds.profile_distance(reference, audio) for audio in audios], lambda v: not v < 6),
        "ui_match_profile_db": summary([ui_distance(reference, audio) for audio in audios], lambda v: not v <= 6),
        "match_rms": summary([sounds.rms(audio) for audio in audios], lambda v: False),
    }
    if expected is not None and sounds.rms(expected) > 0:
        metrics["render_profile_db"] = summary([sounds.profile_distance(audio, expected) for audio in audios], lambda v: not v <= 3)
        metrics["render_level"] = summary([abs(sounds.rms(audio) / sounds.rms(expected) - 1) for audio in audios], lambda v: not v <= 0.1)
        metrics["render_max_sample_difference"] = summary([float(np.abs(audio - expected).max()) for audio in audios], lambda v: False)
    return metrics


def ui_profile(mono):
    """e2e/opendaw/lib.mjs bandProfile: 8192-frame Hann windows, hop 4096, bins summed into 24 third-octave bands."""
    size, hop = 8192, 4096
    edges = 50 * 2 ** (np.arange(25) / 3)
    freqs = np.arange(1, size // 2) * sounds.RATE / size
    inside = (freqs >= edges[0]) & (freqs < edges[-1])
    band = np.minimum(23, np.floor(3 * np.log2(freqs[inside] / 50)).astype(int))
    energy = np.zeros(24)
    window = np.hanning(size)
    for start in range(0, len(mono) - size + 1, hop):
        power = np.abs(np.fft.rfft(mono[start : start + size].astype(np.float64) * window)[1 : size // 2]) ** 2
        np.add.at(energy, band, power[inside])
    level = 10 * np.log10(energy + 1e-12)
    return np.maximum(level - level.max(), -60)


def ui_distance(a, b):
    return float(np.abs(ui_profile(a.mean(axis=0)) - ui_profile(b.mean(axis=0))).mean())


def summary(values, over):
    """Every value, the range, and how many fail `over` (a predicate), for one mode of one metric."""
    if not values:
        return None
    return {"values": values, "min": min(values), "median": float(np.median(values)), "max": max(values),
            "range": max(values) - min(values), "failing": int(sum(over(value) for value in values)), "of": len(values)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--carve", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--node", default="node")
    parser.add_argument("--node-renders", type=int, default=0)
    args = parser.parse_args()
    out = args.out or args.run / "spread"
    out.mkdir(parents=True, exist_ok=True)
    declaration = sounds.DECLARATION
    hosts = Hosts(args.carve, args.node)
    pinned = declaration["trustedRenderSeed"]
    rows = []
    for sample in declaration["samples"]:
        folder = args.run / sample["name"]
        if args.node_renders and (folder / "record.json").exists():
            _, interleaved = sounds.read_wav(folder / "input.wav")
            reference = np.ascontiguousarray(interleaved.T)
            record = json.loads((folder / "record.json").read_text())
            worker = np.frombuffer((folder / "match.f32").read_bytes(), dtype="<f4").reshape(2, -1)
            with np.load(folder / "trusted.npz") as loaded:
                expected = hosts.render(pinned, {key: loaded[key] for key in loaded.files})
            seeds = [hosts.render(seed, record["outputs"]) for seed in range(args.node_renders)]
            real = []
            for _ in range(args.node_renders):
                time.sleep(REAL_CLOCK_GAP_SECONDS)
                real.append(hosts.render(None, record["outputs"]))
            rows.append({
                "sample": sample["name"], "run": f"{record['backend']}-declared, renders under Node", "values": record["values"],
                "renders": len(seeds) + len(real), "events_largest_difference_between_renders": 0.0,
                "seed0_largest_sample_difference_between_repeats": float(np.abs(hosts.render(pinned, record["outputs"]) - seeds[pinned]).max()),
                "worker_vs_node": {"seed": record["renderSeed"], "largest_sample_difference": float(np.abs(worker - seeds[record["renderSeed"]]).max()),
                                   "peak": float(np.abs(worker).max())} if record.get("renderSeed") is not None else None,
                "seed0_vs_trusted": {
                    "render_profile_db": sounds.profile_distance(worker, expected),
                    "render_level": abs(sounds.rms(worker) / sounds.rms(expected) - 1) if sounds.rms(expected) > 0 else None,
                    "render_max_sample_difference": float(np.abs(worker - expected).max()),
                    "expected_peak": float(np.abs(expected).max()),
                },
                "modes": {"real": judged(reference, real, expected), "seeds": judged(reference, seeds, expected)},
            })
            print(f"{sample['name']}: {len(seeds)} seeds and {len(real)} real-clock renders under Node", flush=True)
        for kept in sorted(folder.glob("renders/*")):
            _, interleaved = sounds.read_wav(folder / "input.wav")
            reference = np.ascontiguousarray(interleaved.T)
            renders = []
            for record in sorted(kept.glob("*.json")):
                meta = json.loads(record.read_text())
                audio = np.frombuffer(record.with_suffix(".f32").read_bytes(), dtype="<f4").reshape(2, -1)
                renders.append((meta, audio))
            if not renders:
                continue
            first = renders[0][0]
            expected = None
            trusted_path = folder / "trusted.npz"
            fed = json.loads((folder / "fed.json").read_text()) if (folder / "fed.json").exists() else None
            # the trusted prediction belongs to the settings of the sample's own run
            if trusted_path.exists() and fed is not None and fed["values"] == first["values"]:
                with np.load(trusted_path) as loaded:
                    expected = hosts.render(pinned, {key: loaded[key] for key in loaded.files})
            modes = {"real": [], "seeds": [], "seed0": []}
            seen = set()
            for meta, audio in renders:
                if meta["entry"] == "real":
                    modes["real"].append((meta, audio))
                else:
                    if meta["entry"] not in seen:
                        modes["seeds"].append((meta, audio))
                        seen.add(meta["entry"])
                    if int(meta["entry"]) == declaration["trustedRenderSeed"]:
                        modes["seed0"].append((meta, audio))
            events_range = max(
                float(np.abs(np.asarray(meta["outputs"][name], np.float64) - np.asarray(first["outputs"][name], np.float64)).max(initial=0.0))
                for meta, _ in renders for name in FLOAT_COLUMNS
            )
            row = {"sample": sample["name"], "run": kept.name, "values": first["values"], "renders": len(renders),
                   "events_largest_difference_between_renders": events_range,
                   "seconds_per_match": float(np.median([meta["seconds"] for meta, _ in renders])),
                   "renderer": "the worker in Chromium",
                   "seed0_repeats": len(modes["seed0"]),
                   "seed0_largest_sample_difference_between_repeats": max(
                       (float(np.abs(audio - modes["seed0"][0][1]).max()) for _, audio in modes["seed0"][1:]), default=None),
                   "modes": {}}
            for mode in ("real", "seeds"):
                row["modes"][mode] = judged(reference, [audio for _, audio in modes[mode]], expected)
            # the worker's render of each seed against the Node host's render of the same events and seed
            row["worker_vs_node"] = {
                "seeds": [int(meta["entry"]) for meta, _ in modes["seeds"]],
                "largest_sample_difference": max(float(np.abs(audio - hosts.render(int(meta["entry"]), meta["outputs"])).max()) for meta, audio in modes["seeds"]),
                "peak": max(float(np.abs(audio).max()) for _, audio in modes["seeds"]),
            } if modes["seeds"] else None
            if expected is not None and modes["seed0"]:
                audio = modes["seed0"][0][1]
                row["seed0_vs_trusted"] = {
                    "render_profile_db": sounds.profile_distance(audio, expected),
                    "render_level": abs(sounds.rms(audio) / sounds.rms(expected) - 1) if sounds.rms(expected) > 0 else None,
                    "render_max_sample_difference": float(np.abs(audio - expected).max()),
                    "expected_peak": float(np.abs(expected).max()),
                }
            rows.append(row)
            print(f"{sample['name']} {kept.name}: {len(renders)} renders", flush=True)
    hosts.close()
    (out / "spread.json").write_text(json.dumps(rows, indent=1) + "\n")

    def cell(metric, digits=2, scale=1.0, unit=""):
        if metric is None:
            return "n/a"
        return f"{metric['min'] * scale:.{digits}f} to {metric['max'] * scale:.{digits}f}{unit}, {metric['failing']}/{metric['of']} fail"

    lines = ["# Spread of the checks over the plugin's clock", "",
             "Per check: the range over the renders and how many fail the limit. `real` = no seed (the studio); `seeds` = pinned,",
             "one render per seed. `seed 0 again` and `worker vs Node` are largest sample differences: between repeats of",
             "seed 0, and between the worker's render and the Node host's render of the same events and seed.", ""]
    for title, key, limit, digits, scale, unit in (
        ("match-profile (reference vs match, dB, limit < 6, report.py's profile)", "match_profile_db", 6, 2, 1, ""),
        ("match-profile (the UI check's profile, dB, limit <= 6)", "ui_match_profile_db", 6, 2, 1, ""),
        ("render-profile (match vs trusted render of seed 0, dB, limit <= 3)", "render_profile_db", 3, 2, 1, ""),
        ("render-level (|RMS ratio - 1|, %, limit <= 10)", "render_level", 0.1, 1, 100, " %"),
    ):
        lines += [f"## {title}", "", "| sample | run | real, 10 renders | seeds 0..9 | seed 0 vs trusted | seed 0 again | worker vs Node, same seed |",
                  "| --- | --- | --- | --- | --- | --- | --- |"]
        for row in rows:
            real, seeds = (row["modes"][mode].get(key) for mode in ("real", "seeds"))
            if real is None and seeds is None:
                continue
            versus = row.get("seed0_vs_trusted", {}).get(key) if key.startswith("render") else None
            again = row["seed0_largest_sample_difference_between_repeats"]
            lines.append(f"| {row['sample']} | {row['run']} | {cell(real, digits, scale, unit)} | {cell(seeds, digits, scale, unit)} | "
                         f"{'n/a' if versus is None else f'{versus * scale:.{max(digits, 3)}g}{unit}'} | "
                         f"{'n/a' if again is None else f'{again:.3g}'} | {'n/a' if row.get('worker_vs_node') is None else format(row['worker_vs_node']['largest_sample_difference'], '.3g')} |")
        lines.append("")
    (out / "spread.md").write_text("\n".join(lines) + "\n")
    print(f"{out / 'spread.md'}\n{out / 'spread.json'}")


if __name__ == "__main__":
    main()
