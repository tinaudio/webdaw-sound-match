"""Write second.wav, the second sound of the two-input check: 1.5 s, mono, 16-bit, 44.1 kHz.

A decaying 330 Hz tone with two overtones. It is a made-up signal, not a recording: the check only needs a sound
that is not reference.wav. Usage: python3 make-second-wav.py [second.wav]
"""

import math
import struct
import sys

RATE = 44100
FRAMES = int(RATE * 1.5)


def sample(index: int) -> int:
    time = index / RATE
    tone = math.sin(2 * math.pi * 330 * time) + 0.5 * math.sin(2 * math.pi * 660 * time) + 0.25 * math.sin(2 * math.pi * 1320 * time)
    return int(32767 * 0.6 * math.exp(-3 * index / FRAMES) * tone / 1.75)


data = struct.pack(f"<{FRAMES}h", *(sample(index) for index in range(FRAMES)))
header = b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, RATE, RATE * 2, 2, 16)
with open(sys.argv[1] if len(sys.argv) > 1 else "second.wav", "wb") as file:
    file.write(header + b"data" + struct.pack("<I", len(data)) + data)
