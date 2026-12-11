#!/usr/bin/env bash
# Publish a model bundle that already exists as a release of this repository, and pin it.
#   sound-match/bundle/publish-model.sh <modelId> <bundle directory>
# The model is a row of the registry with a pin, bundle/models/<modelId>.pin, which states the bundle's manifest
# SHA-256 and what it was made from (checkpoint and statistics with their SHA-256, the export repository, branch
# and commit).
# The directory must hold exactly that manifest and the files it names. The release gets the first free tag
# sound-match-model-<model-id>-vN (a tag is never reused, nothing is overwritten) and carries the bundle's files,
# smoke.json (its outputs on the fixed input on the CPU, compare.py record) and PROVENANCE.md; the pin gets the tag and
# smoke.json's SHA-256. Afterwards `node bundle/fetch.mjs --pin bundle/models/<modelId>.pin` downloads and verifies it.
# A release makes the bundle's weights public wherever the repository is, so the checkpoint and its statistics must
# already be public: both URIs must be Hugging Face ones that answer without credentials. Needs gh, curl, uv,
# shasum, node.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ $# -eq 2 ] && [ -f "$2/manifest.json" ] || { sed -n '2,13p' "$0" >&2; exit 2; }
model="$1"
bundle="$(cd "$2" && pwd)"
pin="$here/models/$model.pin"
[ -f "$pin" ] || { echo "no pin for $model: $pin" >&2; exit 2; }
value() { sed -n "s/^$1=//p" "$pin"; }
digest() { shasum -a 256 "$1" | cut -d' ' -f1; }
bytes() { wc -c < "$1" | tr -d ' '; }
repo="$(value repo)"
[ -z "$(value tag)" ] || { echo "$model is already published as $(value tag): a new release needs the tag line emptied on purpose" >&2; exit 2; }
for key in manifestSha256 checkpointUri checkpointSha256 statisticsUri statisticsSha256 exportRepo exportBranch exportCommit; do
  [ -n "$(value "$key")" ] || { echo "$pin has no $key" >&2; exit 2; }
done
# hf://<owner>/<name>@<revision>/<path> is https://huggingface.co/<owner>/<name>/resolve/<revision>/<path>
for key in checkpointUri statisticsUri; do
  uri="$(value "$key")"
  case "$uri" in hf://*@*/*) ;; *) echo "$key is not a Hugging Face URI at a revision: nothing is published" >&2; exit 1 ;; esac
  rest="${uri#hf://}"
  url="https://huggingface.co/${rest%%@*}/resolve/${rest#*@}"
  curl --fail --silent --location --head --output /dev/null "$url" || { echo "$uri is not readable without credentials: nothing is published" >&2; exit 1; }
done
[ "$(digest "$bundle/manifest.json")" = "$(value manifestSha256)" ] || { echo "$bundle/manifest.json is not the manifest $pin names" >&2; exit 1; }
out="$here/out/publish-$model"
rm -rf "$out"
mkdir -p "$out"
# the manifest's files and nothing else, each held to its digest
files="$(node -e '
  const { readFileSync, statSync } = require("node:fs"); const { createHash } = require("node:crypto");
  const manifest = JSON.parse(readFileSync(process.argv[1] + "/manifest.json", "utf8"));
  for (const { file, sha256, bytes } of [...manifest.graphs, manifest.state]) {
    const path = process.argv[1] + "/" + file;
    if (statSync(path).size !== bytes || createHash("sha256").update(readFileSync(path)).digest("hex") !== sha256) { console.error(path + " is not the file the manifest names"); process.exit(1); }
    console.log(file);
  }' "$bundle")"
# the runtime of bundle.sh's smoke record
uv run --no-project --python 3.12 --with numpy==2.2.6 --with onnxruntime==1.32.0 python "$here/compare.py" record "$bundle" "$out/smoke.json"
slug="${model//_/-}"
series="sound-match-model-$slug"
number=1
while gh api "repos/$repo/git/ref/tags/$series-v$number" --silent 2>/dev/null \
  || gh release view "$series-v$number" --repo "$repo" > /dev/null 2>&1; do
  number=$((number + 1))
done
tag="$series-v$number"
{
  echo "# Provenance"
  echo
  echo "The v2 model bundle \`$model\` of Sound Match, Euler sampler. Published by"
  echo "\`sound-match/bundle/publish-model.sh $model\` of \`$repo\` from a bundle directory the exporter wrote; it was not"
  echo "exported by this repository. \`manifest.json\` SHA-256 \`$(value manifestSha256)\`."
  echo "Licence: GPL-3.0; \`solve.onnx\` embeds PESTO \`mir-1k_g7\` weights (LGPL-3.0)."
  echo
  echo "| File | SHA-256 | Bytes |"
  echo "| --- | --- | --- |"
  for file in manifest.json $files; do echo "| \`$file\` | \`$(digest "$bundle/$file")\` | $(bytes "$bundle/$file") |"; done
  echo "| \`smoke.json\` | \`$(digest "$out/smoke.json")\` | $(bytes "$out/smoke.json") |"
  echo
  echo "| Source | Identity |"
  echo "| --- | --- |"
  echo "| Checkpoint | \`$(value checkpointUri)\`, SHA-256 \`$(value checkpointSha256)\`. Not part of this release |"
  echo "| Statistics | \`$(value statisticsUri)\`, SHA-256 \`$(value statisticsSha256)\` |"
  echo "| Export code | \`$(value exportRepo)\` commit \`$(value exportCommit)\` on branch \`$(value exportBranch)\` |"
  echo "| Not checked here | That the bundle was exported from that checkpoint by that commit: stated by the exporter's record, not reproduced by this command |"
} > "$out/PROVENANCE.md"
{
  echo "The \`$model\` model bundle of Sound Match. Fetched and verified by \`node sound-match/bundle/fetch.mjs --pin sound-match/bundle/models/$model.pin\`."
  echo
  sed '1,2d' "$out/PROVENANCE.md"
} > "$out/notes.md"
assets=("$bundle/manifest.json")
for file in $files; do assets+=("$bundle/$file"); done
# no --clobber: an existing tag fails the command
gh release create "$tag" --repo "$repo" --title "Model bundle: $model" --notes-file "$out/notes.md" --latest=false \
  "${assets[@]}" "$out/smoke.json" "$out/PROVENANCE.md"
sed -i.bak -e "s/^tag=.*/tag=$tag/" -e "s/^smokeSha256=.*/smokeSha256=$(digest "$out/smoke.json")/" "$pin"
rm -f "$pin.bak"
echo "$tag: manifest $(value manifestSha256); commit $pin"
