"""A preset the studio downloaded, opened by desktop Surge XT (SurgePy): is it the patch the match predicted?

preset.py <directory>      holds match.fxp and match.json, written by preset.mjs --out <directory>

Run in the environment of a checkout of tinaudio/steerable-synth-setter, which has SurgePy and the tables that say
where each predicted parameter sits in Surge:  uv run --project <checkout> --no-sync python preset.py <directory>

Fixed before any run:
  FLOAT_BOUND   every predicted float parameter, read back from the loaded patch, is within this fraction of the
                parameter's range of the predicted value
  integer and switch parameters are equal to what the checkout's own conversion gives for the predicted value
  PROFILE_BOUND_DB   the note the match predicted, played on the loaded patch, is within this third-octave profile
                distance (the metric of e2e/opendaw/lib.mjs) of the studio's own render of the same device. The 6 dB
                of the other checks is for "the same sound"; two renders of one patch must be closer
Prints one JSON line and exits 1 when a bound is broken or Surge does not load the file.
"""

import json
import math
import sys
from pathlib import Path

import numpy as np
from synth_setter import render, synths

FLOAT_BOUND = 1e-4
PROFILE_BOUND_DB = 2.0
INT_OFFSET, INT_SCALE = 0.005, 0.99


def band_profile(samples: np.ndarray, rate: int) -> np.ndarray:
    size, hop = 8192, 4096
    edges = 50 * 2 ** (np.arange(25) / 3)
    energy = np.zeros(24)
    window = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(size) / (size - 1))
    frequency = np.arange(size // 2) * rate / size
    band = np.minimum(23, np.floor(3 * np.log2(np.maximum(frequency, 1e-9) / 50)).astype(int))
    kept = (frequency >= edges[0]) & (frequency < edges[-1]) & (np.arange(size // 2) >= 1)
    for start in range(0, len(samples) - size + 1, hop):
        power = np.abs(np.fft.fft(samples[start:start + size] * window)[: size // 2]) ** 2
        np.add.at(energy, band[kept], power[kept])
    level = 10 * np.log10(energy + 1e-12)
    return np.maximum(level - level.max(), -60)


def expected_native(synth, parameter, value: float) -> float:
    low, high = synth.getParamMin(parameter), synth.getParamMax(parameter)
    kind = synth.getParamValType(parameter)
    if kind == "float":
        return low + value * (high - low)
    if kind == "bool":
        return float(value > 0.5)
    return float(min(max(int((value - INT_OFFSET) * (high - low) / INT_SCALE + 0.5) + int(low), int(low)), int(high)))


def main(directory: Path) -> int:
    record = json.loads((directory / "match.json").read_text())
    rate = int(record["sampleRate"])
    surgepy = render.import_surgepy()
    synth = surgepy.createSurge(rate)
    loaded = bool(synth.loadPatch(str(directory / "match.fxp")))
    result: dict = {"file": record["file"], "surgepy": surgepy.getVersion(), "loaded": loaded}
    if not loaded:
        print(json.dumps({**result, "pass": False}))
        return 1
    by_id = {}
    for parameter in render._iter_surgepy_named_params(synth.getPatch()):
        by_id.setdefault(parameter.getId().getSynthSideId(), parameter)
    names = {clap: name for name, clap in synths.SURGE_SIMPLE_CLAP_IDS.items()}
    worst, wrong, unmapped, kinds = 0.0, [], [], {"float": 0, "int": 0, "bool": 0}
    for event in record["events"]["parameters"]:
        name = names.get(int(event["param_id"]))
        if name is None:
            unmapped.append(event["param_id"])
            continue
        parameter = by_id[synths._SURGE_SIMPLE_PARAMETERS[name][0]]
        kind = synth.getParamValType(parameter)
        kinds[kind] += 1
        actual, expected = synth.getParamVal(parameter), expected_native(synth, parameter, float(event["value"]))
        span = synth.getParamMax(parameter) - synth.getParamMin(parameter)
        apart = abs(actual - expected) / span if kind == "float" else abs(actual - expected)
        if kind == "float":
            worst = max(worst, apart)
        if apart > (FLOAT_BOUND if kind == "float" else 0):
            wrong.append({"name": name, "kind": kind, "loaded": actual, "predicted": expected})
    notes = record["events"]["notes"]
    on = next(note for note in notes if note["type"] == 0)
    off = next(note for note in notes if note["type"] == 1 and note["key"] == on["key"] and note["time"] >= on["time"])
    frames, block = int(record["frames"]), synth.getBlockSize()
    blocks = math.ceil(frames / block)
    first, last = on["time"] // block, min(blocks, max(on["time"] // block + 1, math.ceil(off["time"] / block)))
    audio = synth.createMultiBlock(blocks)

    def process(start: int, count: int) -> None:
        # a count of 0 would mean "all the rest" to SurgePy
        if count > 0:
            synth.processMultiBlock(audio, start, count)

    process(0, first)
    synth.playNote(0, int(on["key"]), round(on["velocity"] * 127))
    process(first, last - first)
    synth.releaseNote(0, int(on["key"]))
    process(last, blocks - last)
    mine = np.asarray(audio)[:, :frames].mean(axis=0)
    theirs = np.asarray(record["audio"], dtype=np.float64).mean(axis=0)
    distance = float(np.mean(np.abs(band_profile(mine, rate) - band_profile(theirs, rate))))
    rms = lambda samples: float(np.sqrt(np.mean(samples ** 2)))  # noqa: E731
    result.update({
        "parameters": len(record["events"]["parameters"]), "kinds": kinds, "unmapped": unmapped, "floatBound": FLOAT_BOUND, "largestFloatDifference": worst,
        "wrong": wrong, "note": {"key": on["key"], "onFrame": on["time"], "offFrame": off["time"], "velocity": on["velocity"]},
        "profileBoundDb": PROFILE_BOUND_DB, "profileDistanceDb": distance, "rmsSurgePy": rms(mine), "rmsStudio": rms(theirs),
    })
    result["pass"] = not wrong and not unmapped and distance <= PROFILE_BOUND_DB
    print(json.dumps(result))
    return 0 if result["pass"] else 1


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
