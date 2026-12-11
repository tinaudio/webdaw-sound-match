#!/usr/bin/env bash
# The real-demo model bundle, made by the carve's own export code at the commit in sound-match/carve.pin and published
# as a release of this repository. build, publish and check are local only: they clone the carve and install its
# environment; publish also needs gh logged in with write access here. Needs git, gh, uv, shasum, node.
#   bundle.sh build     check the carve out at the pinned commit and export the Euler bundle from the demo checkpoint
#                       (carve_export, the one step that knows the carve's scripts); writes out/bundle and
#                       out/PROVENANCE.md
#   bundle.sh publish   build, then release out/ under the first free tag sound-match-model-vN and write
#                       bundle.pin. A tag is never reused: a rebuild is the next N
#   bundle.sh check     build, then compare with the release bundle.pin names (fetch.mjs): digests, and where a
#                       graph differs, both graphs' outputs on one fixed input (compare.py)
#   bundle.sh smoke     the release bundle.pin names (fetch.mjs): run its graphs on the fixed input at 5 steps and
#                       hold the outputs to smoke.json, which publish recorded. On the GPU where there is one
# Euler only: it is the one bundle the studio reads (public/sound-match/model). RK4 is read by nothing here.
# CARVE_DIR names the checkout (default sound-match/.carve, git-ignored). CARVE_UV_EXTRA names the torch build
# (default cu128 for cuda, else cpu on Linux, none on macOS). BUNDLE_DEVICE names the export's device (default cuda where there is a GPU).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="$here/out"
pin="$root/sound-match/carve.pin"
carveRepo="$(sed -n 's/^repo=//p' "$pin")"
carveRef="$(sed -n 's/^ref=//p' "$pin")"
carveCommit="$(sed -n 's/^commit=//p' "$pin")"
carve="${CARVE_DIR:-$root/sound-match/.carve}"
repo="$(sed -n 's/^repo=//p' "$here/bundle.pin")"
series=sound-match-model
digest() { shasum -a 256 "$1" | cut -d' ' -f1; }
bytes() { wc -c < "$1" | tr -d ' '; }
gpu() { command -v nvidia-smi > /dev/null && nvidia-smi > /dev/null 2>&1; }
# the runtime of smoke, and of the record it is held to
Runtime="--python 3.12 --with numpy==2.2.6 --with onnxruntime==1.32.0"
RuntimeGpu="--python 3.12 --with numpy==2.2.6 --with onnxruntime-gpu[cuda,cudnn]==1.32.0"

# The one step that knows the carve: one synth-setter-export call, in the carve's checkout, on the checkpoint and its
# statistics, public Hugging Face objects at a pinned revision. It leaves the bundle in $out/bundle and the source
# rows and commands of PROVENANCE.md in $out/source.md. The export code downloads both files into the Hugging Face
# cache; they are then checked by digest there. $1 is the export's device.
Source=hf://khaledtin/surge-browser-comparison@16be86f391829413923322ff9f2185a5bad4d69c/checkpoints/simple-sketch
CheckpointSha256=87a0fcb20f9efbcb56fffc6e3ee6e1c8743c47013c297e33516b472543468c07
StatsSha256=c0c45d75a8b77004b3802c761bc77b5b34e7709a08343b2cf70fee04b7f52a19
# held <hf uri> <sha256>: the file the export code read for that name has that digest
held() {
  local file; file="$(cd "$carve" && uv run --no-sync python -c 'import sys; from synth_setter.utils import local_file; print(local_file(sys.argv[1]))' "$1")"
  [ "$(digest "$file")" = "$2" ] || { echo "$1 is not $2" >&2; exit 1; }
}
carve_export() {
  local device="$1"
  local extra="${CARVE_UV_EXTRA-$([ "$device" = cuda ] && echo cu128 || { [ "$(uname)" = Linux ] && echo cpu; })}"
  (cd "$carve" && uv sync --frozen ${extra:+--extra "$extra"})
  (cd "$carve" && uv run --no-sync synth-setter-export "$Source/model.ckpt" "$Source/stats.npz" "$out/bundle" --solver euler --device "$device")
  held "$Source/model.ckpt" "$CheckpointSha256"
  held "$Source/stats.npz" "$StatsSha256"
  {
    echo "| Checkpoint | SHA-256 \`$CheckpointSha256\`, \`$Source/model.ckpt\` |"
    echo "| Statistics | SHA-256 \`$StatsSha256\`, \`$Source/stats.npz\` |"
    echo "| Device of export | \`$device\` |"
    echo
    echo "Commands, in the export code's checkout at that commit:"
    echo
    echo '```'
    echo "uv sync --frozen${extra:+ --extra $extra}"
    echo "uv run --no-sync synth-setter-export $Source/model.ckpt $Source/stats.npz bundle --solver euler --device $device"
    echo '```'
  } > "$out/source.md"
}

