"""The declared sounds that are formulas (samples.json), the WAV files of the run, and its metrics. numpy only."""

import hashlib
import json
import struct
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
DECLARATION = json.loads((HERE / "samples.json").read_text())
RATE = DECLARATION["clip"]["sampleRate"]
FRAMES = DECLARATION["clip"]["frames"]


def _line(t, points):
    """Piecewise-linear envelope through (seconds, level) points, 0 after the last."""
    times, levels = zip(*points)
    return np.interp(t, times, levels, left=levels[0], right=0.0)


def formula(name):
    """One declared formula sound as float32 (2, FRAMES)."""
    t = np.arange(FRAMES, dtype=np.float64) / RATE
    if name == "sine-220":
        mono = 0.5 * np.sin(2 * np.pi * 220 * t) * _line(t, [(0, 0), (0.010, 1), (2.0, 1), (2.5, 0)])
    elif name == "saw-110-sweep":
        cutoff = 200 * 40 ** (t / 3)
        partials = sum(
            np.sin(2 * np.pi * 110 * k * t) / k / (1 + (110 * k / cutoff) ** 4) for k in range(1, 41)
        )
        mono = 0.4 * (2 / np.pi) * partials * _line(t, [(0, 0), (0.005, 1), (3.0, 1), (3.2, 0)])
    elif name == "noise-burst":
        draws = np.random.default_rng(6001).standard_normal((2, FRAMES))
        return np.clip(0.5 * draws * np.exp(-t / 0.15), -1, 1).astype(np.float32)
    elif name == "fm-bell-660":
        s = np.maximum(t - 0.25, 0)
        tone = 0.5 * np.sin(2 * np.pi * 660 * s + 5 * np.exp(-s / 0.5) * np.sin(2 * np.pi * 924 * s))
        mono = np.where(t >= 0.25, tone * np.exp(-s / 0.8), 0.0)
    else:
        raise KeyError(name)
    return np.stack([mono, mono]).astype(np.float32)


def chromium_pcm16(pcm):
    """int16 (frames, 2) to the float32 (2, frames) Chromium's decodeAudioData gives: negative / 32768, positive / 32767."""
    scale = np.where(pcm < 0, np.float32(1 / 32768), np.float32(1 / 32767))
    return np.ascontiguousarray((pcm.astype(np.float32) * scale).T)


def write_float_wav(path, audio):
    """float32 (channels, frames) as a WAVE_FORMAT_IEEE_FLOAT file with a 44-byte header."""
    data = np.ascontiguousarray(audio.T, dtype="<f4").tobytes()
    channels = audio.shape[0]
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + len(data), b"WAVE", b"fmt ", 16, 3, channels, RATE,
        RATE * channels * 4, channels * 4, 32, b"data", len(data),
    )
    Path(path).write_bytes(header + data)


def read_wav(path):
    """A 44-byte-header PCM16 or float32 WAV as (format, int16 or float32 (frames, channels))."""
    raw = Path(path).read_bytes()
    fmt, channels, rate, bits = struct.unpack_from("<HHI6xH", raw, 20)
    if raw[36:40] != b"data" or rate != RATE:
        raise ValueError(f"{path}: not a plain {RATE} Hz WAV with a 44-byte header")
    dtype = {(1, 16): "<i2", (3, 32): "<f4"}[fmt, bits]
    return fmt, np.frombuffer(raw, dtype=dtype, offset=44).reshape(-1, channels)


def write_pcm16_wav(path, audio):
    """float32 (2, frames) as 16-bit PCM for listening; returns how many samples had to be clipped."""
    clipped = int((np.abs(audio) > 1).sum())
    pcm = np.round(np.clip(audio, -1, 1) * 32767).astype("<i2").T.tobytes()
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + len(pcm), b"WAVE", b"fmt ", 16, 1, 2, RATE, RATE * 4, 4, 16, b"data", len(pcm)
    )
    Path(path).write_bytes(header + pcm)
    return clipped


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def band_profile(mono):
    """Third-octave band levels in dB relative to the loudest, floored at -60: the carve's parity_matrix.band_profile."""
    spectrum = np.abs(np.fft.rfft(mono * np.hanning(len(mono)))) ** 2
    freqs = np.fft.rfftfreq(len(mono), 1 / RATE)
    edges = 50 * 2 ** (np.arange(25) / 3)
    energy = np.array([spectrum[(freqs >= lo) & (freqs < hi)].sum() for lo, hi in zip(edges, edges[1:])])
    level = 10 * np.log10(energy + 1e-12)
    return np.maximum(level - level.max(), -60)


def profile_distance(a, b):
    """Mean absolute band profile difference in dB of two (2, frames) clips, on their channel means."""
    return float(np.abs(band_profile(a.mean(axis=0)) - band_profile(b.mean(axis=0))).mean())


def rms(audio):
    return float(np.sqrt(np.mean(audio.mean(axis=0).astype(np.float64) ** 2)))
