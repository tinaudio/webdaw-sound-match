"""Writes the Reed bundle: a v2 bundle that is not Surge-shaped, for the plugin in reed.c.

One graph instead of two, one mono 16 kHz audio input of one second, a float and an int64 value input, no noise,
seven parameter rows over six ids (one of them at 0.7 s) and two notes on two channels. The graph is arithmetic, not
a trained model: level from the RMS, key from the zero crossings, brightness from the mean slope. reed.mjs holds the
same arithmetic, so a test can say what the graph must return for a sound.

    python bundle.py [out-dir]    # needs onnx; writes predict.onnx, state.bin, manifest.json
"""

import hashlib
import json
import struct
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

PLUGIN = {"id": "test.sound-match.reed", "versions": ["0.2.0"]}
SAMPLE_RATE = 16000
FRAMES = 16000
# the state a device starts from: every value off the plugin's default, Detune (id 12) is one no event moves
BASE_STATE = {11: 0.3, 12: 7.0, 20: 3.0, 21: 0.1, 30: 5.0, 31: 100.0, 40: -0.25}
ATTACK_MS, RELEASE_MS, PAN_START, PAN_LATER, PAN_LATER_AT = 20.0, 300.0, 0.5, -0.5, 0.7
NOTE_TIMES = [0.10, 0.60, 0.80, 1.25]
FIFTH = 7


def constant(name: str, values, dtype) -> TensorProto:
    return numpy_helper.from_array(np.asarray(values, dtype=dtype), name)


