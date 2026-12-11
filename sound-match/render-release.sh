#!/usr/bin/env bash
# Publish what CI's render-stage tests run against, as a release of this repository: the module.wasm inside the
# plugin archive plugin.pin names, its notices and licences, and the base preset: the file given, or the one in the
# release render.pin names now; either way held to the pinned digest. The preset is presets/surge-simple.fxp of
# tinaudio/steerable-synth-setter. The tag is the first free sound-match-render-vN: a tag is never reused.
# Writes render.pin; commit it. Needs gh, tar, shasum.
#   sound-match/render-release.sh <surge-xt-1.3.4.wclap.tgz> [<surge-simple.fxp>]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=plugin.pin
. "$here/plugin.pin"
[ $# -ge 1 ] && [ -f "$1" ] || { sed -n '2,7p' "$0" >&2; exit 2; }
digest() { shasum -a 256 "$1" | cut -d' ' -f1; }
pinned() { sed -n "s/^$1=//p" "$here/render.pin"; }
[ "$(digest "$1")" = "$PLUGIN_SHA256" ] || { echo "$1 is not the archive plugin.pin names" >&2; exit 1; }
repo="${GITHUB_REPOSITORY:-$(cd "$here" && gh repo view --json nameWithOwner --jq .nameWithOwner)}"
series=sound-match-render
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
tar -xzf "$1" -C "$out" surge-xt.wclap/module.wasm surge-xt.wclap/NOTICES.md surge-xt.wclap/LICENSE surge-xt.wclap/licenses
mv "$out/surge-xt.wclap/module.wasm" "$out/surge-xt.wclap/NOTICES.md" "$out/"
tar -czf "$out/surge-xt-1.3.4-wclap-licences.tgz" -C "$out/surge-xt.wclap" LICENSE licenses
if [ $# -ge 2 ]; then
  cp "$2" "$out/surge-simple.fxp"
else
  gh release download "$(pinned tag)" --repo "$repo" --dir "$out" --pattern surge-simple.fxp
fi
[ "$(digest "$out/surge-simple.fxp")" = "$(pinned presetSha256)" ] || { echo "surge-simple.fxp is not the pinned preset" >&2; exit 1; }
number=1
while gh api "repos/$repo/git/ref/tags/$series-v$number" --silent 2>/dev/null \
  || gh release view "$series-v$number" --repo "$repo" > /dev/null 2>&1; do
  number=$((number + 1))
done
tag="$series-v$number"
module="$(digest "$out/module.wasm")"
{
  echo "What CI's render-stage tests (\`BridgeRender.test.ts\`) run against. Fetched by \`.github/workflows/sound-match.yml\` by \`sound-match/render.pin\`. Made by \`sound-match/render-release.sh\`."
  echo
  echo "| Asset | SHA-256 | From |"
  echo "| --- | --- | --- |"
  echo "| \`module.wasm\` | \`$module\` | The \`module.wasm\` inside \`$PLUGIN_FILE\` (SHA-256 \`$PLUGIN_SHA256\`, \`sound-match/plugin.pin\`): Surge XT $PLUGIN_VERSION as a WCLAP module, CLAP id \`$PLUGIN_CLAP_ID\` |"
  echo "| \`surge-simple.fxp\` | \`$(pinned presetSha256)\` | \`presets/surge-simple.fxp\` of \`tinaudio/steerable-synth-setter\`: the base patch every bundle's state file is cut from |"
  echo "| \`NOTICES.md\`, \`surge-xt-1.3.4-wclap-licences.tgz\` | | The archive's own notices and licences (Surge XT GPL-3.0-or-later, JUCE AGPL-3.0) |"
} > "$out/notes.md"
# no --clobber: an existing tag fails the command
gh release create "$tag" --repo "$repo" --title "Render stage test fixtures" --notes-file "$out/notes.md" --latest=false \
  "$out/module.wasm" "$out/surge-simple.fxp" "$out/NOTICES.md" "$out/surge-xt-1.3.4-wclap-licences.tgz"
sed -i.bak -e "s/^tag=.*/tag=$tag/" -e "s/^moduleSha256=.*/moduleSha256=$module/" "$here/render.pin"
rm -f "$here/render.pin.bak"
echo "$tag: module $module; commit sound-match/render.pin"