build() {
  if [ ! -d "$carve/.git" ]; then git clone --no-checkout "https://github.com/$carveRepo.git" "$carve"; fi
  git -C "$carve" fetch origin "$carveRef"
  git -C "$carve" merge-base --is-ancestor "$carveCommit" FETCH_HEAD || { echo "$carveRef does not hold $carveCommit" >&2; exit 2; }
  git -C "$carve" checkout --detach "$carveCommit"
  local commit="$carveCommit"
  [ -z "$(git -C "$carve" status --porcelain --untracked-files=no)" ] || { echo "$carve has local changes" >&2; exit 2; }
  rm -rf "$out"
  mkdir -p "$out"
  carve_export "${BUNDLE_DEVICE:-$(gpu && echo cuda || echo cpu)}"
  # the manifest's digests are the files'
  (cd "$carve" && uv run --no-sync python "$here/compare.py" verify "$out/bundle")
  # what smoke holds the bundle to: its outputs on the fixed input, on the CPU
  # shellcheck disable=SC2086
  uv run --no-project $Runtime python "$here/compare.py" record "$out/bundle" "$out/smoke.json"
  {
    echo "# Provenance"
    echo
    echo "The v2 model bundle of the published Sound Match demo, Euler sampler: \`manifest.json\`, \`solve.onnx\`,"
    echo "\`events.onnx\`, \`state.bin\`. Made by \`sound-match/bundle/bundle.sh publish\` of \`$repo\`."
    echo "Licence: GPL-3.0; \`solve.onnx\` embeds PESTO \`mir-1k_g7\` weights (LGPL-3.0)."
    echo
    echo "| File | SHA-256 | Bytes |"
    echo "| --- | --- | --- |"
    for file in manifest.json solve.onnx events.onnx state.bin; do
      echo "| \`$file\` | \`$(digest "$out/bundle/$file")\` | $(bytes "$out/bundle/$file") |"
    done
    echo "| \`smoke.json\` | \`$(digest "$out/smoke.json")\` | $(bytes "$out/smoke.json") |"
    echo
    echo "| Source | Identity |"
    echo "| --- | --- |"
    echo "| Export code | \`$carveRepo\` commit \`$commit\` (on \`$carveRef\`) |"
    cat "$out/source.md"
    echo
    echo "| Tool | Version |"
    echo "| --- | --- |"
    (cd "$carve" && uv run --no-sync python "$here/compare.py" versions)
    echo "| uv | $(uv --version | cut -d' ' -f2) |"
    echo "| git | $(git --version | cut -d' ' -f3) |"
    echo "| platform | $(uname -srm) |"
  } > "$out/PROVENANCE.md"
  rm "$out/source.md"
  cat "$out/PROVENANCE.md"
}

publish() {
  build
  local number=1
  # a tag is taken when a release or a bare tag has it
  while gh api "repos/$repo/git/ref/tags/$series-v$number" --silent 2>/dev/null \
    || gh release view "$series-v$number" --repo "$repo" > /dev/null 2>&1; do
    number=$((number + 1))
  done
  local tag="$series-v$number"
  local sha256; sha256="$(digest "$out/bundle/manifest.json")"
  {
    echo "The model bundle the Sound Match e2e checks load: the published demo's weights in the v2 contract, Euler"
    echo "sampler. Fetched and verified by \`sound-match/bundle/fetch.mjs\`. \`manifest.json\` SHA-256 \`$sha256\`."
    echo
    sed '1,2d' "$out/PROVENANCE.md"
  } > "$out/notes.md"
  # no --clobber anywhere: an existing tag fails the command
  gh release create "$tag" --repo "$repo" --title "Model bundle" --notes-file "$out/notes.md" --latest=false \
    "$out/bundle/manifest.json" "$out/bundle/solve.onnx" "$out/bundle/events.onnx" "$out/bundle/state.bin" "$out/smoke.json" "$out/PROVENANCE.md"
  sed -i.bak -e "s/^tag=.*/tag=$tag/" -e "s/^manifestSha256=.*/manifestSha256=$sha256/" \
    -e "s/^smokeSha256=.*/smokeSha256=$(digest "$out/smoke.json")/" "$here/bundle.pin"
  rm -f "$here/bundle.pin.bak"
  echo "$tag: manifest $sha256; commit sound-match/bundle/bundle.pin"
}

check() {
  local published; published="$(node "$here/fetch.mjs")"
  build
  (cd "$carve" && uv run --no-sync python "$here/compare.py" compare "$published" "$out/bundle")
}

# SMOKE_DEVICE: cuda or cpu (default cuda where there is a GPU)
smoke() {
  local published; published="$(node "$here/fetch.mjs")"
  local device="${SMOKE_DEVICE:-$(gpu && echo cuda || echo cpu)}"
  local runtime="$Runtime"
  if [ "$device" = cuda ]; then runtime="$RuntimeGpu"; fi
  # shellcheck disable=SC2086
  uv run --no-project $runtime python "$here/compare.py" smoke "$published" "$published/smoke.json" "$device"
}

case "${1:-}" in
  build) build ;;
  smoke) smoke ;;
  publish) publish ;;
  check) check ;;
  *) sed -n '2,16p' "$0" >&2; exit 2 ;;
esac
