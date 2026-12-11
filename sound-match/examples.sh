#!/usr/bin/env bash
# The listening-examples page the site serves at /examples/. Its style sheets, script, fonts and figure are in
# sound-match/examples. What depends on an evaluation run is one archive in a release of this repository, named with
# its SHA-256 in sound-match/examples.pin: index.html, data/manifest.json and audio/ (the clips and their plots). That
# data is made by the steering evaluation of tinaudio/steerable-synth-setter and the page's own build, neither of which
# is in this repository; a new run is a new release and a moved pin, no code changes.
#   examples.sh sync <built page>      replace sound-match/examples with the built page's files that are not data: all
#                                      but index.html, data/, audio/ and the page's own build (build.sh, tools/, dummy/)
#   examples.sh publish <built page>   pack the built page's index.html, data/ and audio/ and release the archive under
#                                      the first free tag sound-match-examples-vN (a tag is never reused); writes the
#                                      pin. The run's local path is cut to its last part and the old feedback line is
#                                      dropped; a page that still names a machine path, private storage or a private
#                                      repository (check-public.sh), links outside Links, or misses a file is refused
#   examples.sh install <directory>    the release the pin names, held to its digest, with the checked-in files: the
#                                      page as it is served. deploy/tree.sh calls this
# SOUND_MATCH_CACHE names the cache (default ~/.cache/sound-match). Needs gh, tar, shasum, python3.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
pin="$here/examples.pin"
value() { sed -n "s/^$1=//p" "$pin"; }
digest() { shasum -a 256 "$1" | cut -d' ' -f1; }
series=sound-match-examples
# every place the page may link to outside itself; "../" is the studio
Links=("https://github.com/tinaudio/steerable-synth-setter" "https://github.com/ktinubu" "https://christhetr.ee/mod_discovery/" "mailto:khaled@tinaudio.com")

# stage <built page> <directory>: the data as it will be published, checked
stage() {
  local built="$1" staged="$2"
  for part in index.html data/manifest.json audio; do [ -e "$built/$part" ] || { echo "$built has no $part" >&2; exit 2; }; done
  mkdir -p "$staged/data"
  cp "$built/index.html" "$staged/index.html"
  cp "$built/data/manifest.json" "$staged/data/manifest.json"
  cp -R "$built/audio" "$staged/audio"
  python3 - "$staged" "$here/examples" "${Links[@]}" <<'PY'
import json, re, sys
from pathlib import Path
staged, static, links = Path(sys.argv[1]), Path(sys.argv[2]), set(sys.argv[3:])
manifest = staged / "data" / "manifest.json"
data = json.loads(manifest.read_text())
run = data.get("source", {}).get("run")
if isinstance(run, str):
    data["source"]["run"] = Path(run).name
manifest.write_text(json.dumps(data, indent=1) + "\n")
page = staged / "index.html"
html = re.sub(r"[ \t]*Send feedback and questions to <a [^>]*>[^<]*</a>\.\n", "", page.read_text())
page.write_text(html)
problems = []
hrefs = re.findall(r'<a\b[^>]*\bhref="([^"]*)"', html)
for href in hrefs:
    outside = re.match(r"[a-z][a-z0-9+.-]*:", href) or href.startswith("//")
    if outside and href not in links:
        problems.append(f"link to {href}")
    if not outside and not href.startswith("#") and href != "../" and not ((staged / href).is_file() or (static / href).is_file()):
        problems.append(f"link to a file that is not there: {href}")
for wanted in ("../", "https://github.com/tinaudio/steerable-synth-setter"):
    if wanted not in hrefs:
        problems.append(f"no link to {wanted}")
for source in re.findall(r'<(?:link|script|img|audio|source)\b[^>]*\b(?:href|src)="([^"]*)"', html):
    if source.startswith("data:"):
        continue
    if re.match(r"[a-z][a-z0-9+.-]*:", source) or source.startswith("/"):
        problems.append(f"loads {source}")
    elif not ((staged / source).is_file() or (static / source).is_file()):
        problems.append(f"loads a file that is not there: {source}")
if problems:
    sys.exit("the page is refused:\n  " + "\n  ".join(sorted(set(problems))))
print(f"page: {len(hrefs)} links, {len(re.findall('<audio', html))} players, {data.get('source', {}).get('evaluated_pairs')} evaluated pairs")
PY
  "$here/check-public.sh" "$staged"
}

