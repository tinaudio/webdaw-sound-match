#!/usr/bin/env bash
# Move the export code's pin to another commit of its repository, and say what must be published again.
#   sound-match/bundle/repin.sh <commit> [<branch that holds it, default main>]
# 1. writes the commit and branch into sound-match/carve.pin and into every bundle/models/*.pin (exportCommit,
#    exportBranch, source): these are all the places the commit is named
# 2. exports the demo bundle and every other model's bundle from that commit, each from the checkpoint its pin names
# 3. compares each with the release its pin names: every file's digest and, where a graph differs, both graphs'
#    outputs on the fixed input (compare.py, bundle.sh check's limit)
# 4. prints, per model, "identical" (its release and pin stand) or "differs" with the command that publishes it again
# Nothing is published and no release is touched. Local only: it needs what bundle.sh build needs. BUNDLE_DEVICE names
# the export's device, as for bundle.sh; a bundle is compared fairly only on the device its release was exported on,
# which the release's PROVENANCE.md states.
# Exit code 0: every bundle identical. 3: at least one differs within the limit. 1: an export or a comparison failed.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
[ $# -ge 1 ] && [[ "$1" =~ ^[0-9a-f]{40}$ ]] || { sed -n '2,13p' "$0" >&2; exit 2; }
commit="$1"
ref="${2:-main}"
carve="${CARVE_DIR:-$root/sound-match/.carve}"
gpu() { command -v nvidia-smi > /dev/null && nvidia-smi > /dev/null 2>&1; }
device="${BUNDLE_DEVICE:-$(gpu && echo cuda || echo cpu)}"

sed -i.bak -e "s/^ref=.*/ref=$ref/" -e "s/^commit=.*/commit=$commit/" "$root/sound-match/carve.pin"
rm -f "$root/sound-match/carve.pin.bak"
for pin in "$here"/models/*.pin; do
  sed -i.bak -e "s/^exportBranch=.*/exportBranch=$ref/" -e "s/^exportCommit=.*/exportCommit=$commit/" \
    -e "s|^source=\([^ ]*\) .*, checkpoint \(.*\)$|source=\1 $ref at $commit, checkpoint \2|" "$pin"
  rm -f "$pin.bak"
done

# verdict <name> <status of the comparison> <its output> <how to publish>
summary=()
code=0
verdict() {
  if [ "$2" -ne 0 ]; then summary+=("$1: FAILED, see the output above"); code=1
  elif grep -q '^bit-exact$' <<< "$3"; then summary+=("$1: identical; its release and pin stand")
  else summary+=("$1: differs, outputs within the limit; publish it again: $4"); [ "$code" -ne 0 ] || code=3
  fi
}

echo "=== demo ==="
log="$(BUNDLE_DEVICE="$device" "$here/bundle.sh" check 2>&1)"; status=$?
echo "$log" | tail -n 25
verdict demo "$status" "$log" "sound-match/bundle/bundle.sh publish"

for pin in "$here"/models/*.pin; do
  model="$(basename "$pin" .pin)"
  value() { sed -n "s/^$1=//p" "$pin"; }
  echo "=== $model ==="
  built="$here/out/repin/$model"
  rm -rf "$built"
  mkdir -p "$(dirname "$built")"
  log="$(
    set -e
    released="$(node "$here/fetch.mjs" --pin "$pin")"
    (cd "$carve" && uv run --no-sync synth-setter-export "$(value checkpointUri)" "$(value statisticsUri)" "$built" --solver euler --device "$device") >&2
    (cd "$carve" && uv run --no-sync python "$here/compare.py" compare "$released" "$built")
  )"; status=$?
  echo "$log" | grep -v '^events\.onnx:'
  verdict "$model" "$status" "$log" \
    "set manifestSha256 in bundle/models/$model.pin to $(shasum -a 256 "$built/manifest.json" 2>/dev/null | cut -d' ' -f1), empty its tag, then sound-match/bundle/publish-model.sh $model $built"
done

echo
echo "carve.pin and the model pins name $commit on $ref ($device export):"
printf '  %s\n' "${summary[@]}"
exit "$code"
