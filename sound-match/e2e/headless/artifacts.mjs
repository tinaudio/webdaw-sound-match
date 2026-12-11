// The two artifacts the headless e2e consumes. The model bundle is the release sound-match/bundle/bundle.pin names,
// fetched and verified by sound-match/bundle/fetch.mjs: nothing about it is pinned here. The plugin's module.wasm is
// pinned here by a release tag of this repository and a SHA-256, downloaded with gh (GH_TOKEN in CI) and kept under
// ~/.cache/sound-match (SOUND_MATCH_CACHE names another place).
//   node artifacts.mjs     prints {bundle, module} as JSON
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchBundle, pin, verify } from '../../bundle/fetch.mjs';

export const Pins = {
  repo: pin.repo,
  bundle: { tag: pin.tag, manifestSha256: pin.manifestSha256 },
  // the module.wasm of tinaudio/steerable-synth-setter's release wclap-module-v1, republished here
  module: { tag: 'sound-match-render-v1', file: 'module.wasm', sha256: '1478715fcd43cf741652b795a7309534e08c9d7c37cae782b544a5c513d9dca0' },
};
export const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const cache = process.env.SOUND_MATCH_CACHE ?? join(homedir(), '.cache', 'sound-match');
const staged = (directory, fill) => {
  if (existsSync(directory)) return directory;
  const partial = `${directory}.partial-${process.pid}`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  try { fill(partial); renameSync(partial, directory); } finally { rmSync(partial, { recursive: true, force: true }); }
  return directory;
};

// the pinned bundle's directory, and the check that a directory holds it: both are bundle/fetch.mjs's
export { fetchBundle };
export const verifyBundle = verify;
export const fetchModule = () => {
  const directory = staged(join(cache, 'module', Pins.module.sha256), (partial) => execFileSync('gh', ['release', 'download', Pins.module.tag,
    '--repo', Pins.repo, '--dir', partial, '--pattern', Pins.module.file], { stdio: ['ignore', 'inherit', 'inherit'] }));
  const file = join(directory, Pins.module.file);
  if (digest(file) !== Pins.module.sha256) throw new Error(`${file} is not the pinned module`);
  return file;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify({ bundle: fetchBundle(), module: fetchModule() }));
