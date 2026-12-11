// Two page sessions of one browser profile on the deployed page, each a real match through the UI, openDAW's servers
// not stubbed. Session one stores the model's files and the plugin; session two must ask for none of them, read
// every model file from storage and predict the same events.
//   STUDIO_URL=https://<host> node sound-match/deploy/sessions.mjs [--out <result.json>]
// A profile that stored another plugin archive: run one session on the site that serves the old archive, then one on
// the site that serves the new one, both with the same kept profile:
//   ... sessions.mjs --profile <directory> --single old
//   ... sessions.mjs --profile <directory> --single new --plugin-bytes <the new archive's bytes>
// The second must fetch the archive once, at that length, and match.
// --model-bytes <n>: with --single, the session must fetch at least n bytes of model files (a profile that holds
// another release's files fetches the new ones); the result lists what the profile's storage holds afterwards.
// --same <result.json>: with --single, the event columns must equal those of the first session in that result,
// difference 0. This is how a new build is held to the one that is live.
import { chromium } from 'playwright';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPage, openStart, loadSurgeUi, soundMatchButton, startOptionsMatch, matchResult, runOf, bandProfile, profileDistance, check as record,
  GpuArgs, Backend, Steps, ProfileThresholdDb, origin } from '../e2e/opendaw/lib.mjs';

const SameTolerance = 1e-5;
const args = process.argv.slice(2);
const resultPath = args.includes('--out') ? args[args.indexOf('--out') + 1] : `${new URL('.', import.meta.url).pathname}out/sessions.json`;
const manifest = await (await fetch(`${origin}/sound-match/model/manifest.json`)).json();
const modelFiles = [...manifest.graphs, manifest.state];
const isModel = (url) => modelFiles.some(({ file }) => new URL(url).pathname.endsWith(`/${file}`));
const isPlugin = (url) => new URL(url).pathname.endsWith('.wclap.tgz');
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const kept = option('--profile');
const single = option('--single');
const pluginBytes = option('--plugin-bytes');
const same = option('--same');
const modelBytes = option('--model-bytes');
const profile = kept ?? mkdtempSync(join(tmpdir(), 'sound-match-deploy-profile-'));
const mono = (channels) => Float32Array.from(channels[0], (value, index) => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length);
const gpu = Backend === 'webgpu';

const session = async (label) => {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, viewport: { width: 1600, height: 1000 }, args: ['--autoplay-policy=no-user-gesture-required', ...(gpu ? GpuArgs : [])],
  });
  const requests = [];
  context.on('request', (request) => requests.push({ url: request.url(), request }));
  const page = await newPage(context, { gpu });
  await page.unroute(/https:\/\/(api|assets)\.opendaw\.studio\/.*/);
  try {
    const booted = performance.now();
    await openStart(page);
    check(`${label}: the page is cross-origin isolated`, await page.evaluate(() => crossOriginIsolated));
    const hadPlugin = await soundMatchButton(page).waitFor({ timeout: 15000 }).then(() => true, () => false);
    if (!hadPlugin) await loadSurgeUi(page);
    await page.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 120000 });
    const pluginSeconds = (performance.now() - booted) / 1000;
    const clicked = await page.evaluate(() => performance.now());
    await startOptionsMatch(page, { steps: Steps });
    const toast = await matchResult(page, 9 * 60 * 1000);
    const matchSeconds = (await page.evaluate(() => performance.now()) - clicked) / 1000;
    check(`${label}: the match created a device`, /^Created .* on a new track/.test(toast), toast.slice(0, 200));
    const ready = await page.evaluate(() => window.__smWorkers.flatMap(({ replies }) => replies).find(({ type }) => type === 'ready') ?? null);
    const { record: made, feeds } = await runOf(page, 0);
    const reference = feeds[manifest.inputs.find(({ kind }) => kind === 'audio').name];
    const distance = profileDistance(bandProfile(mono(reference), made.sampleRate), bandProfile(mono(made.audio), made.sampleRate));
    check(`${label}: the match is within ${ProfileThresholdDb} dB of the sound (third-octave profile)`, distance <= ProfileThresholdDb, `${distance.toFixed(2)} dB`);
    check(`${label}: the model ran on ${Backend}`, made.backend === Backend, made.backend);
    check(`${label}: no page error`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
    await page.waitForTimeout(500);
    const storage = await page.evaluate(async () => {
      const held = [];
      try {
        let directory = await navigator.storage.getDirectory();
        for (const part of ['sound-match', 'model']) directory = await directory.getDirectoryHandle(part);
        for await (const [name, handle] of directory.entries()) held.push({ name, bytes: (await handle.getFile()).size });
      } catch { /* nothing stored */ }
      return held;
    });
    const sizes = await Promise.all(requests.map(async ({ url, request }) => ({ url, bytes: (await request.sizes().catch(() => null))?.responseBodySize ?? 0, status: (await request.response().catch(() => null))?.status() ?? null })));
    const total = (keep) => sizes.filter(({ url }) => keep(url)).reduce((sum, { bytes }) => sum + bytes, 0);
    const listed = (keep) => sizes.filter(({ url }) => keep(url)).map(({ url, status, bytes }) => `${status} ${new URL(url).pathname} ${bytes}`);
    return { label, hadPlugin, pluginSeconds, readySeconds: ready ? (ready.at - clicked) / 1000 : null, matchSeconds, inferenceSeconds: made.inferenceMs / 1000, distance, toast,
      files: ready?.files, notices: ready?.notices, storage, requests: sizes.length, bytesAll: total(() => true), bytesModel: total(isModel), bytesPlugin: total(isPlugin),
      modelRequests: listed(isModel), otherModels: listed((url) => new URL(url).pathname.includes('/sound-match/models/') && !new URL(url).pathname.endsWith('/manifest.json')), manifestRequests: sizes.filter(({ url }) => new URL(url).pathname.endsWith('/manifest.json')).length, pluginRequests: listed(isPlugin), workerScriptSeen: sizes.some(({ url }) => /\/sound-match\/(host|surge)\/worker\.mjs$/.test(url)), outputs: made.outputs };
  } finally {
    await context.close();
  }
};
const line = (result) => console.log(`${result.label}: ${result.requests} requests, ${result.bytesAll} bytes in all, ${result.bytesModel} model, ${result.bytesPlugin} plugin, ${result.manifestRequests} manifest requests; `
  + `plugin on the device ${result.pluginSeconds.toFixed(1)} s after navigation; Match click to "ready" ${result.readySeconds?.toFixed(1)} s, to the device ${result.matchSeconds.toFixed(1)} s`);

