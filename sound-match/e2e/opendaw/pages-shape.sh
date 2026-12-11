#!/usr/bin/env bash
# The built studio in the shape it has on Cloudflare Pages when its large files live on another origin: the isolation
# headers in _headers, every file over 25 MiB moved out of the tree and answered by a 302 in _redirects.
#   pages-shape.sh <tree> <large> <target>   <target>: the origin the 302s name, https only (Pages refuses others), e.g. https://127.0.0.1:8842
# Serve <tree> with `npx wrangler pages dev <tree> --ip 127.0.0.1 --port <port>` and <large> with other-origin.mjs.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dist="$here/../../../packages/app/studio/dist"
[ $# -eq 3 ] && [ -f "$dist/index.html" ] || { echo "usage: $0 <tree> <large> <target> (after the studio's build)" >&2; exit 2; }
tree="$1"; large="$2"; target="$3"
rm -rf "$tree" "$large"
mkdir -p "$tree" "$large"
cp -r "$dist/." "$tree/"
printf '/*\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: require-corp\n  X-Content-Type-Options: nosniff\n\n/*.wasm\n  Content-Type: application/wasm\n\n/*.mjs\n  Content-Type: text/javascript; charset=utf-8\n' > "$tree/_headers"
: > "$tree/_redirects"
(cd "$tree" && find . -type f -size +25M -printf '%P\n' | sort) | while read -r path; do
  mkdir -p "$large/$(dirname "$path")"
  mv "$tree/$path" "$large/$path"
  echo "/$path $target/$path 302" >> "$tree/_redirects"
done
cat "$tree/_redirects"
