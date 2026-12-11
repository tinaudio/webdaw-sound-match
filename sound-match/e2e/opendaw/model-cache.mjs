// The model's files in the browser's storage, on the built studio in its deployed shape (pages-shape.sh: cross-origin
// isolated, the large files redirected to another origin). Three page sessions of one browser profile, each a real
// match through the UI:
//   1 cold       nothing stored: the model and the plugin are downloaded through the redirects, checked and stored
//   2 stored     no request for a model file or the plugin archive; the manifest is still fetched; the same prediction
//   3 corrupted  one byte of the stored solve graph is changed first: the worker says so, downloads it again, the
//                match is the same and the stored copy is whole again
// Fixed before any run: the event columns of two matches are "the same" within SameTolerance, integer columns equal
// (v2-match.mjs's --expect bound); each match's audio is held to lib.mjs's ProfileThresholdDb.
// usage: STUDIO_URL=http://127.0.0.1:<pages port> node e2e/opendaw/model-cache.mjs --log <other-origin.mjs's log> [--out result.json]
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPage, openStart, loadSurgeUi, soundMatchButton, startOptionsMatch, matchResult, runOf, bandProfile, profileDistance, check, finish, guard,
  GpuArgs, Backend, Steps, ProfileThresholdDb, origin, here, out } from './lib.mjs';

const SameTolerance = 1e-5;
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const logPath = option('--log');
const resultPath = option('--out') ?? `${out}model-cache.json`;
const title = `model cache (${Backend}, ${Steps} steps, ${origin})`;
if (!logPath) { console.error('usage: node model-cache.mjs --log <other-origin.mjs log>'); process.exit(2); }

// the bundle the page is served: its manifest must be the one bundle/bundle.pin names
const pin = Object.fromEntries(readFileSync(`${here}../../bundle/bundle.pin`, 'utf8').split('\n').filter((line) => /^\w+=/.test(line)).map((line) => line.split(/=(.*)/s).slice(0, 2)));
const manifestText = await (await fetch(`${origin}/sound-match/model/manifest.json`)).text();
const manifestSha256 = createHash('sha256').update(manifestText).digest('hex');
if (manifestSha256 !== pin.manifestSha256) throw new Error(`${origin} serves manifest ${manifestSha256}, bundle.pin names ${pin.manifestSha256}`);
const manifest = JSON.parse(manifestText);
const modelFiles = [...manifest.graphs, manifest.state];
const largest = modelFiles.reduce((a, b) => (a.bytes >= b.bytes ? a : b));
const isModel = (url) => modelFiles.some(({ file }) => new URL(url).pathname.endsWith(`/${file}`));
const isPlugin = (url) => new URL(url).pathname.endsWith('.wclap.tgz');
const isManifest = (url) => new URL(url).pathname.endsWith('/sound-match/model/manifest.json');
console.log(`bundle: release ${pin.tag}, manifest ${manifestSha256}; ${modelFiles.map(({ file, bytes }) => `${file} ${bytes}`).join(', ')}`);

const profile = mkdtempSync(join(tmpdir(), 'sound-match-profile-'));
const otherOrigin = () => readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const mono = (channels) => Float32Array.from(channels[0], (value, index) => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length);