let failed = false;
// a failed assertion fails the run
const check = (...given) => { const pass = record(...given); if (!pass) failed = true; return pass; };
const sessions = [];
try {
  if (single !== null) {
    const only = await session(single);
    sessions.push(only); line(only);
    if (pluginBytes !== null) check(`${single}: the plugin archive was fetched once, at ${pluginBytes} bytes`, only.pluginRequests.length === 1 && only.bytesPlugin >= Number(pluginBytes) && only.bytesPlugin < Number(pluginBytes) + 1e6, only.pluginRequests.join(' | '));
    if (modelBytes !== null) {
      const named = new Set(modelFiles.map(({ sha256 }) => sha256));
      check(`${single}: at least ${modelBytes} bytes of model files were fetched, and the storage holds exactly the manifest's files`,
        only.bytesModel >= Number(modelBytes) && only.storage.length === named.size && only.storage.every(({ name }) => named.has(name)) && only.notices?.length === 0,
        `${only.modelRequests.join(' | ')}; stored ${only.storage.map(({ name, bytes }) => `${name.slice(0, 8)} ${bytes}`).join(', ')}`);
    }
    if (same !== null) {
      const { outputs } = JSON.parse(readFileSync(same, 'utf8')).sessions[0];
      const names = Object.keys(outputs);
      const values = names.reduce((sum, name) => sum + outputs[name].length, 0);
      const worst = names.reduce((most, name) => outputs[name].reduce((seen, value, index) => Math.max(seen, Math.abs(value - (only.outputs[name]?.[index] ?? NaN))), most), 0);
      check(`${single}: the event columns equal those in ${same}`, worst === 0 && names.length === Object.keys(only.outputs).length, `${names.length} columns, ${values} values, largest difference ${worst}`);
    }
    throw null;
  }
  const cold = await session('1 cold');
  sessions.push(cold); line(cold);
  check('1 cold: the worker\'s own requests are seen by this check', cold.workerScriptSeen);
  check('1 cold: every model file was requested, and the bytes fetched are at least the bundle\'s', modelFiles.every(({ file }) => cold.modelRequests.some((request) => request.includes(`/${file} `)))
    && cold.bytesModel >= modelFiles.reduce((sum, { bytes }) => sum + bytes, 0), cold.modelRequests.join(' | '));
  check('1 cold: no file of a model that was not chosen is fetched', cold.otherModels.length === 0, cold.otherModels.join(' | '));
  check('1 cold: the worker reports ready with nothing it could not store', cold.notices?.length === 0, JSON.stringify([cold.files, cold.notices]));
  const stored = await session('2 stored');
  sessions.push(stored); line(stored);
  check('2 stored: the worker\'s own requests are seen by this check', stored.workerScriptSeen);
  check('2 stored: no file of a model that was not chosen is fetched', stored.otherModels.length === 0, stored.otherModels.join(' | '));
  check('2 stored: no request for a model file', stored.modelRequests.length === 0, stored.modelRequests.join(' | '));
  check('2 stored: the plugin was on the device at boot, with no request for its archive', stored.hadPlugin && stored.pluginRequests.length === 0, stored.pluginRequests.join(' | '));
  check('2 stored: the worker read every file from storage', stored.files?.length === modelFiles.length && stored.files.every(({ from }) => from === 'storage') && stored.notices?.length === 0, JSON.stringify([stored.files, stored.notices]));
  const worst = Object.entries(cold.outputs).reduce((most, [name, column]) => column.reduce((seen, value, index) => Math.max(seen, Math.abs(value - (stored.outputs[name]?.[index] ?? NaN))), most), 0);
  check(`2 stored: the prediction is the cold session's within ${SameTolerance}`, worst <= SameTolerance, `largest difference ${worst.toExponential(2)}`);
} catch (error) {
  if (error !== null) check('the sessions ran to the end', false, String(error?.stack ?? error).slice(0, 600));
}
if (kept === null) rmSync(profile, { recursive: true, force: true });
writeFileSync(resultPath, `${JSON.stringify({ origin, backend: Backend, steps: Steps, sessions }, null, 1)}\n`);
process.exit(failed ? 1 : 0);
