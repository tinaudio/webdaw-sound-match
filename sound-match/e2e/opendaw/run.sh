#!/usr/bin/env bash
# The Sound Match checks under the v2 bundle contract. Each check asserts and exits non-zero.
#   e2e/opendaw/run.sh        the unit checks, then the browser checks on the built studio (headless Chromium)
#   e2e/opendaw/run.sh unit   the unit checks only: no server, no model bundle. This is all CI can run
# The browser checks are local only. They need:
#   sound-match/bundle.sh             the model bundle: the release bundle/bundle.pin names (--build exports one)
#   sound-match/plugin.sh <archive>   the Surge XT 1.3.4 editor bundle, checked against plugin.pin
#   the built studio served with cross-origin isolation (npx turbo build --filter=@opendaw/app-studio, then
#   cd packages/app/studio && npx vite preview --port 8080; STUDIO_URL names another origin, port 8080 to 8089)
# They refuse any other bundle (lib.mjs provenance), and state the bundle's source and the manifest digest they ran.
# The model runs on the GPU (WebGPU) at 20 steps; the WASM path is run once, at CI's 5 steps. Both numbers are set in
# lib.mjs. Every match renders with the plugin's clock pinned (lib.mjs RenderSeed); the 5-step match is scored and not
# judged (lib.mjs JudgedFromSteps): match quality is judged by e2e/headless/run.sh. The first match of each v2-match run leaves a Lance dataset and a folder of samples to listen to; SAMPLES_ZIP
# names a zip that gets every sample of the run, failures included.
# The model's storage is checked apart, on the deployed shape (large files redirected to another origin):
#   e2e/opendaw/pages-shape.sh <tree> <large> https://127.0.0.1:<hop port>
#   node e2e/opendaw/other-origin.mjs <large> <file port> <hop port> <log> &
#   npx wrangler pages dev <tree> --ip 127.0.0.1 --port <port> &
#   STUDIO_URL=http://127.0.0.1:<port> node e2e/opendaw/model-cache.mjs --log <log>
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
what="${1:-all}"
url="${STUDIO_URL:-http://localhost:8080}"
failed=()
untested=()
check() { # check <name> <command...>
  local name="$1"; shift
  echo; echo "=== $name ==="
  "$@" || failed+=("$name")
}
check "host rules unit tests: every rule of contract Part I that needs no runtime, against a made-up bundle" node --test "$here/../../../packages/app/studio/src/sound-match/host.unit.test.mjs"
check "reed unit tests: the made-up second synth's committed bundle against the contract and its digests" node --test "$here/../../reed/reed.test.mjs"
check "bundled sounds: the files against their registry" node --test "$here/../../sounds/sounds.test.mjs"
# skipped without the plugin module (SURGE_MODULE or the editor bundle) or SURGE_BASE_PRESET: listed at the end as not tested
render_log="$(mktemp)"
check "render stage: the plugin under openDAW's bridge" bash -c 'cd "$1" && npx vitest run --config vitest.config.ts src/sound-match/BridgeRender.test.ts 2>&1 | tee "$2"; exit "${PIPESTATUS[0]}"' _ "$here/../../../packages/app/studio" "$render_log"
grep -q 'RENDER STAGE NOT TESTED' "$render_log" && untested+=("$(grep -m1 'RENDER STAGE NOT TESTED' "$render_log")")
rm -f "$render_log"
check "wclap unit tests" bash -c 'cd "$1" && npx vitest run test/wclap' _ "$here/../../../packages/studio/core-wasm"
if [ "$what" != unit ]; then
  check "asset host: the instrument list on an allowed and on a blocked port, no stub" node "$here/asset-host.mjs"
  curl -sfI "$url/" | grep -qi 'cross-origin-opener-policy: same-origin' \
    || { echo "no cross-origin isolated studio on $url" >&2; exit 2; }
  check "start page: a fresh boot lands on /create with the device, the plugin fetched on the first click" node "$here/start-page.mjs"
  rm -rf "$here/out/samples"
  check "a v2 match through the UI, then a file in each audio row, then the two swapped: WebGPU" env SAMPLES_ZIP= node "$here/v2-match.mjs" --two-input
  check "the WASM path: one v2 match at CI's step count, its score written and not judged" env SM_BACKEND=wasm SM_STEPS=5 SAMPLES_ZIP= node "$here/v2-match.mjs"
  check "undo: one step removes the matched device, one redo brings it back" node "$here/undo.mjs"
  check "cancel: the worker is ended, nothing is created, the next match runs" node "$here/cancel.mjs"
  check "worker death: a failure notice, nothing created, the next match runs" node "$here/worker-death.mjs"
  check "roles: the two-file entry equals the dialog's match of the same files, names the roles, swaps them; the dialog's Clear" node "$here/roles.mjs"
  check "bundled sounds: listened to, and a reference and a control sound matched from the menu and from the dialog without a file; an upload beside one" node "$here/sounds.mjs"
  check "no WebGPU: the progress dialog says the model runs on the CPU and can take minutes; with WebGPU it does not" node "$here/no-webgpu.mjs"
  check "preset download: the entry downloads one valid .fxp named after the device, and another match downloads other bytes" node "$here/preset.mjs"
  check "model choice: the chosen model runs, its files are fetched and the other's stay, both quick entries and a reloaded project follow it" node "$here/choice.mjs"
  # the browser's own file chooser needs a display of its own: a virtual X server and a window manager
  if command -v xvfb-run > /dev/null && command -v openbox > /dev/null && command -v xwininfo > /dev/null; then
    check "file chooser: the browser's own comes up after every match, dismissal and cancel, or says why not" "$here/picker.sh"
  else
    echo; echo "=== file chooser: NOT RUN (needs xvfb-run, openbox and xwininfo) ==="
  fi
fi
# every sample of the real matches of this run, failures included, in one zip
if [ "$what" != unit ] && [ -n "${SAMPLES_ZIP:-}" ] && [ -d "$here/out/samples" ]; then
  rm -f "$SAMPLES_ZIP"
  (cd "$here/out/samples" && zip -q -r "$SAMPLES_ZIP" .) && echo "samples: $SAMPLES_ZIP"
fi
echo
if [ ${#untested[@]} -gt 0 ]; then printf '%s\n' "${untested[@]}"; fi
if [ ${#failed[@]} -eq 0 ]; then
  if [ ${#untested[@]} -eq 0 ]; then echo "ALL CHECKS PASSED"; else echo "THE CHECKS THAT RAN PASSED; NOT ALL RAN"; fi
  exit 0
fi
printf 'FAILED: %s\n' "${failed[@]}"; exit 1
