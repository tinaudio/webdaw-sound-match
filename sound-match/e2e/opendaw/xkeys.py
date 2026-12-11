#!/usr/bin/env python3
"""Keys for the window that has the X focus, sent through XTest: what drives the browser's own file chooser.

xkeys.py type <text> | key [<Modifier>+]<keysym name>, e.g. key Alt+o
"""
import ctypes, sys, time
x11 = ctypes.CDLL("libX11.so.6"); xtst = ctypes.CDLL("libXtst.so.6")
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x11.XKeycodeToKeysym.argtypes = [ctypes.c_void_p, ctypes.c_ubyte, ctypes.c_int]
x11.XKeycodeToKeysym.restype = ctypes.c_ulong
xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
x11.XFlush.argtypes = [ctypes.c_void_p]; x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
display = x11.XOpenDisplay(None)
if not display: sys.exit("no X display")
NAMES = {"/": "slash", ".": "period", "-": "minus", " ": "space", "_": "underscore"}
shift = x11.XKeysymToKeycode(display, x11.XStringToKeysym(b"Shift_L"))
def press(name, modifiers=()):
    keysym = x11.XStringToKeysym(name.encode())
    code = x11.XKeysymToKeycode(display, keysym)
    if not code: sys.exit(f"no key for {name}")
    held = list(modifiers)
    if x11.XKeycodeToKeysym(display, code, 0) != keysym: held.append(shift)
    for key in held: xtst.XTestFakeKeyEvent(display, key, 1, 0)
    xtst.XTestFakeKeyEvent(display, code, 1, 0); xtst.XTestFakeKeyEvent(display, code, 0, 0)
    for key in reversed(held): xtst.XTestFakeKeyEvent(display, key, 0, 0)
    x11.XSync(display, 0); time.sleep(0.02)
if sys.argv[1] == "type":
    for char in sys.argv[2]: press(NAMES.get(char, char))
elif sys.argv[1] == "key":
    *modifiers, name = sys.argv[2].split("+")
    press(name, [x11.XKeysymToKeycode(display, x11.XStringToKeysym(f"{modifier}_L".encode())) for modifier in modifiers])
else:
    sys.exit(__doc__)
