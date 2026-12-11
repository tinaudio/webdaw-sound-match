# Deploy

The studio as a static Cloudflare Pages site.

```bash
npm ci && npx turbo build --filter=@opendaw/app-studio
sound-match/deploy/tree.sh <surge-xt-1.3.4.wclap.tgz> <tree> <pr>  # the archive plugin.pin names; a clean checkout of the pushed commit
npx wrangler pages dev <tree> --ip 127.0.0.1 --port <port>        # the tree as Pages serves it, no login
sound-match/deploy/deploy.sh <tree> "sm-$(openssl rand -hex 10)"  # CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
STUDIO_URL=https://<project>.pages.dev node sound-match/deploy/check.mjs
STUDIO_URL=https://<project>.pages.dev SM_BACKEND=wasm SM_STEPS=5 node sound-match/deploy/check.mjs
STUDIO_URL=https://<project>.pages.dev node sound-match/deploy/sessions.mjs   # two sessions of one profile: the second fetches no model file
STUDIO_URL=https://<project>.pages.dev node sound-match/deploy/examples.mjs   # the listening-examples page at /examples/
STUDIO_URL=https://<project>.pages.dev node sound-match/deploy/visit.mjs --out <dir>   # a stranger's first visit, timed: --browser, --no-gpu, --viewport, --throttle
STUDIO_URL=https://<project>.pages.dev node sound-match/deploy/listen.mjs --out <dir>  # each model on a few sounds: reference.wav, match.wav, their distance
```

- The model is the release `bundle/bundle.pin` names, verified by `bundle/fetch.mjs`.
- Pages takes no file over 25 MiB. `tree.sh` cuts larger files into parts; `_worker.js` answers their paths with the
  parts in order, from the same origin, so cross-origin isolation needs no exception.
- `_headers` sets the isolation headers the studio's own preview server sets.
- openDAW's asset host allows only its own origins: on a deployed origin its catalogues fail CORS and the instrument
  list shows the built-in devices.
- `/version.json` on the site names the commit, the pull request, the model release and the plugin archive.
- Licences are in `<tree>/licenses`.
