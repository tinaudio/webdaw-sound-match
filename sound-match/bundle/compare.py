"""What bundle.sh needs from Python, run in the export code's environment.

verify <bundle>              every file has the length and SHA-256 its manifest names
versions                     the export tools, as rows of a Markdown table
compare <published> <built>  digests; where a graph's bytes differ, the outputs of both on one fixed input
record <bundle> <file>       the outputs on the fixed input, on the CPU, as JSON
smoke <bundle> <file> [cuda] the outputs on the fixed input, held to such a record

record and smoke need numpy and onnxruntime only.
"""

import hashlib
import json
import os
import platform
import sys
from importlib.metadata import version
from pathlib import Path

# Largest difference allowed between two exports' outputs on the fixed input. `state` is float32 in [0, 1] scale;
# event values are float64 computed from it.
TOLERANCE = 1e-5
SEED = 0
# Values of the fixed input that are not the manifest's defaults: a short solve, the comparison is between two
# exports, not of sound. COMPARE_STEPS overrides the step count.
VALUES = {"steps": int(os.environ.get("COMPARE_STEPS", "5"))}
# no more threads than cores: the runtime's threads spin while they wait
THREADS = min(4, os.cpu_count() or 1)
# Largest difference allowed between a run and the record, which is made on the CPU. Outputs span about [-1, 1].
# cuda: measured on sound-match-model-v2, two CUDA runs of one input differ by up to 1.1e-3 and a CUDA run differs
# from the CPU's by up to 1.4e-3, on noise and on a tone alike; the CPU repeats itself exactly.
SMOKE_TOLERANCE = {"cpu": 1e-4, "cuda": 1e-2}


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def entries(bundle: Path) -> list[dict]:
    manifest = json.loads((bundle / "manifest.json").read_text())
    return [*manifest["graphs"], manifest["state"]]


def verify(bundle: Path) -> None:
    for entry in entries(bundle):
        file = bundle / entry["file"]
        if file.stat().st_size != entry["bytes"] or digest(file) != entry["sha256"]:
            sys.exit(f"{file}: not the file the manifest names")


def versions() -> None:
    print(f"| python | {platform.python_version()} |")
    for package in ("synth-setter", "torch", "onnx", "onnxscript", "onnxruntime", "numpy"):
        print(f"| {package} | {version(package)} |")


def outputs(bundle: Path, device: str = "cpu") -> dict:
    """Run the graphs in order on the fixed input, binding by name as the host does."""
    import numpy as np
    import onnxruntime as ort

    types = {"tensor(float)": np.float32, "tensor(int64)": np.int64, "tensor(double)": np.float64}
    manifest = json.loads((bundle / "manifest.json").read_text())
    rows = {row["name"]: row for row in manifest["inputs"]}
    random = np.random.default_rng(SEED)
    options = ort.SessionOptions()
    options.intra_op_num_threads = THREADS
    providers = ["CPUExecutionProvider"]
    if device == "cuda":
        ort.preload_dlls()
        providers.insert(0, "CUDAExecutionProvider")
    env, result = {}, {}
    for index, graph in enumerate(manifest["graphs"]):
        # a graph the manifest keeps on the CPU stays there
        used = providers if graph["device"] == "any" else providers[-1:]
        session = ort.InferenceSession(str(bundle / graph["file"]), options, providers=used)
        if session.get_providers()[0] != used[0]:
            sys.exit(f"{graph['file']}: {used[0]} is not available")
        if index == 0:
            for given in session.get_inputs():
                kind = rows[given.name]["kind"]
                if kind == "value":
                    env[given.name] = np.full(given.shape, VALUES.get(given.name, rows[given.name]["default"]), types[given.type])
                else:
                    scale = 0.1 if kind == "audio" else 1.0
                    env[given.name] = (scale * random.standard_normal(given.shape)).astype(types[given.type])
        names = [given.name for given in session.get_outputs()]
        env = dict(zip(names, session.run(names, {given.name: env[given.name] for given in session.get_inputs()})))
        result.update({f"{graph['file']}:{name}": value for name, value in env.items()})
    return result


def compare(published: Path, built: Path) -> None:
    import numpy as np

    same = digest(published / "manifest.json") == digest(built / "manifest.json")
    print(f"manifest.json: {'same bytes' if same else 'differs'}")
    differing = []
    for old, new in zip(entries(published), entries(built), strict=True):
        equal = old["sha256"] == new["sha256"]
        print(f"{old['file']}: {'same bytes' if equal else f'differs ({old["bytes"]} and {new["bytes"]} bytes)'}")
        if not equal:
            differing.append(old["file"])
    if not differing:
        if not same:
            sys.exit("manifest.json differs though every file it names is the same")
        print("bit-exact")
        return
    if "state.bin" in differing:
        sys.exit("state.bin differs: not an export difference")
    verify(published)
    verify(built)
    old, new = outputs(published), outputs(built)
    worst = 0.0
    for name in old:
        if old[name].shape != new[name].shape or old[name].dtype != new[name].dtype:
            sys.exit(f"{name}: shape or type differs")
        gap = float(np.max(np.abs(old[name].astype(np.float64) - new[name].astype(np.float64)), initial=0.0))
        worst = max(worst, gap)
        print(f"{name}: max |difference| {gap:.3e}")
    if worst > TOLERANCE:
        sys.exit(f"outputs differ by {worst:.3e}, over the tolerance {TOLERANCE:.0e}")
    print(f"not bit-exact; outputs agree within {TOLERANCE:.0e} on the fixed input (seed {SEED}, {VALUES})")


def record(bundle: Path, file: Path) -> None:
    verify(bundle)
    values = {name: value.tolist() for name, value in outputs(bundle).items()}
    file.write_text(json.dumps({"seed": SEED, "values": VALUES, "outputs": values}, indent=1) + "\n")


def smoke(bundle: Path, file: Path, device: Path = Path("cpu")) -> None:
    import time

    import numpy as np

    verify(bundle)
    expected = json.loads(file.read_text())
    if expected["seed"] != SEED or expected["values"] != VALUES:
        sys.exit(f"{file} was recorded on another input: {expected['seed']}, {expected['values']}")
    tolerance = SMOKE_TOLERANCE[str(device)]
    started = time.perf_counter()
    got = outputs(bundle, str(device))
    seconds = time.perf_counter() - started
    if got.keys() != expected["outputs"].keys():
        sys.exit("the graphs' outputs are not the record's")
    worst = 0.0
    for name, value in got.items():
        wanted = np.asarray(expected["outputs"][name])
        if wanted.shape != value.shape:
            sys.exit(f"{name}: shape {value.shape}, recorded {wanted.shape}")
        if np.issubdtype(value.dtype, np.integer):
            if not np.array_equal(value, wanted):
                sys.exit(f"{name}: not the recorded integers")
            continue
        gap = float(np.max(np.abs(value.astype(np.float64) - wanted), initial=0.0))
        if not gap <= tolerance:
            sys.exit(f"{name}: differs from the record by {gap:.3e}, over the tolerance {tolerance:.0e}")
        worst = max(worst, gap)
    print(f"smoke passed on {device}: {len(got)} outputs, {VALUES['steps']} steps, max |difference| {worst:.3e} "
          f"(tolerance {tolerance:.0e}), {seconds:.1f} s")


if __name__ == "__main__":
    command, *paths = sys.argv[1:]
    {"verify": verify, "versions": versions, "compare": compare, "record": record, "smoke": smoke}[command](*map(Path, paths))