// One page session: boot, (corrupt), match. `before` runs on the booted page before the match starts.
const session = async (label, before) => {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, viewport: { width: 1600, height: 1000 }, // the stand-in origin's certificate is self-made (other-origin.mjs)
    args: ['--autoplay-policy=no-user-gesture-required', '--ignore-certificate-errors', ...GpuArgs],
  });
  const requests = [];
  context.on('request', (request) => requests.push({ url: request.url(), request }));
  const logFrom = otherOrigin().length;
  const page = await newPage(context, { gpu: Backend === 'webgpu' });
  const consoleNotes = [];
  context.on('console', (message) => { if (message.text().includes('[sound-match]')) consoleNotes.push(message.text()); });
  try {
    const booted = performance.now();
    await openStart(page);
    check(`${label}: the page is cross-origin isolated`, await page.evaluate(() => crossOriginIsolated));
    // a profile that stored the plugin has it on the device at boot; a new one downloads it on the click
    const hadPlugin = await soundMatchButton(page).waitFor({ timeout: 15000 }).then(() => true, () => false);
    if (!hadPlugin) await loadSurgeUi(page);
    await page.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 120000 });
    const pluginSeconds = (performance.now() - booted) / 1000;
    const detail = before ? await before(page) : undefined;
    const clicked = await page.evaluate(() => performance.now());
    await startOptionsMatch(page, { steps: Steps });
    const toast = await matchResult(page, 9 * 60 * 1000);
    check(`${label}: the match created a device`, /^Created .* on a new track/.test(toast), toast.slice(0, 200));
    const ready = await page.evaluate(() => window.__smWorkers.flatMap(({ replies }) => replies).find(({ type }) => type === 'ready') ?? null);
    const run = await runOf(page, 0);
    const record = run.record;
    const feeds = run.feeds;
    const reference = feeds[manifest.inputs.find(({ kind }) => kind === 'audio').name];
    const distance = record ? profileDistance(bandProfile(mono(reference), record.sampleRate), bandProfile(mono(record.audio), record.sampleRate)) : NaN;
    check(`${label}: the match is within ${ProfileThresholdDb} dB of the sound (third-octave profile)`, distance <= ProfileThresholdDb, `${distance.toFixed(2)} dB`);
    check(`${label}: the model ran on ${Backend}`, record?.backend === Backend, record?.backend);
    check(`${label}: no page error`, page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
    await page.waitForTimeout(500);
    const sizes = await Promise.all(requests.map(async ({ url, request }) => ({ url, bytes: (await request.sizes().catch(() => null))?.responseBodySize ?? 0, status: (await request.response().catch(() => null))?.status() ?? null })));
    const total = (keep) => sizes.filter(({ url }) => keep(url)).reduce((sum, { bytes }) => sum + bytes, 0);
    const stored = detail?.after ? await detail.after(page) : undefined;
    return {
      label, hadPlugin, pluginSeconds, readySeconds: ready ? (ready.at - clicked) / 1000 : null, ready, record, distance, toast, consoleNotes, stored,
      requests: sizes.length, bytesAll: total(() => true), bytesModel: total(isModel), bytesPlugin: total(isPlugin),
      modelRequests: sizes.filter(({ url }) => isModel(url)).map(({ url, status, bytes }) => `${status} ${url} ${bytes}`),
      pluginRequests: sizes.filter(({ url }) => isPlugin(url)).map(({ url, status, bytes }) => `${status} ${url} ${bytes}`),
      manifestRequests: sizes.filter(({ url }) => isManifest(url)).length,
      workerScriptSeen: sizes.some(({ url }) => url.endsWith('/sound-match/host/worker.mjs')),
      otherOrigin: otherOrigin().slice(logFrom),
    };
  } finally {
    await context.close();
  }
};

// the largest difference between two records' event columns, and whether the integer columns are equal
const compare = (a, b) => ({
  worst: Object.entries(a.outputs).reduce((most, [name, column]) => column.reduce((seen, value, index) => Math.max(seen, Math.abs(value - (b.outputs[name]?.[index] ?? NaN))), most), 0),
  integers: Object.entries(a.outputs).filter(([, column]) => column.every(Number.isInteger)).every(([name, column]) => JSON.stringify(column) === JSON.stringify(b.outputs[name])),
});
const line = (result) => console.log(`${result.label}: ${result.requests} requests, ${result.bytesAll} bytes in all, ${result.bytesModel} for model files, ${result.bytesPlugin} for the plugin archive; `
  + `plugin on the device ${result.pluginSeconds.toFixed(1)} s after navigation; Match click to the worker's "ready" ${result.readySeconds?.toFixed(1)} s`);

// OPFS from the page: the stored file of one manifest entry
const storedDigest = (page, entry) => page.evaluate(async (name) => {
  let directory = await navigator.storage.getDirectory();
  for (const part of ['sound-match', 'model']) directory = await directory.getDirectoryHandle(part);
  const bytes = await (await (await directory.getFileHandle(name)).getFile()).arrayBuffer();
  return { bytes: bytes.byteLength, sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((v) => v.toString(16).padStart(2, '0')).join('') };
}, entry.sha256);

