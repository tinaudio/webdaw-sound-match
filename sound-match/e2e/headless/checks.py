"""What of the headless e2e runs without the bundle, the module and the carve: the declaration and the metric code.

    python3 checks.py        (numpy only)
It does not run a model or a plugin; the real run is run.sh.
"""

import numpy as np

import sounds

declaration = sounds.DECLARATION
names = [sample["name"] for sample in declaration["samples"]]
assert len(names) == len(set(names)) >= 5, "sample names are unique and several"
assert all(isinstance(sample["seed"], int) and sample["kind"] in ("file", "surge", "formula") for sample in declaration["samples"])
assert {row["id"] for row in declaration["thresholds"]} == {
    "audible", "events", "events-recorded", "render-samples", "render-profile", "render-level", "match-profile"}
seeds = declaration["matchSeeds"]
assert len(seeds) == len(set(seeds)) >= 5 and declaration["trustedRenderSeed"] in seeds, "several match seeds, the trusted one among them"
assert all(sample.get("backend", "webgpu") in ("webgpu", "wasm") and sample.get("judge", "all") in ("all", "parity") for sample in declaration["samples"])
formulas = {sample["name"]: sounds.formula(sample["name"]) for sample in declaration["samples"] if sample["kind"] == "formula"}
for name, audio in formulas.items():
    assert audio.shape == (2, sounds.FRAMES) and audio.dtype == np.float32 and np.isfinite(audio).all(), name
    assert 1e-3 < np.abs(audio).max() <= 1, name
    assert np.array_equal(audio, sounds.formula(name)), f"{name} repeats"
# the metric tells unlike sounds apart and calls a sound like itself
pairs = [(a, b) for a in formulas for b in formulas if a < b]
assert all(sounds.profile_distance(formulas[a], formulas[b]) > 6 for a, b in pairs), "the declared formulas are clearly different sounds"
assert all(sounds.profile_distance(audio, audio) == 0 for audio in formulas.values())
assert sounds.profile_distance(formulas["sine-220"], 0.5 * formulas["sine-220"]) < 1e-6, "the profile ignores level"
assert abs(sounds.rms(0.5 * formulas["sine-220"]) / sounds.rms(formulas["sine-220"]) - 0.5) < 1e-6
# the WAV writers and reader agree
import tempfile
from pathlib import Path

with tempfile.TemporaryDirectory() as scratch:
    path = Path(scratch) / "x.wav"
    sounds.write_float_wav(path, formulas["fm-bell-660"])
    fmt, read = sounds.read_wav(path)
    assert fmt == 3 and np.array_equal(read.T, formulas["fm-bell-660"])
    assert sounds.write_pcm16_wav(path, formulas["noise-burst"]) == 0
    fmt, pcm = sounds.read_wav(path)
    assert fmt == 1 and np.abs(sounds.chromium_pcm16(pcm) - formulas["noise-burst"]).max() < 1 / 16000
print(f"ok: {len(names)} declared samples, {len(formulas)} formulas, metric and WAV code")
