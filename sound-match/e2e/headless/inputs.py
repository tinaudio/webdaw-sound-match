"""Write the declared input sounds (samples.json) as float32 WAV files, one directory per sample.

Run with the carve's interpreter: the Surge draws are rendered by its WclapRenderer.
    <carve>/.venv/bin/python inputs.py --carve <carve> --out <dir> [--node node]
"""

import argparse
import json
import sys
from pathlib import Path

import numpy as np

import sounds

REFERENCE = sounds.HERE.parent / "opendaw/reference.wav"
REFERENCE_SHA256 = "66189da640d248748baea80e248a8c4e7642f1f7bc39bb2ab6914090ef7e818c"


def trusted_renderer(carve, node, seed):
    """The carve's seeded WCLAP renderer on its own module and base preset."""
    sys.path.insert(0, str(carve / "src"))
    from synth_setter.render import RenderConfig, make_renderer

    return make_renderer(
        RenderConfig.model_validate(
            {
                "plugin_state_path": str(carve / "presets/surge-simple.fxp"),
                "sample_rate": sounds.RATE,
                "channels": 2,
                "velocity": 100,
                "signal_duration_seconds": sounds.FRAMES / sounds.RATE,
                "synth_version": "1.3.4",
                "backend": "wclap",
                "wclap": {"module_path": str(carve / "wclap/module.wasm"), "node_path": node, "seed": seed},
            }
        )
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--carve", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--node", default="node")
    args = parser.parse_args()
    declaration = sounds.DECLARATION
    renderer = None
    for sample in declaration["samples"]:
        folder = args.out / sample["name"]
        folder.mkdir(parents=True, exist_ok=True)
        truth = None
        if sample["kind"] == "file":
            path = REFERENCE
            if sounds.sha256(path) != REFERENCE_SHA256:
                raise SystemExit(f"{path} is not the declared reference sound")
            fmt, pcm = sounds.read_wav(path)
            if fmt != 1 or pcm.shape != (sounds.FRAMES, 2):
                raise SystemExit(f"{path} is not 16-bit stereo of {sounds.FRAMES} frames")
            audio = sounds.chromium_pcm16(pcm)
        elif sample["kind"] == "formula":
            audio = sounds.formula(sample["name"])
        else:
            renderer = renderer or trusted_renderer(args.carve, args.node, declaration["trustedRenderSeed"])
            from synth_setter.params import SURGE_SIMPLE_PARAM_SPEC  # the carve is on the path now

            synth, note = SURGE_SIMPLE_PARAM_SPEC.sample(np.random.default_rng(sample["draw"]))
            audio = renderer.render(synth, note["pitch"], 100, tuple(note["note_start_and_end"]))
            truth = {"synth": synth, "note": {"pitch": note["pitch"], "note_start_and_end": list(note["note_start_and_end"])}}
        audio = np.asarray(audio, dtype=np.float32)
        assert audio.shape == (2, sounds.FRAMES) and np.isfinite(audio).all(), sample["name"]
        sounds.write_float_wav(folder / "input.wav", audio)
        (folder / "input.json").write_text(
            json.dumps({"name": sample["name"], "sha256": sounds.sha256(folder / "input.wav"), "truth": truth}, indent=1) + "\n"
        )
        print(f"{sample['name']}: rms {sounds.rms(audio):.4f} peak {np.abs(audio).max():.4f}")
    if renderer is not None:
        renderer.close()


if __name__ == "__main__":
    main()