def graph() -> onnx.ModelProto:
    f64, i64 = np.float64, np.int64
    initializers = [
        constant("flat", [FRAMES], i64), constant("zero", [0], i64), constant("one", [1], i64),
        constant("last", [FRAMES - 1], i64), constant("end", [FRAMES], i64),
        constant("f0", 0.0, f64), constant("f1", 1.0, f64), constant("f2", 2.0, f64), constant("f4", 4.0, f64),
        constant("f8", 8.0, f64), constant("f12", 12.0, f64), constant("f20", 20.0, f64), constant("f24", 24.0, f64),
        constant("f69", 69.0, f64), constant("f96", 96.0, f64), constant("f127", 127.0, f64),
        constant("f440", 440.0, f64), constant("floor_level", 0.05, f64), constant("tiny", 1e-9, f64),
        constant("ln2", float(np.log(2.0)), f64), constant("fifth", [FIFTH], f64),
        constant("fixed_values", [ATTACK_MS, RELEASE_MS, PAN_START, PAN_LATER], f64),
        constant("param_id_c", [11, 21, 20, 30, 31, 40, 40], i64),
        constant("param_time_c", [0, 0, 0, 0, 0, 0, PAN_LATER_AT], f64),
        constant("note_type_c", [0, 1, 0, 1], i64), constant("note_channel_c", [0, 0, 2, 2], i64),
        constant("note_port_c", [0, 0, 0, 0], i64), constant("note_id_c", [-1, -1, 5, 5], i64),
        constant("note_time_c", NOTE_TIMES, f64), constant("note_velocity_c", [0.8, 0.0, 0.5, 0.0], f64),
    ]
    n = helper.make_node
    nodes = [
        n("Cast", ["target"], ["wide"], to=TensorProto.DOUBLE),
        n("Reshape", ["wide", "flat"], ["x"]),
        # level: twice the RMS, held in [0.05, 1]
        n("Mul", ["x", "x"], ["squared"]),
        n("ReduceMean", ["squared"], ["power"], keepdims=1),
        n("Sqrt", ["power"], ["rms"]),
        n("Mul", ["rms", "f2"], ["loud"]),
        n("Clip", ["loud", "floor_level", "f1"], ["level"]),
        # key: zero crossings in the second are twice the frequency
        n("Slice", ["x", "one", "end"], ["later"]),
        n("Slice", ["x", "zero", "last"], ["earlier"]),
        n("Sign", ["later"], ["sign_later"]),
        n("Sign", ["earlier"], ["sign_earlier"]),
        n("Sub", ["sign_later", "sign_earlier"], ["flips"]),
        n("Abs", ["flips"], ["flip_size"]),
        n("ReduceSum", ["flip_size"], ["flip_sum"], keepdims=1),
        n("Div", ["flip_sum", "f4"], ["rough_hz"]),
        n("Max", ["rough_hz", "f20"], ["hz"]),
        n("Div", ["hz", "f440"], ["ratio"]),
        n("Log", ["ratio"], ["ln_ratio"]),
        n("Div", ["ln_ratio", "ln2"], ["octaves"]),
        n("Mul", ["octaves", "f12"], ["semitones"]),
        n("Add", ["semitones", "f69"], ["pitch"]),
        n("Round", ["pitch"], ["nearest"]),
        n("Clip", ["nearest", "f24", "f96"], ["held"]),
        n("Cast", ["octave"], ["octave_wide"], to=TensorProto.DOUBLE),
        n("Mul", ["octave_wide", "f12"], ["shift"]),
        n("Add", ["held", "shift"], ["shifted"]),
        n("Clip", ["shifted", "f0", "f127"], ["key"]),
        n("Add", ["key", "fifth"], ["above"]),
        n("Clip", ["above", "f0", "f127"], ["key_above"]),
        # brightness: the mean slope over the mean size, halved, plus the tilt
        n("Sub", ["later", "earlier"], ["steps"]),
        n("Abs", ["steps"], ["step_size"]),
        n("ReduceMean", ["step_size"], ["slope"], keepdims=1),
        n("Abs", ["x"], ["size"]),
        n("ReduceMean", ["size"], ["mean_size"], keepdims=1),
        n("Add", ["mean_size", "tiny"], ["safe_size"]),
        n("Div", ["slope", "safe_size"], ["relative"]),
        n("Div", ["relative", "f2"], ["half"]),
        n("Cast", ["tilt"], ["tilt_wide"], to=TensorProto.DOUBLE),
        n("Add", ["half", "tilt_wide"], ["tilted"]),
        n("Clip", ["tilted", "f0", "f1"], ["brightness"]),
        n("Mul", ["brightness", "f4"], ["scaled"]),
        n("Add", ["scaled", "f1"], ["raised"]),
        n("Round", ["raised"], ["stepped"]),
        n("Clip", ["stepped", "f1", "f8"], ["harmonic"]),
        # the event columns
        n("Concat", ["level", "brightness", "harmonic", "fixed_values"], ["param_value"], axis=0),
        n("Identity", ["param_id_c"], ["param_id"]),
        n("Identity", ["param_time_c"], ["param_time"]),
        n("Concat", ["key", "key", "key_above", "key_above"], ["keys"], axis=0),
        n("Cast", ["keys"], ["note_key"], to=TensorProto.INT64),
        n("Identity", ["note_type_c"], ["note_type"]),
        n("Identity", ["note_channel_c"], ["note_channel"]),
        n("Identity", ["note_port_c"], ["note_port_index"]),
        n("Identity", ["note_id_c"], ["note_id"]),
        n("Identity", ["note_time_c"], ["note_time"]),
        n("Identity", ["note_velocity_c"], ["note_velocity"]),
    ]
    value = helper.make_tensor_value_info
    inputs = [
        value("target", TensorProto.FLOAT, [1, 1, FRAMES]),
        value("tilt", TensorProto.FLOAT, [1]),
        value("octave", TensorProto.INT64, [1]),
    ]
    outputs = [
        value("param_id", TensorProto.INT64, [7]), value("param_time", TensorProto.DOUBLE, [7]),
        value("param_value", TensorProto.DOUBLE, [7]),
        value("note_type", TensorProto.INT64, [4]), value("note_key", TensorProto.INT64, [4]),
        value("note_channel", TensorProto.INT64, [4]), value("note_port_index", TensorProto.INT64, [4]),
        value("note_id", TensorProto.INT64, [4]), value("note_time", TensorProto.DOUBLE, [4]),
        value("note_velocity", TensorProto.DOUBLE, [4]),
    ]
    model = helper.make_model(
        helper.make_graph(nodes, "reed_predict", inputs, outputs, initializers),
        opset_imports=[helper.make_opsetid("", 17)], producer_name="sound-match-checks",
    )
    model.ir_version = 8
    onnx.checker.check_model(model)
    return model


def state() -> bytes:
    rows = b"".join(struct.pack("<Id", key, value) for key, value in BASE_STATE.items())
    return b"REED" + struct.pack("<II", 1, len(BASE_STATE)) + rows


def entry(path: Path) -> dict:
    data = path.read_bytes()
    return {"file": path.name, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "bundle"
    out.mkdir(parents=True, exist_ok=True)
    (out / "predict.onnx").write_bytes(graph().SerializeToString(deterministic=True))
    (out / "state.bin").write_bytes(state())
    manifest = {
        "schemaVersion": "2.0",
        "graphs": [{**entry(out / "predict.onnx"), "device": "cpu"}],
        "state": entry(out / "state.bin"),
        "plugin": PLUGIN,
        "inputs": [
            {"name": "target", "kind": "audio", "sampleRate": SAMPLE_RATE},
            {"name": "tilt", "kind": "value", "default": 0.0},
            {"name": "octave", "kind": "value", "default": 0},
        ],
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
