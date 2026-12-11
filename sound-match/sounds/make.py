"""The bundled sounds of Sound Match: every one is synthesised here, from nothing but the numbers in this file.

make.py            write the sounds beside the registry and their SHA-256 and length into it
make.py --check    exit 1 unless the files on disk are the ones this script writes and the registry names

The registry is packages/app/studio/public/sound-match/sounds.json; a row's `file` names the function below that makes
it. Mono, 16 bit, 44.1 kHz, three seconds. No sample, recording or preset of anyone else's is read: the sounds are
sums of sine partials (band-limited, so nothing aliases), and the licence of the files is the repository's.
Needs numpy only; the digests in the registry are those of numpy 2.2.6 on x86-64 Linux.
"""

import hashlib
import json
import sys
import wave
from pathlib import Path

import numpy as np

RATE = 44100
SECONDS = 3.0
PEAK = 0.7
# partials stop below this: nothing reaches the Nyquist frequency
CEILING = 18000.0
HERE = Path(__file__).resolve().parent
SITE = HERE.parent.parent / "packages" / "app" / "studio" / "public" / "sound-match"
REGISTRY = SITE / "sounds.json"

TIME = np.arange(int(RATE * SECONDS)) / RATE


def phase(frequency: np.ndarray) -> np.ndarray:
    return 2 * np.pi * np.cumsum(frequency) / RATE


def steady(hertz: float) -> np.ndarray:
    return np.full(TIME.shape, hertz)


def envelope(attack: float, release_at: float, release: float) -> np.ndarray:
    """0 to 1 over `attack` seconds, held, then to 0 over `release` seconds from `release_at`."""
    rise = np.clip(TIME / attack, 0, 1)
    fall = np.clip(1 - (TIME - release_at) / release, 0, 1)
    return np.sin(rise * np.pi / 2) ** 2 * np.sin(fall * np.pi / 2) ** 2


def partials(frequency: np.ndarray, level, count: int, ratio=lambda k: k) -> np.ndarray:
    """Sum of `count` sine partials on `frequency`; `level(k, hertz)` is partial k's amplitude over time."""
    base = phase(frequency)
    out = np.zeros(TIME.shape)
    for k in range(1, count + 1):
        hertz = frequency * ratio(k)
        if np.max(hertz) >= CEILING:
            break
        out += level(k, hertz) * np.sin(ratio(k) * base)
    return out


def bright_saw() -> np.ndarray:
    """A sustained sawtooth on A3, with a quieter second voice 8 cents above it."""
    voices = [gain * partials(steady(220.0 * 2 ** (cents / 1200)), lambda k, _: 1 / k, 80) for cents, gain in ((0, 1.0), (8, 0.35))]
    return sum(voices) * envelope(0.01, 2.4, 0.4)


def soft_pad() -> np.ndarray:
    """A dark tone on C4 that fades in over a second and out again: twelve partials falling as 1/k^2."""
    return partials(steady(261.63), lambda k, _: 1 / k ** 2, 12) * envelope(1.0, 2.0, 0.9)


def pluck() -> np.ndarray:
    """A plucked string on G3: every partial starts at once and the higher ones die sooner."""
    return partials(steady(196.0), lambda k, _: np.exp(-TIME * (1.2 + 0.9 * k)) / k, 60) * envelope(0.002, 2.6, 0.3)


def bell() -> np.ndarray:
    """A bell on A4: five partials that are not whole multiples, each with its own decay."""
    ratios = {1: 1.0, 2: 2.76, 3: 5.40, 4: 8.93, 5: 13.34}
    decays = {1: 1.0, 2: 1.6, 3: 2.4, 4: 3.4, 5: 4.6}
    return partials(steady(440.0), lambda k, _: np.exp(-TIME * decays[k]) / k ** 0.7, 5, lambda k: ratios[k]) * envelope(0.002, 2.6, 0.3)


def rising_line() -> np.ndarray:
    """One note that glides up two octaves, A2 to A4, at a steady loudness."""
    glide = np.clip(TIME / 2.4, 0, 1)
    return partials(110.0 * 4 ** glide, lambda k, _: 1 / k, 16) * envelope(0.02, 2.5, 0.3)


def swell() -> np.ndarray:
    """One held note on A3 that swells from nothing to full and back, brightening as it grows."""
    level = np.sin(np.clip(TIME / 2.8, 0, 1) * np.pi) ** 2
    return partials(steady(220.0), lambda k, _: level ** (1 + 0.35 * (k - 1)) / k, 30)


def rhythm() -> np.ndarray:
    """Short notes on E4 in a long-short-short pattern, hollow in tone (odd partials)."""
    gate = np.zeros(TIME.shape)
    beat = 0.2
    for start, length in ((0, 2), (2, 1), (3, 1), (4, 2), (6, 1), (7, 1), (8, 2), (10, 1), (11, 1), (12, 1)):
        since = TIME - start * beat
        held = length * beat * 0.7
        gate += np.where(since >= 0, np.clip(since / 0.004, 0, 1) * np.exp(-np.clip(since - held, 0, None) / 0.03), 0)
    return partials(steady(329.63), lambda k, _: (k % 2) / k, 40) * gate


def voice() -> np.ndarray:
    """A sung-like tone: a pulse train on about D3 with vibrato, shaped by three vowel resonances that move from "ah" to "oo"."""
    morph = np.clip((TIME - 0.8) / 1.4, 0, 1)
    formants = [(730 + (300 - 730) * morph, 90), (1090 + (870 - 1090) * morph, 110), (2440 + (2240 - 2440) * morph, 170)]
    gains = (1.0, 0.5, 0.25)
    frequency = 147.0 * (1 - 0.05 * np.clip(TIME / SECONDS, 0, 1)) * (1 + 0.012 * np.sin(2 * np.pi * 5.5 * TIME) * np.clip(TIME / 0.6, 0, 1))

    def level(k: int, hertz: np.ndarray) -> np.ndarray:
        shaped = sum(gain / (1 + ((hertz - centre) / width) ** 2) for (centre, width), gain in zip(formants, gains))
        return shaped / k ** 0.5

    return partials(frequency, level, 100) * envelope(0.12, 2.3, 0.6)


def samples(make) -> bytes:
    sound = make()
    scaled = np.round(sound / np.max(np.abs(sound)) * PEAK * 32767).astype("<i2")
    return scaled.tobytes()


def wav(path: Path, data: bytes) -> None:
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(RATE)
        file.writeframes(data)


def main(check: bool) -> int:
    rows = json.loads(REGISTRY.read_text())
    wrong = []
    for row in rows:
        path = SITE / row["file"]
        make = globals()[path.stem.replace("-", "_")]
        if check:
            scratch = HERE / ".check.wav"
            wav(scratch, samples(make))
            made = hashlib.sha256(scratch.read_bytes()).hexdigest()
            scratch.unlink()
            held = hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else "missing"
            if not made == held == row["sha256"]:
                wrong.append(f"{row['file']}: made {made[:12]}, on disk {held[:12]}, registry {row['sha256'][:12]}")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            wav(path, samples(make))
            row["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
            row["bytes"] = path.stat().st_size
            row["made"] = " ".join(make.__doc__.split())
    if check:
        print("\n".join(wrong) if wrong else f"{len(rows)} sounds are the ones make.py writes")
        return 1 if wrong else 0
    REGISTRY.write_text(json.dumps(rows, indent=2) + "\n")
    for row in rows:
        print(f"{row['file']}  {row['bytes']} bytes  {row['sha256']}")
    return 0


if __name__ == "__main__":
    sys.exit(main("--check" in sys.argv[1:]))
