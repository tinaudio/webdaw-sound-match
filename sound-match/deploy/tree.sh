#!/usr/bin/env bash
# The static tree Cloudflare Pages serves: the built studio, the pinned model bundle, the pinned plugin archive.
#   sound-match/deploy/tree.sh <plugin archive> <tree> <pull request number>
# The listening-examples page goes to /examples/ (examples.sh install: the release examples.pin names).
# Before: npm ci && npx turbo build --filter=@opendaw/app-studio, on a checkout with nothing uncommitted or untracked.
# /version.json in the tree says what the site is: the commit, the pull request, the model release and the plugin
# archive. The two binaries are not in the repository; version.json names each by digest and by what produces it.
# The model is the release bundle.pin names (bundle/fetch.mjs verifies it); the archive must be the one plugin.pin
# names. Pages takes no file over 25 MiB: larger files are cut into parts, and _worker.js answers their paths by
# streaming the parts in order, from the same origin. Needs node, gh, shasum, split.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
[ $# -eq 3 ] && [ -f "$1" ] || { sed -n '2,10p' "$0" >&2; exit 2; }
archive="$1"
tree="$2"
pull="$3"
dist="$root/packages/app/studio/dist"
# shellcheck source=../plugin.pin
. "$here/../plugin.pin"
PartBytes=$((20 * 1024 * 1024))
digest() { shasum -a 256 "$1" | cut -d' ' -f1; }

[ -z "$(git -C "$root" status --porcelain)" ] || { echo "the checkout has uncommitted or untracked files" >&2; exit 2; }
commit="$(git -C "$root" rev-parse HEAD)"
pinned() { sed -n "s/^$1=//p" "$here/../bundle/bundle.pin"; }
[ -f "$dist/index.html" ] || { echo "no built studio in $dist" >&2; exit 2; }
# a build names its files with one id; a second id is another build's files left in dist
builds="$(find "$dist" -maxdepth 1 -type f | grep -oE '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' | sort -u | wc -l | tr -d ' ')"
[ "$builds" -le 1 ] || { echo "$dist holds the files of $builds builds: remove it and build again" >&2; exit 2; }
[ "$(digest "$archive")" = "$PLUGIN_SHA256" ] || { echo "$archive is not the archive plugin.pin names" >&2; exit 1; }

rm -rf "$tree"
mkdir -p "$tree"
cp -R "$dist/." "$tree/"
# Pages compresses on its own; the build's .br copies and source maps stay out
find "$tree" \( -name '*.map' -o -name '*.br' \) -delete
rm -rf "$tree/sound-match/model" "$tree/sound-match/plugin-ui"
node "$here/../bundle/fetch.mjs" --to "$tree/sound-match/model" > /dev/null
# the release's check record is not part of what the studio loads
rm -f "$tree/sound-match/model/smoke.json" "$tree/sound-match/README.md" "$tree/sound-match/.gitignore" "$tree/sound-match/.gitattributes"
# every other model the registry names, each from its own pin into its own directory, sound-match/models/<modelId>
node "$here/../bundle/models.mjs" install "$tree/sound-match" > /dev/null
find "$tree/sound-match/models" -name PROVENANCE.json -delete
mkdir -p "$tree/sound-match/plugin-ui"
cp "$archive" "$tree/sound-match/plugin-ui/$PLUGIN_FILE"
printf '{"file":"%s","sha256":"%s","bytes":%s,"clapId":"%s","version":"%s"}\n' \
  "$PLUGIN_FILE" "$PLUGIN_SHA256" "$PLUGIN_BYTES" "$PLUGIN_CLAP_ID" "$PLUGIN_VERSION" > "$tree/sound-match/plugin-ui/surge-xt-1.3.4.wclap.json"

mkdir -p "$tree/licenses"
cp "$root/LICENSE" "$tree/licenses/openDAW-AGPL-3.0.txt"
cp "$here/../surge-xt-webclap/port/LICENSE" "$tree/licenses/surge-xt-GPL-3.0.txt"
cp "$root"/licenses/* "$tree/licenses/"
cp "$here/_headers" "$tree/_headers"
# the listening-examples page beside the studio: a directory of its own, so Pages serves it and not the studio
"$here/../examples.sh" install "$tree/examples" > /dev/null
cat > "$tree/version.json" <<JSON
{
  "commit": "$commit",
  "pullRequest": $pull,
  "built": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "model": { "release": "$(pinned tag)", "manifestSha256": "$(pinned manifestSha256)", "from": "sound-match/bundle/fetch.mjs" },
  "plugin": { "file": "$PLUGIN_FILE", "sha256": "$PLUGIN_SHA256", "from": "sound-match/surge-xt-webclap/build.sh, pinned in sound-match/plugin.pin" }
}
JSON

# every file over the limit becomes <file>.part000, .part001, ...; the worker gets the list
parts="{"
while IFS= read -r file; do
  path="/${file#"$tree/"}"
  bytes="$(wc -c < "$file" | tr -d ' ')"
  split -b "$PartBytes" -d -a 3 "$file" "$file.part"
  count="$(find "$(dirname "$file")" -name "$(basename "$file").part*" | wc -l | tr -d ' ')"
  rm "$file"
  parts="$parts\"$path\":{\"bytes\":$bytes,\"parts\":$count},"
done < <(find "$tree" -type f -size +"$((24 * 1024 * 1024))"c | sort)
parts="${parts%,}}"
sed "s|__PARTS__|$parts|" "$here/_worker.js" > "$tree/_worker.js"

echo "tree: $tree, $(find "$tree" -type f | wc -l | tr -d ' ') files, $(du -sb "$tree" | cut -f1) bytes"
echo "in parts: $parts"
# /version.json lists every model: its id, directory, release or source and its manifest's SHA-256
node "$here/../bundle/models.mjs" version "$tree/version.json"