publish() {
  local built; built="$(cd "$1" && pwd)"
  local repo; repo="${GITHUB_REPOSITORY:-$(cd "$here" && gh repo view --json nameWithOwner --jq .nameWithOwner)}"
  local out; out="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '$out'" EXIT
  stage "$built" "$out/page"
  local file; file="$(value file)"
  # the same files give the same archive: sorted, no times, no owners
  tar --sort=name --mtime='UTC 2020-01-01' --owner=0 --group=0 --numeric-owner -cf - -C "$out/page" index.html data audio | gzip -n > "$out/$file"
  local number=1
  while gh api "repos/$repo/git/ref/tags/$series-v$number" --silent 2>/dev/null \
    || gh release view "$series-v$number" --repo "$repo" > /dev/null 2>&1; do
    number=$((number + 1))
  done
  local tag="$series-v$number" sha256 bytes
  sha256="$(digest "$out/$file")"
  bytes="$(wc -c < "$out/$file" | tr -d ' ')"
  {
    echo "The data of the listening-examples page (\`/examples/\`): \`index.html\`, \`data/manifest.json\` and \`audio/\` with"
    echo "the clips and their plots, in \`$file\`, SHA-256 \`$sha256\`, $bytes bytes. Installed by"
    echo "\`sound-match/examples.sh install\` through \`sound-match/examples.pin\`."
    echo
    echo "Made by the steering evaluation of \`tinaudio/steerable-synth-setter\` and the page's own build. The run, from"
    echo "\`data/manifest.json\`:"
    echo
    echo '```'
    python3 -c 'import json, sys; print(json.dumps(json.load(open(sys.argv[1]))["source"], indent=1))' "$out/page/data/manifest.json"
    echo '```'
  } > "$out/notes.md"
  # no --clobber: an existing tag fails the command
  gh release create "$tag" --repo "$repo" --title "Listening examples data" --notes-file "$out/notes.md" --latest=false "$out/$file"
  sed -i.bak -e "s/^tag=.*/tag=$tag/" -e "s/^sha256=.*/sha256=$sha256/" -e "s/^bytes=.*/bytes=$bytes/" "$pin"
  rm -f "$pin.bak"
  echo "$tag: $file $sha256; commit sound-match/examples.pin"
}

install() {
  local to="$1" tag file sha256
  tag="$(value tag)"; file="$(value file)"; sha256="$(value sha256)"
  [ -n "$tag" ] && [ -n "$sha256" ] || { echo "examples.pin names no release" >&2; exit 2; }
  local repo; repo="${GITHUB_REPOSITORY:-$(cd "$here" && gh repo view --json nameWithOwner --jq .nameWithOwner)}"
  local cache="${SOUND_MATCH_CACHE:-$HOME/.cache/sound-match}/examples/$sha256"
  if [ ! -f "$cache/$file" ] || [ "$(digest "$cache/$file")" != "$sha256" ]; then
    rm -rf "$cache"
    mkdir -p "$cache"
    gh release download "$tag" --repo "$repo" --dir "$cache" --pattern "$file"
  fi
  [ "$(digest "$cache/$file")" = "$sha256" ] || { echo "$tag's $file is not the archive examples.pin names" >&2; exit 1; }
  rm -rf "$to"
  mkdir -p "$to"
  tar -xzf "$cache/$file" -C "$to"
  cp -R "$here/examples/." "$to/"
  echo "examples: $tag in $to, $(find "$to" -type f | wc -l | tr -d ' ') files"
}

sync() {
  local built; built="$(cd "$1" && pwd)"
  rm -rf "$here/examples"
  mkdir -p "$here/examples"
  (cd "$built" && find . -mindepth 1 -maxdepth 1 ! -name index.html ! -name data ! -name audio ! -name build.sh ! -name tools ! -name dummy -exec cp -R {} "$here/examples/" \;)
  "$here/check-public.sh" "$here/examples"
  echo "examples: $(find "$here/examples" -type f | wc -l | tr -d ' ') checked-in files"
}

case "${1:-}" in
  sync) [ $# -eq 2 ] && [ -d "$2" ] || { sed -n '7,15p' "$0" >&2; exit 2; }; sync "$2" ;;
  publish) [ $# -eq 2 ] && [ -d "$2" ] || { sed -n '7,15p' "$0" >&2; exit 2; }; publish "$2" ;;
  install) [ $# -eq 2 ] || { sed -n '7,15p' "$0" >&2; exit 2; }; install "$2" ;;
  stage) [ $# -eq 3 ] && [ -d "$2" ] || exit 2; rm -rf "$3"; stage "$(cd "$2" && pwd)" "$3" ;;
  *) sed -n '7,15p' "$0" >&2; exit 2 ;;
esac
