"""Judge a run of the headless host: trusted render, metrics, Lance dataset, folder and zip.

For every declared sample (samples.json) this reads what host.mjs wrote and the trusted prediction trusted.py made
from the same feeds, renders the trusted events with the carve's seeded WclapRenderer (expected.wav) and the host's
own events once per declared match seed, applies the declared thresholds and writes everything, failures included.
Exit code 1 if any sample fails.

Run with the carve's interpreter (pylance, torch, synth_setter):
    <carve>/.venv/bin/python report.py --carve <carve> --bundle <bundle dir> --run <dir> --lance <x.lance> --zip <x.zip>
"""

import argparse
import csv
import json
import shutil
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

import sounds
from inputs import FLOAT_COLUMNS, Hosts

INT_COLUMNS = ("param_id", "note_type", "note_key", "note_channel", "note_port_index", "note_id")
CHECKS = ("audible", "events", "events-recorded", "render-samples", "render-profile", "render-level", "match-profile")


def column_difference(ours, theirs):
    """Largest absolute difference over the float64 event columns, and whether the int64 columns are equal."""
    same_shape = all(len(ours[name]) == len(theirs[name]) for name in FLOAT_COLUMNS + INT_COLUMNS)
    if not same_shape:
        return float("inf"), False
    worst = max(
        float(np.abs(np.asarray(ours[name], np.float64) - np.asarray(theirs[name], np.float64)).max(initial=0.0))
        for name in FLOAT_COLUMNS
    )
    equal = all(np.array_equal(np.asarray(ours[name], np.int64), np.asarray(theirs[name], np.int64)) for name in INT_COLUMNS)
    return worst, equal


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--carve", type=Path, required=True)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--lance", type=Path, required=True)
    parser.add_argument("--zip", type=Path, required=True)
    parser.add_argument("--node", default="node")
    args = parser.parse_args()
    declaration = sounds.DECLARATION
    host = json.loads((args.run / "host.json").read_text())
    manifest = json.loads((args.bundle / "manifest.json").read_text())
    if sounds.sha256(args.bundle / "manifest.json") != host["bundle"]["manifestSha256"]:
        raise SystemExit("the bundle is not the one the host ran")

    import lance
    import pyarrow as pa
    hosts = Hosts(args.carve, args.node)
    pinned, match_seeds = declaration["trustedRenderSeed"], declaration["matchSeeds"]
    sys.path.insert(0, str(args.carve / "src"))
    # one host process per seed; a few render at a time
    pool = ThreadPoolExecutor(max_workers=4)
    from synth_setter.render_wclap import WCLAP_MODULE_SHA256

    names = dict(json.loads((args.carve / "tests/data/wclap_hello_params.json").read_text()))
    identity = {
        "bundle_path": str(args.bundle),
        "bundle_manifest_sha256": host["bundle"]["manifestSha256"],
        "bundle_graphs": json.dumps({graph["file"]: graph["sha256"] for graph in manifest["graphs"]}),
        "bundle_state_sha256": manifest["state"]["sha256"],
        "module_path": host["module"]["path"],
        "module_sha256": host["module"]["sha256"],
        "bundle_release": host["bundle"]["release"],
        "module_release": host["module"]["release"] + (" = tinaudio/steerable-synth-setter wclap-module-v1"
        if host["module"]["sha256"] == WCLAP_MODULE_SHA256 else " (NOT the carve's pinned module)"),
        "studio_build": json.dumps(host["build"]),
        "host_runtime": host["runtime"],
        "trusted_runtime": f"onnxruntime, provider per sample in trusted.json; WclapRenderer seed {pinned}; match seeds {match_seeds}",
        "host_render_seed": str(host.get("renderSeed")),
    }
    limits = {row["id"]: row["pass"] for row in declaration["thresholds"]}
    staging = args.run / "headless-e2e-samples"
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir()
    rows, index = [], []
    for sample in declaration["samples"]:
        name, folder = sample["name"], args.run / sample["name"]
        listen = staging / name
        listen.mkdir()
        _, interleaved = sounds.read_wav(folder / "input.wav")
        reference = np.ascontiguousarray(interleaved.T)
        clipped = {"reference.wav": sounds.write_pcm16_wav(listen / "reference.wav", reference)}
        metrics = {"reference_rms": sounds.rms(reference), "reference_peak": float(np.abs(reference).max())}
        checks = dict.fromkeys(CHECKS)
        row = {"sample": name, "kind": sample["kind"], "seed": sample["seed"], "source": sample["source"],
               "values": json.dumps(sample.get("values", {})), "input_sha256": sounds.sha256(folder / "input.wav"),
               "reference_audio": reference.ravel(), "host_error": None}
        truth = json.loads((folder / "input.json").read_text())["truth"]
        if not (folder / "record.json").exists() or not (folder / "trusted.npz").exists():
            row["host_error"] = (folder / "host-error.json").read_text() if (folder / "host-error.json").exists() else "the host wrote no record"
            checks = dict.fromkeys(CHECKS, False)
            (listen / "params.json").write_text(json.dumps({"host_error": row["host_error"]}, indent=1) + "\n")
            params = {}
        else:
            record = json.loads((folder / "record.json").read_text())
            noise = json.loads((folder / "fed.json").read_text())["noise"]
            match = np.frombuffer((folder / "match.f32").read_bytes(), dtype="<f4").reshape(2, -1)
            trusted_provider = json.loads((folder / "trusted.json").read_text())
            with np.load(folder / "trusted.npz") as loaded:
                trusted = {key: loaded[key] for key in loaded.files}
            expected = hosts.render(pinned, trusted)
            clipped["match.wav"] = sounds.write_pcm16_wav(listen / "match.wav", match)
            clipped["expected.wav"] = sounds.write_pcm16_wav(listen / "expected.wav", expected)
            outputs = record["outputs"]
            finite = bool(np.isfinite(match).all())
            peak = float(np.abs(match).max())
            worst, equal = column_difference(outputs, trusted)
            # the host's own events under the trusted renderer, once per match seed: the render stage's parity at the
            # seed the host ran with, and the match's distance to the sound over the plugin's clock
            wanted = list(dict.fromkeys([*match_seeds, pinned]))
            by_seed = dict(zip(wanted, pool.map(lambda seed: hosts.render(seed, outputs), wanted), strict=True))
            host_seed = record.get("renderSeed")
            distances = [sounds.profile_distance(reference, by_seed[seed]) for seed in match_seeds]
            metrics.update(
                match_peak=peak, match_rms=sounds.rms(match), expected_rms=sounds.rms(expected),
                events_max_abs_difference=worst, events_integer_columns_equal=equal,
                render_profile_db=sounds.profile_distance(match, expected),
                render_level=abs(sounds.rms(match) / sounds.rms(expected) - 1) if sounds.rms(expected) > 0 else float("inf"),
                render_max_sample_difference=float(np.abs(match - expected).max()),
                render_samples=float(np.abs(match - by_seed[host_seed]).max()) if host_seed in by_seed else None,
                host_render_seed=host_seed,
                match_profile_db=float(np.median(distances)), match_profile_db_by_seed=distances,
                match_profile_db_host_render=sounds.profile_distance(reference, match),
                match_seeds_at_or_over_limit=int(sum(distance >= 6 for distance in distances)),
                match_to_reference_rms_ratio=sounds.rms(match) / sounds.rms(reference) if sounds.rms(reference) > 0 else float("inf"),
                inference_ms=record["inferenceMs"], host_seconds=record["seconds"],
            )
            checks["audible"] = finite and 1e-3 < peak <= 1
            checks["events"] = worst <= 1e-5 and equal
            # a host that ran on the real clock (--render-seed real) has no render to compare sample by sample
            checks["render-samples"] = metrics["render_samples"] is not None and metrics["render_samples"] <= 1e-6
            checks["render-profile"] = metrics["render_profile_db"] <= 3
            checks["render-level"] = metrics["render_level"] <= 0.1
            checks["match-profile"] = None if sample.get("judge") == "parity" else metrics["match_profile_db"] < 6
            metrics["trusted_provider"] = trusted_provider["providers"][0]
            note = {"key": outputs["note_key"][0], "on_seconds": outputs["note_time"][0], "off_seconds": outputs["note_time"][-1],
                    "frames": [event["time"] for event in record["events"]["notes"]]}
            params = {
                "seed": sample["seed"], "values": sample.get("values", {}), "note": note,
                "parameters": [
                    {"param_id": clap_id, "name": names.get(clap_id), "value": value, "trusted_value": float(theirs)}
                    for clap_id, value, theirs in zip(outputs["param_id"], outputs["param_value"], trusted["param_value"], strict=True)
                ],
                "the_sound_was_drawn_from": truth,
            }
            # reported, not thresholds: added after the first five results showed a note a semitone off its truth
            metrics["predicted_key"] = int(note["key"])
            metrics["predicted_note_seconds"] = [note["on_seconds"], note["off_seconds"]]
            if truth is not None:
                metrics["truth_key"] = truth["note"]["pitch"]
                metrics["truth_note_seconds"] = truth["note"]["note_start_and_end"]
            (listen / "params.json").write_text(json.dumps(params, indent=1) + "\n")
            row.update(
                match_audio=match.ravel(), expected_audio=np.asarray(expected, np.float32).ravel(),
                noise=json.dumps(noise), events=json.dumps(record["events"]), outputs=json.dumps(outputs),
                trusted_outputs=json.dumps({key: np.asarray(value).tolist() for key, value in trusted.items()}),
                predicted_param_id=outputs["param_id"], predicted_param_value=outputs["param_value"],
                saved_state=(folder / "state.bin").read_bytes(), backend=record["backend"],
                plugin=json.dumps(record["plugin"]),
            )
        applied = {check: result for check, result in checks.items() if result is not None}
        passed = all(applied.values())
        metrics["clipped_samples_in_wav"] = clipped
        (listen / "metrics.json").write_text(
            json.dumps({"sample": name, "pass": passed, "checks": applied, "thresholds": {c: limits[c] for c in applied}, "metrics": metrics}, indent=1) + "\n"
        )
        row.update({f"pass_{check.replace('-', '_')}": checks[check] for check in CHECKS})
        row.update({key: json.dumps(value) if isinstance(value, list) else value for key, value in metrics.items()
                    if key != "clipped_samples_in_wav"}, passed=passed,
                   truth=json.dumps(truth), params_json=json.dumps(params), **identity)
        rows.append(row)
        index.append({"sample": name, "kind": sample["kind"], "seed": sample["seed"], "pass": "PASS" if passed else "FAIL",
                      **{check: {None: "n/a", True: "pass", False: "FAIL"}[checks[check]] for check in CHECKS},
                      **{key: metrics.get(key) for key in ("match_peak", "events_max_abs_difference", "recorded_max_abs_difference",
                                                           "render_samples", "render_profile_db", "render_level", "render_max_sample_difference",
                                                           "match_profile_db", "match_seeds_at_or_over_limit", "match_profile_db_host_render",
                                                           "match_to_reference_rms_ratio", "reference_rms", "match_rms",
                                                           "predicted_key", "truth_key")}})
        print(f"{name}: {'PASS' if passed else 'FAIL'} {applied}", flush=True)
    hosts.close()

    keys = list(dict.fromkeys(key for row in rows for key in row))
    audio = pa.list_(pa.float32())
    types = {"reference_audio": audio, "match_audio": audio, "expected_audio": audio, "saved_state": pa.binary(),
             "predicted_param_id": pa.list_(pa.int64()), "predicted_param_value": pa.list_(pa.float64())}
    table = pa.table({key: pa.array([row.get(key) for row in rows], type=types.get(key)) for key in keys})
    shutil.rmtree(args.lance, ignore_errors=True)
    lance.write_dataset(table, args.lance)

    with (staging / "index.csv").open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(index[0]))
        writer.writeheader()
        writer.writerows(index)
    show = lambda value: "" if value is None else f"{value:.3g}" if isinstance(value, float) else str(value)  # noqa: E731
    lines = [
        "# Samples", "",
        f"Bundle {identity['bundle_release']}, `{identity['bundle_path']}`, manifest sha256 `{identity['bundle_manifest_sha256']}`.",
        f"Module `{identity['module_path']}`, sha256 `{identity['module_sha256']}` ({identity['module_release']}).",
        f"Host: {identity['host_runtime']}. Trusted: {identity['trusted_runtime']}.", "",
        "Per sample: `reference.wav` the input, `match.wav` the host's render of its own prediction, `expected.wav` the",
        "trusted prediction rendered by the trusted renderer. All three are the full 4 s clip, 16-bit PCM (the Lance",
        f"dataset holds the float32 samples). Host and trusted render share clock seed {pinned}; `match_profile_db` is the",
        f"median over clock seeds {match_seeds} of the host's events under the trusted renderer.", "",
        "Thresholds: " + "; ".join(f"{row['id']} {row['pass']}" for row in declaration["thresholds"]) + ".", "",
        "| " + " | ".join(index[0]) + " |", "|" + " --- |" * len(index[0]),
        *("| " + " | ".join(show(value) for value in entry.values()) + " |" for entry in index),
    ]
    (staging / "index.md").write_text("\n".join(lines) + "\n")
    shutil.copy(sounds.HERE / "samples.json", staging / "samples.json")
    args.zip.unlink(missing_ok=True)
    with zipfile.ZipFile(args.zip, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(staging.rglob("*")):
            if path.is_file():
                archive.write(path, Path(staging.name) / path.relative_to(staging))
    failed = [row["sample"] for row in rows if not row["passed"]]
    print(f"{len(rows)} samples, {len(failed)} failed: {', '.join(failed) or 'none'}")
    print(f"dataset {args.lance} ({len(rows)} rows); zip {args.zip} ({args.zip.stat().st_size / 1e6:.1f} MB)")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
