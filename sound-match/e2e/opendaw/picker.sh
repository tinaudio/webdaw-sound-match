#!/usr/bin/env bash
# picker.mjs on a display of its own: a virtual X server and a window manager, so the browser's file chooser is a
# real window that takes keys. Needs xvfb-run, openbox, xwininfo, python3 with libX11 and libXtst.
#   STUDIO_URL=http://127.0.0.1:<port> e2e/opendaw/picker.sh [check.mjs]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
exec xvfb-run -a -s "-screen 0 1680x1140x24" bash -c 'openbox >/dev/null 2>&1 & wm=$!; trap "kill $wm" EXIT; sleep 1; node "$@"' _ "$here/${1:-picker.mjs}"
