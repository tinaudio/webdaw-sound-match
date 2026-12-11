#!/usr/bin/env bash
# The carve's parity matrix (scripts/parity_matrix.py) against this checkout, on a bundle sound-match/bundle.sh --build exported.
# Writes out/parity/matrix/matrix.md, every render as a sample folder, out/parity/packed/samples.lance and
# out/parity/samples.zip. Local only: it needs the export code's checkout and environment; also node and npm. Usage: e2e/opendaw/parity.sh
# The matrix runs on the CPU: its records and tolerances are CPU ones. CARVE_PARITY_DEVICE=cuda moves the torch legs
# to the GPU (the carve's environment must then be synced with --extra cu128).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
out="$here/out"
carveRepo="$(sed -n 's/^repo=//p' "$root/sound-match/carve.pin")"
carve="${CARVE_DIR:-$root/sound-match/.carve}"
provenance="$root/packages/app/studio/public/sound-match/model/PROVENANCE.json"
# The step counts of the run, set here and nowhere else. The demo's records exist at 20 and 200; 200 takes the torch
# legs past ten minutes on a busy CPU. PARITY_STEPS=20,200 runs both.
ParitySteps="${PARITY_STEPS:-20}"

# The demo's own records: made in a browser on the demo's v1 graphs, so the carve's code cannot make them. They are
# kept in demo-records/ and checked by digest. <file> <sha256>
DemoRecords=(
  "parity-records.json 3954fcdb5cbc91362c3a2b73226600910fb9189cb4b894cc33d4fe0ed8450e74"
  "reference-expected-20.json caf4006d7f83167ca7ea7dd43bc0fd423748d828a46b5eee14f201ea1bcd1d19"
)

commit="$(sed -n 's/.*"carveCommit": "\([0-9a-f]*\)".*/\1/p' "$provenance" 2>/dev/null)"
[ -n "$commit" ] || { echo "no model bundle exported here: run sound-match/bundle.sh --build first" >&2; exit 2; }
[ "$(git -C "$carve" rev-parse HEAD)" = "$commit" ] || { echo "$carve is not at $commit, the commit of the model bundle" >&2; exit 2; }
manifest="$(sed -n 's/^  "manifestSha256": "\(.*\)",$/\1/p' "$provenance")"
[ "$(shasum -a 256 "$carve/local/demo/bundle-euler/manifest.json" | cut -d' ' -f1)" = "$manifest" ] \
  || { echo "the carve's bundle is not the one bundle.sh installed" >&2; exit 2; }
echo "carve: $carveRepo at $commit, manifest $manifest"
[ -f "$carve/scripts/parity_matrix.py" ] || { echo "the carve at $commit has no scripts/parity_matrix.py: parity NOT run" >&2; exit 2; }
(cd "$carve" && make wclap-bridge wclap-module)
# the tree parity_matrix.py reads through --daw: this checkout's sound, published record and noise generator, and
# the demo's records
stage="$out/parity/daw"
rm -rf "$out/parity"
mkdir -p "$stage/sound-match/e2e/opendaw" "$stage/packages/app/studio/public/sound-match/fdn"
cp "$here/reference.wav" "$here/reference-expected.json" "$stage/sound-match/e2e/opendaw/"
# parity_matrix.py reads the generator at fdn/noise.mjs in the tree it is given
cp "$root/packages/app/studio/public/sound-match/noise.mjs" "$stage/packages/app/studio/public/sound-match/fdn/"
for record in "${DemoRecords[@]}"; do
  read -r file sha256 <<< "$record"
  cp "$here/demo-records/$file" "$stage/sound-match/e2e/opendaw/$file"
  echo "$sha256  $stage/sound-match/e2e/opendaw/$file" | shasum -a 256 --check
done
python=(uv run --project "$carve" --no-sync python)
code=0
(cd "$carve" && "${python[@]}" "$here/samples.py" parity --carve "$carve" --daw "$stage" --out "$out/parity" \
  --steps "$ParitySteps" --device "${CARVE_PARITY_DEVICE:-cpu}") || code=$?
"${python[@]}" "$here/samples.py" pack "$out/parity/samples" --reference "$here/reference.wav" --out "$out/parity/packed" \
  --zip "$out/parity/samples.zip" --with "$provenance" "$out/parity/matrix/matrix.md" "$out/parity/matrix/matrix.json" || code=$?
exit "$code"
