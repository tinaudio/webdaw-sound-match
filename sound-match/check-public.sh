#!/usr/bin/env bash
# Fails when a tracked file of Sound Match names something that must not be in a public repository: a home-directory
# path, a private-storage URI, a link to a private experiment tracker, the repository's former owner path, a
# repository whose name ends in "-private", a tailnet host. The patterns are written so this file matches none.
# It searches this project's own paths only: upstream openDAW's files are not ours to judge.
#   sound-match/check-public.sh
set -euo pipefail
cd "$(dirname "$0")/.."
Paths=(sound-match packages/app/studio/public/sound-match packages/app/studio/src/sound-match
  packages/app/studio/src/service/SoundMatch.ts packages/app/studio/src/ui/devices/audio-effects/SoundMatchDialog.tsx
  packages/app/studio/src/ui/devices/audio-effects/SoundMatchDialog.sass .github/workflows/sound-match.yml)
# onnxruntime-web's own files: Emscripten's default environment names a made-up home directory
Allowed=(':!packages/app/studio/public/sound-match/ort')
Patterns='/hom[e]/[A-Za-z0-9_.-]+|/User[s]/[A-Za-z0-9_.-]+|r2:[/]/|wandb[.]ai/|ktinub[u]/|[A-Za-z0-9_.-]+-privat[e]\b|[.]ts[.]net\b'
if git grep -n -I -E "$Patterns" -- "${Paths[@]}" "${Allowed[@]}"; then
  echo "the lines above name a machine path, private storage or a private repository" >&2
  exit 1
fi
echo "no private name or path in ${#Paths[@]} paths"