const run = async () => {
  const cold = await session('1 cold');
  line(cold);
  check('1 cold: the worker\'s own requests are seen by this check', cold.workerScriptSeen);
  check('1 cold: every model file was requested', modelFiles.every(({ file }) => cold.modelRequests.some((request) => request.includes(`/${file} `))), cold.modelRequests.join(' | '));
  check('1 cold: the bytes fetched for model files are at least the bundle\'s', cold.bytesModel >= modelFiles.reduce((sum, { bytes }) => sum + bytes, 0), `${cold.bytesModel}`);
  const redirected = cold.otherOrigin.filter(({ status, method }) => status === 200 && method === 'GET');
  check('1 cold: the large files came from the other origin, as CORS requests without a cookie',
    redirected.some(({ path }) => path.endsWith(`/${largest.file}`)) && cold.otherOrigin.every(({ origin: sent, cookie }) => sent !== null && cookie === null),
    cold.otherOrigin.map(({ port, status, path, bytes, origin: sent }) => `${port} ${status} ${path} ${bytes} Origin ${sent}`).join(' | '));
  check('1 cold: the worker reports ready with nothing it could not store', cold.ready !== null && cold.ready.notices?.length === 0 && cold.consoleNotes.length === 0, [...(cold.ready?.notices ?? ['no ready']), ...cold.consoleNotes].join(' | '));

  const stored = await session('2 stored');
  line(stored);
  check('2 stored: the worker\'s own requests are seen by this check', stored.workerScriptSeen);
  check('2 stored: no request for a model file', stored.modelRequests.length === 0, stored.modelRequests.join(' | '));
  check('2 stored: no request for the plugin archive: openDAW\'s WclapStorage holds it', stored.hadPlugin && stored.pluginRequests.length === 0, stored.pluginRequests.join(' | '));
  check('2 stored: nothing was asked of the other origin', stored.otherOrigin.length === 0, JSON.stringify(stored.otherOrigin));
  check('2 stored: the manifest is still fetched', stored.manifestRequests >= 1, `${stored.manifestRequests} requests`);
  check('2 stored: the worker read every file from storage', stored.ready?.files?.length === modelFiles.length && stored.ready.files.every(({ from }) => from === 'storage') && stored.ready.notices.length === 0,
    JSON.stringify(stored.ready?.files));
  if (cold.record && stored.record) {
    const { worst, integers } = compare(cold.record, stored.record);
    check(`2 stored: the prediction is the cold session's within ${SameTolerance}, integer columns equal`, worst <= SameTolerance && integers, `largest difference ${worst.toExponential(2)}`);
  } else check('2 stored: both sessions returned a record', false);

  const corrupted = await session('3 corrupted', async (page) => {
    // one byte in the middle of the largest stored file
    const changed = await page.evaluate(async ({ name, at }) => {
      let directory = await navigator.storage.getDirectory();
      for (const part of ['sound-match', 'model']) directory = await directory.getDirectoryHandle(part);
      const handle = await directory.getFileHandle(name);
      const old = new Uint8Array(await (await handle.getFile()).slice(at, at + 1).arrayBuffer())[0];
      const writable = await handle.createWritable({ keepExistingData: true });
      await writable.write({ type: 'write', position: at, data: new Uint8Array([old ^ 0xff]) });
      await writable.close();
      return { old, size: (await handle.getFile()).size };
    }, { name: largest.sha256, at: Math.floor(largest.bytes / 2) });
    const damaged = await storedDigest(page, largest);
    check(`3 corrupted: one byte of the stored ${largest.file} was changed, its length kept`, changed.size === largest.bytes && damaged.sha256 !== largest.sha256, `now ${damaged.sha256.slice(0, 12)}…`);
    return { after: (page) => storedDigest(page, largest) };
  });
  line(corrupted);
  const said = [...(corrupted.ready?.notices ?? []), ...corrupted.consoleNotes];
  check('3 corrupted: the worker says the stored file does not match its digest', (corrupted.ready?.notices ?? []).some((notice) => notice.includes(largest.file) && notice.includes('does not match its digest')), said.join(' | '));
  check(`3 corrupted: only ${largest.file} was downloaded again`, corrupted.modelRequests.length > 0 && corrupted.modelRequests.every((request) => request.includes(`/${largest.file} `))
    && corrupted.ready?.files?.every(({ file, from }) => (from === 'network') === (file === largest.file)), `${corrupted.modelRequests.join(' | ')} ${JSON.stringify(corrupted.ready?.files)}`);
  check('3 corrupted: the stored copy is whole again', corrupted.stored?.sha256 === largest.sha256, corrupted.stored?.sha256);
  if (cold.record && corrupted.record) {
    const { worst, integers } = compare(cold.record, corrupted.record);
    check(`3 corrupted: the prediction is the cold session's within ${SameTolerance}, integer columns equal`, worst <= SameTolerance && integers, `largest difference ${worst.toExponential(2)}`);
  } else check('3 corrupted: both sessions returned a record', false);

  const brief = ({ record, ready, ...rest }) => ({ ...rest, ready, backend: record?.backend, inferenceMs: record?.inferenceMs, outputs: record?.outputs });
  writeFileSync(resultPath, `${JSON.stringify({ title, origin, release: pin.tag, manifestSha256, steps: Steps, sessions: [cold, stored, corrupted].map(brief) }, null, 1)}\n`);
  console.log(`result: ${resultPath}`);
};
await run().catch(guard(null, title)).finally(() => rmSync(profile, { recursive: true, force: true }));
await finish(null, title);
