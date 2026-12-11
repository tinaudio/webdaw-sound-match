#!/usr/bin/env bash
# Publish a tree made by tree.sh as a Cloudflare Pages project.
#   sound-match/deploy/deploy.sh <tree> <project>
# CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID come from the environment. Needs curl and npx. The project is created when it is not
# there; a new one takes `sm-` and 20 random hex characters so its address cannot be guessed:
#   sound-match/deploy/deploy.sh <tree> "sm-$(openssl rand -hex 10)"
set -euo pipefail
[ $# -eq 2 ] && [ -f "$1/_worker.js" ] || { sed -n '2,6p' "$0" >&2; exit 2; }
: "${CLOUDFLARE_API_TOKEN:?}" "${CLOUDFLARE_ACCOUNT_ID:?}"
api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects"
if ! curl -sf -o /dev/null -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$api/$2"; then
  curl -sf -o /dev/null -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" \
    --data "{\"name\":\"$2\",\"production_branch\":\"main\"}" "$api"
fi
tree="$(cd "$1" && pwd)"
# wrangler reads any project it finds in the working directory: run it from an empty one
cd "$(mktemp -d)"
npx --yes wrangler@4 pages deploy "$tree" --project-name "$2" --branch main --commit-dirty=true
# the site must say the commit the tree was made from
commit="$(sed -n 's/.*"commit": "\([0-9a-f]*\)".*/\1/p' "$tree/version.json")"
for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -sf "https://$2.pages.dev/version.json?$(date +%s)" | grep -q "\"commit\": \"$commit\""; then live=1; break; fi
  sleep 5
done
[ "${live:-}" = 1 ] || { echo "https://$2.pages.dev/version.json does not name $commit" >&2; exit 1; }
echo "live: https://$2.pages.dev at $commit"
