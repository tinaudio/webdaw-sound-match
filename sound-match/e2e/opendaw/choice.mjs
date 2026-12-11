// The model choice: one device, the models of its plugin's registry rows, one browser profile, real matches through
// the UI on the built studio, the production worker. A is the plugin's first row; the others follow in the registry's order.
//   1 default     a new device runs A: the worker is posted A's directory and answers with A's manifest digests
//   2 choose      each other model in turn, in the Sound Match menu: its files that the profile does not hold are
//                 fetched from its own directory, the files of the models before it stay stored, the worker is
//                 posted its directory and answers with its digests, and its events are not an earlier model's
//   3 back to A   in the options dialog's selector: no model file is fetched, the events equal run 1's
//   4 quick       both quick entries run the chosen model, here the second; 5 and 6 run the one-file entry on the
//                 last model and on A
//   5 reload      the project is saved with the last model chosen, the page reloaded, the project opened: that
//                 model is still chosen and runs
//   6 manifest    the second model's manifest answers 404 while A is matched: nothing stored is deleted, and it is
//                 said; a file no manifest names is still removed once every manifest answers
// Fixed before any run:
//   - "the model that ran" is the directory posted with the run and the graph digests of the `ready` that loaded it;
//     the worker holds every file it loads to those digests (host/worker.mjs checkFile).
//   - the same model on the same input after it was loaded again: largest difference over every event column
//     <= SameBound, integer columns equal. The worker holds one bundle, so every return to a model is a new session;
//     the bound is model-cache.mjs's for two sessions.
//   - two models on the same input: their events must differ (largest difference over every event column > 0), or
//     the check fails. A pin that says standInFor names a copy of another model's weights: printed, not judged.
//   - each match's audio is held to lib.mjs's ProfileThresholdDb.
// Also measured, not judged: seconds from the Match click to the worker's `ready` for each load, and after each stage
// the resident memory of the browser's processes and what nvidia-smi says each holds on the GPU, after a forced
// garbage collection in the page and its workers (the browser is launched with --js-flags=--expose-gc for that).
// The JS and WASM memory by the browser's own count is not measured: headless Chromium refuses
// performance.measureUserAgentSpecificMemory.
// SM_HOLD=1 makes the worker keep every bundle it loaded, which the studio never asks for: the memory of all the
// models in one worker, to compare with one at a time.
// --parity runs stages 1 and 2 only and then holds each model's browser run to Python: the bundle's graphs under
// onnxruntime on the CPU on the very feeds the studio posted (feeds.py). Fixed before any run: every event column
// within ParityBound of Python's, integer columns equal. WebGPU and WASM are separate runs of this command.
// usage: STUDIO_URL=http://127.0.0.1:<port> [SM_HOLD=1] [SM_BACKEND=wasm SM_STEPS=5] node e2e/opendaw/choice.mjs [--out result.json] [--screenshots] [--parity]
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPage, openStart, loadSurgeUi, soundMatchButton, clickButton, provenance, bandProfile, profileDistance, check, finish, guard,
  GpuArgs, Backend, Steps, ProfileThresholdDb, origin, here, out } from './lib.mjs';
import { models } from '../../bundle/models.mjs';

const args = process.argv.slice(2);
const SameBound = 1e-5;
const ParityBound = 1e-5;
const Parity = args.includes('--parity');
// the runtime of bundle.sh's smoke record
const PythonRuntime = ['run', '--no-project', '--python', '3.12', '--with', 'numpy==2.2.6', '--with', 'onnxruntime==1.32.0', 'python'];
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const resultPath = option('--out') ?? `${out}choice.json`;
const title = `model choice (${Backend}, ${Steps} steps, ${origin})`;
const [First, Second] = ['reference.wav', 'second.wav'];

// the registry and the bundles the page is served must be the pinned ones
const made = await provenance();
const rows = await (await fetch(`${origin}/sound-match/synths.json`)).json();
const pinned = models();
const served = [];
for (const { modelId, modelName, directory, pin } of pinned) {
  const text = await (await fetch(`${origin}/sound-match/${directory}manifest.json`)).text();
  const sha256 = createHash('sha256').update(text).digest('hex');
  if (sha256 !== pin.manifestSha256) throw new Error(`${origin} serves ${directory}manifest.json ${sha256}, ${pin.file} names ${pin.manifestSha256}`);
  const manifest = JSON.parse(text);
  served.push({ modelId, modelName, directory, pin, manifest, files: [...manifest.graphs, manifest.state], graphs: manifest.graphs.map((graph) => graph.sha256) });
  console.log(`model ${modelId} "${modelName}": ${directory}, ${pin.tag ? `release ${pin.tag}` : pin.source}, manifest ${sha256}${pin.standInFor ? ` (STAND-IN for ${pin.standInFor})` : ''}`);
}
const clapId = rows[0].clapId;
const [A, ...others] = rows.filter((row) => row.clapId === clapId).map((row) => served.find(({ modelId }) => modelId === row.modelId));
if (others.length === 0) throw new Error('the registry names one model for the plugin: nothing to choose');
const [B] = others;
const Last = others.at(-1);
const Hold = process.env.SM_HOLD === '1';
const copies = (a, b) => a.pin.standInFor === b.modelId || b.pin.standInFor === a.modelId;
console.log(`plugin ${made.pluginSha256}; A = ${A.modelId}, then ${others.map(({ modelId }) => modelId).join(', ')}; the worker holds ${Hold ? 'every bundle it loaded (SM_HOLD=1)' : 'one bundle'}`);
const rootOf = (model) => `${origin}/sound-match/${model.directory}`;
const fileUrl = (model, file) => `/sound-match/${model.directory}${file}`;
const audioNames = A.manifest.inputs.filter(({ kind }) => kind === 'audio').map(({ name }) => name);

const profile = mkdtempSync(join(tmpdir(), 'sound-match-choice-'));
const context = await chromium.launchPersistentContext(profile, {
  headless: true, viewport: { width: 1600, height: 1000 }, args: ['--autoplay-policy=no-user-gesture-required', '--js-flags=--expose-gc', ...(Backend === 'webgpu' ? GpuArgs : [])],
});
// every result notice the page ever showed, in order: a notice is read here, not from a page that may have dropped it
await context.addInitScript(() => {
  window.__notices = [];
  setInterval(() => {
    for (const [text] of (document.body?.innerText ?? '').matchAll(/(Created [^\n]* on a new track[^\n]*|Sound Match failed[^\n]*)/g)) {
      if (!window.__notices.includes(text)) window.__notices.push(text);
    }
  }, 50);
});
const requests = [];
context.on('request', (request) => requests.push(new URL(request.url()).pathname));
const consoleNotes = [];
context.on('console', (message) => { if (message.text().includes('[sound-match]')) consoleNotes.push(message.text()); });
let page = await newPage(context, { gpu: Backend === 'webgpu', runSteps: Steps });
const keep = (name) => (args.includes('--screenshots') ? page.screenshot({ path: `${here}screenshots/${name}.png` }) : page.screenshot({ path: `${out}${name}.png` }).catch(() => {}));

const openMenu = async () => { await soundMatchButton(page).last().click(); await page.waitForTimeout(600); };
const clickText = async (locator) => { const box = await locator.boundingBox(); await page.mouse.click(box.x + 20, box.y + box.height / 2); };
const clickItem = (text) => clickText(page.getByText(text, { exact: false }).first());
const closed = () => page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 60000, polling: 100 }).catch(() => {});
// the model the device's menu says it runs
const shownModel = async () => {
  await openMenu();
  const label = await page.getByText(/^Model: /).first().textContent({ timeout: 5000 }).catch(() => null);
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  return label;
};
const chooseInMenu = async (model) => {
  await openMenu();
  const entry = page.getByText(/^Model: /).first();
  const box = await entry.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2); await page.waitForTimeout(600);
  await clickText(page.getByText(model.modelName, { exact: true }).last());
  await page.waitForTimeout(600);
};
const openDialog = async () => {
  await openMenu();
  await clickItem('Match with options');
  await page.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
};
const dialogFile = (name) => page.evaluate((name) => document.querySelector(`dialog [data-input="${name}"] .file`)?.textContent ?? null, name);
const dialogSteps = () => page.evaluate(() => document.querySelector('dialog [data-input="steps"] [contenteditable]')?.textContent ?? null);
const setSteps = async (steps) => {
  await page.locator('dialog [data-input="steps"] [contenteditable]').click();
  await page.keyboard.press('Control+a'); await page.keyboard.type(String(steps)); await page.keyboard.press('Tab');
};
const chooseFile = async (file) => {
  await page.evaluate((file) => { window.__pickerQueue.push(file); }, file);
  const row = page.locator(`dialog [data-input="${audioNames[0]}"]`);
  await clickText(row.getByText('Choose…'));
  await row.locator('.file', { hasText: file }).waitFor({ timeout: 10000 });
};
const queue = (...entries) => page.evaluate((entries) => { window.__pickerQueue.push(...entries); }, entries);
// what the profile's model folder holds, by file name (a digest)
const stored = () => page.evaluate(async () => {
  let directory = await navigator.storage.getDirectory();
  try { for (const part of ['sound-match', 'model']) directory = await directory.getDirectoryHandle(part); } catch { return []; }
  const names = [];
  for await (const name of directory.keys()) names.push(name);
  return names.sort();
});
const holds = (names, model) => model.files.every(({ sha256 }) => names.includes(sha256));
const mono = (channels) => Float32Array.from(channels[0], (value, index) => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length);

// memory of the page's processes: the browser's own count of JS and WASM memory (page and workers), and per process
// kind the resident memory and what nvidia-smi says the process holds on the GPU
const cdp = await context.browser()?.newBrowserCDPSession().catch(() => null) ?? null;
const memory = async (stage) => {
  // a worker that is busy or parked never answers: it is given three seconds
  await Promise.all([page, ...page.workers()].map((target) => Promise.race([target.evaluate(() => globalThis.gc?.()).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))])));
  await page.waitForTimeout(1500);
  const processes = cdp ? (await cdp.send('SystemInfo.getProcessInfo').catch(() => ({ processInfo: [] }))).processInfo : [];
  const gpuUse = (() => {
    try {
      return Object.fromEntries(execFileSync('nvidia-smi', ['--query-compute-apps=pid,used_memory', '--format=csv,noheader,nounits'], { encoding: 'utf8' })
        .split('\n').filter(Boolean).map((line) => line.split(',').map((part) => Number(part.trim()))));
    } catch { return {}; }
  })();
  const rss = {};
  const gpu = {};
  for (const { type, id } of processes) {
    try {
      rss[type] = (rss[type] ?? 0) + Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${id}/status`, 'utf8'))?.[1] ?? 0) / 1024;
      if (gpuUse[id] !== undefined) gpu[type] = (gpu[type] ?? 0) + gpuUse[id];
    } catch { /* the process ended */ }
  }
  const taken = { stage, rssMiB: Object.fromEntries(Object.entries(rss).map(([type, value]) => [type, Math.round(value)])), gpuMiB: gpu };
  console.log(`memory after ${stage}: resident ${JSON.stringify(taken.rssMiB)} MiB, GPU ${JSON.stringify(taken.gpuMiB)} MiB`);
  return taken;
};

// One match: `start` begins it; returns the run's record, the directory it was posted, the `ready` that loaded its
// bundle (null when the bundle was already loaded in the worker), the model files requested meanwhile and the seconds.
const runs = [];
const match = async (label, model, start) => {
  const before = { records: await page.evaluate(() => window.__records.length), requests: requests.length, notices: await page.evaluate(() => window.__notices.length), replies: await page.evaluate(() => window.__smWorkers.flatMap(({ replies }) => replies).length) };
  const clicked = await page.evaluate(() => performance.now());
  await start();
  // a match ends in one new notice
  await page.waitForFunction((count) => window.__notices.length > count, before.notices, { timeout: 3 * 60 * 1000, polling: 100 }).catch(() => {});
  const toast = await page.evaluate((count) => window.__notices[count] ?? '', before.notices);
  const got = await page.evaluate(({ index, replies, dumped }) => {
    const record = window.__records[index];
    const run = window.__runs.at(-1);
    const ready = window.__smWorkers.flatMap((worker) => worker.replies).slice(replies).filter(({ type }) => type === 'ready').at(-1) ?? null;
    const loads = window.__smWorkers.flatMap((worker) => worker.posted).filter(({ type }) => type === 'load');
    const audio = run ? Object.values(run.feeds).find((value) => Array.isArray(value) && ArrayBuffer.isView(value[0])) : null;
    return { record: record ? { backend: record.backend, inferenceMs: record.inferenceMs, outputs: record.outputs, sampleRate: record.sampleRate, audio: record.audio } : null,
      root: run?.root ?? null, ready, loadRoot: loads.at(-1)?.root ?? null, reference: audio ? audio.map((channel) => Array.from(channel)) : null,
      // what the worker was posted, by input name, and what its last graph was fed
      dump: dumped && run && record ? { feeds: Object.fromEntries(Object.entries(run.feeds).map(([name, value]) => [name, Array.isArray(value) && ArrayBuffer.isView(value[0]) ? value.map((channel) => Array.from(channel)) : Array.from(value, Number)])),
        lastInputs: record.lastInputs, outputs: record.outputs } : null };
  }, { index: before.records, replies: before.replies, dumped: Parity });
  if (got.dump) {
    mkdirSync(`${out}parity`, { recursive: true });
    writeFileSync(`${out}parity/${Backend}-${model.modelId}.json`, JSON.stringify({ model: model.modelId, backend: got.record?.backend, ...got.dump }));
  }
  const fetched = requests.slice(before.requests).filter((path) => served.some((each) => each.files.some(({ file }) => path === fileUrl(each, file))));
  const distance = got.record && got.reference ? profileDistance(bandProfile(mono(got.reference), got.record.sampleRate), bandProfile(mono(got.record.audio), got.record.sampleRate)) : NaN;
  const result = { label, model: model.modelId, root: got.root, ready: got.ready, readySeconds: got.ready ? (got.ready.at - clicked) / 1000 : null, fetched, toast, distance,
    backend: got.record?.backend, inferenceMs: got.record?.inferenceMs, outputs: got.record?.outputs };
  runs.push(result);
  check(`${label}: the match created a device`, /^Created .* on a new track/.test(toast), toast.slice(0, 200));
  check(`${label}: the run was posted ${model.modelId}'s directory`, got.root === rootOf(model), String(got.root));
  if (got.ready) check(`${label}: the worker loaded files with ${model.modelId}'s manifest digests`, JSON.stringify(got.ready.graphs) === JSON.stringify(model.graphs) && got.loadRoot === rootOf(model), `${got.ready.graphs?.map((sha) => sha.slice(0, 12)).join(' ')} from ${got.loadRoot}`);
  check(`${label}: the model ran on ${Backend}`, got.record?.backend === Backend, got.record?.backend);
  check(`${label}: the match is within ${ProfileThresholdDb} dB of the sound (third-octave profile)`, distance <= ProfileThresholdDb, `${distance.toFixed(2)} dB`);
  console.log(`${label}: ${got.ready ? `ready ${result.readySeconds.toFixed(1)} s after the click (${got.ready.files.map(({ file, from }) => `${file} from ${from}`).join(', ')})` : 'bundle already loaded in the worker'}; inference ${(got.record?.inferenceMs / 1000).toFixed(1)} s; model files requested: ${fetched.join(' ') || 'none'}`);
  await closed();
  return result;
};
const integersEqual = (a, b) => Boolean(a?.outputs && b?.outputs) && Object.entries(a.outputs).filter(([, column]) => column.every(Number.isInteger)).every(([name, column]) => JSON.stringify(column) === JSON.stringify(b.outputs[name]));
const same = (a, b) => difference(a, b) <= SameBound && integersEqual(a, b);
const difference = (a, b) => (a?.outputs && b?.outputs ? Object.entries(a.outputs).reduce((most, [name, column]) => (column.length !== b.outputs[name]?.length ? Infinity
  : column.reduce((seen, value, index) => Math.max(seen, Math.abs(value - b.outputs[name][index])), most)), 0) : NaN);
const optionsMatch = (label, model, { file = null, steps = null } = {}) => match(label, model, async () => {
  await openDialog();
  if (steps !== null) await setSteps(steps);
  if (file !== null) await chooseFile(file);
  await clickButton(page, 'Match');
});
const memories = [];

const run = async () => {
  await openStart(page);
  check('the page is cross-origin isolated', await page.evaluate(() => crossOriginIsolated));
  await loadSurgeUi(page);
  memories.push(await memory('plugin loaded, no model'));

  // 1
  check(`1 default: the menu says the device runs ${A.modelName}`, (await shownModel()) === `Model: ${A.modelName}`, String(await shownModel()));
  check('1 default: no model file is stored yet', (await stored()).length === 0, (await stored()).join(' '));
  const first = await optionsMatch('1 default', A, { file: First, steps: Steps });
  check('1 default: every file of A was fetched from A\'s directory, none of B', A.files.every(({ file }) => first.fetched.includes(fileUrl(A, file))) && first.fetched.every((path) => path.startsWith(`/sound-match/${A.directory}`)), first.fetched.join(' '));
  const afterA = await stored();
  check('1 default: the profile stores A\'s files and nothing else', holds(afterA, A) && afterA.length === A.files.length, afterA.map((name) => name.slice(0, 12)).join(' '));
  memories.push(await memory('A loaded and run'));

  // 2
  const chosen = [{ model: A, run: first }];
  for (const model of others) {
    const stage = `2 choose ${model.modelId}`;
    const before = await stored();
    await chooseInMenu(model);
    check(`${stage}: the menu says the device runs ${model.modelName}`, (await shownModel()) === `Model: ${model.modelName}`, String(await shownModel()));
    if (model === B) {
      await keep('choice-menu');
      await openDialog();
      check(`${stage}: its dialog shows the sound chosen for A`, (await dialogFile(audioNames[0])) === First, String(await dialogFile(audioNames[0])));
      const selected = await page.evaluate(() => [...document.querySelectorAll('dialog [data-input="Model"] input')].map((input) => input.checked));
      check(`${stage}: the dialog's selector has it checked`, JSON.stringify(selected) === JSON.stringify([A, ...others].map((each) => each === model)), JSON.stringify(selected));
      await keep('choice-dialog');
      await clickButton(page, 'Cancel');
      await closed();
    }
    const made = await optionsMatch(stage, model, { steps: Steps });
    const fresh = model.files.filter(({ sha256 }) => !before.includes(sha256));
    check(`${stage}: its files the profile did not hold (${fresh.map(({ file }) => file).join(', ') || 'none'}) were fetched from its directory, nothing else`,
      JSON.stringify([...made.fetched].sort()) === JSON.stringify(fresh.map(({ file }) => fileUrl(model, file)).sort()), made.fetched.join(' ') || 'none');
    const after = await stored();
    const held = [...chosen.map((each) => each.model), model];
    check(`${stage}: the profile stores every file of ${held.map(({ modelId }) => modelId).join(', ')} and nothing else`, held.every((each) => holds(after, each)) && after.length === new Set(held.flatMap(({ files }) => files.map(({ sha256 }) => sha256))).size, after.map((name) => name.slice(0, 12)).join(' '));
    for (const earlier of chosen) {
      const apart = difference(earlier.run, made);
      if (copies(earlier.model, model)) console.log(`INFO  ${stage}: a copy of ${earlier.model.modelId}'s weights; largest event-column difference: ${apart}`);
      else check(`${stage}: its events are not ${earlier.model.modelId}'s (largest difference over every event column > 0)`, apart > 0, String(apart));
    }
    chosen.push({ model, run: made });
    memories.push(await memory(`${held.map(({ modelId }) => modelId).join(' + ')} used, ${model.modelId} run`));
  }
  const second = chosen[1].run;
  if (Parity) {
    for (const { model, run: made } of chosen) {
      const python = spawnSync('uv', [...PythonRuntime, `${here}feeds.py`, `${here}../../../packages/app/studio/public/sound-match/${model.directory}`, `${out}parity/${Backend}-${model.modelId}.json`, String(ParityBound)], { encoding: 'utf8' });
      const line = python.stdout.trim().split('\n').at(-1) ?? '';
      const compared = line.startsWith('{') ? JSON.parse(line) : null;
      made.parity = compared;
      check(`parity ${model.modelId} on ${Backend}: every event column within ${ParityBound} of Python on the CPU for the same feeds, integer columns equal`, compared?.pass === true,
        compared ? `largest difference ${compared.worst}, integer columns ${compared.integersEqual ? 'equal' : 'DIFFER'}; what the last graph was fed differs by ${JSON.stringify(compared.lastGraphFed)}` : python.stderr.slice(-400));
      if (compared) console.log(`parity ${model.modelId} on ${Backend}, by column: ${JSON.stringify(compared.columns)}`);
    }
    return;
  }

  // 3
  await openDialog();
  await clickText(page.locator('dialog [data-input="Model"]').getByText(A.modelName, { exact: true }));
  await page.waitForFunction(() => document.querySelector('dialog[open] [data-input="Model"] input')?.checked === true, null, { timeout: 15000 }).catch(() => {});
  check('3 back to A: the dialog reopened for A with the sound and the steps A was matched with', (await dialogFile(audioNames[0])) === First && (await dialogSteps()) === String(Steps), `${await dialogFile(audioNames[0])}, steps ${await dialogSteps()}`);
  const third = await match('3 back to A', A, () => clickButton(page, 'Match'));
  check(`3 back to A: ${Hold ? 'A was still loaded' : 'A was loaded again from storage'}, no model file was fetched`, third.fetched.length === 0 && (Hold || third.ready?.files.every(({ from }) => from === 'storage') === true), `${third.fetched.join(' ')} ${JSON.stringify(third.ready?.files)}`);
  check(`3 back to A: the events equal run 1's, largest difference <= ${SameBound}, integer columns equal`, same(first, third), String(difference(first, third)));
  check(`3 back to A: the menu says ${A.modelName}`, (await shownModel()) === `Model: ${A.modelName}`, String(await shownModel()));
  const afterBack = await stored();
  check('3 back to A: the profile still stores every file of every model', [A, ...others].every((each) => holds(afterBack, each)), afterBack.map((name) => name.slice(0, 12)).join(' '));
  memories.push(await memory('back on A, run'));

  // 4
  await chooseInMenu(B);
  await page.waitForTimeout(1000);
  await queue(First);
  const quickB = await match('4 quick, one file, B chosen', B, async () => { await openMenu(); await clickItem('Match an audio file'); });
  check(`4 quick: the one-file entry on B gives run 2's events, largest difference <= ${SameBound}, integer columns equal`, same(second, quickB), String(difference(second, quickB)));
  await queue([First, Second]);
  const rolesB = await match('4 quick, two files, B chosen', B, async () => { await openMenu(); await clickItem('Match a reference and a control sound'); });
  check('4 quick: the two-file entry names both roles', /with .* as reference, .* as control sound/.test(rolesB.toast), rolesB.toast.slice(0, 200));

  // 5
  await chooseInMenu(Last);
  await page.keyboard.press('Control+s');
  await page.locator('dialog input[type=text]').waitFor({ timeout: 10000 });
  await page.keyboard.press('Control+a'); await page.keyboard.type('choice-check');
  await clickButton(page, 'Save');
  await closed();
  await page.waitForTimeout(2000);
  await page.close();
  page = await newPage(context, { gpu: Backend === 'webgpu', runSteps: Steps });
  await openStart(page);
  await page.keyboard.press('Control+o');
  await clickText(page.getByText('choice-check', { exact: true }).first());
  await soundMatchButton(page).last().waitFor({ timeout: 300000 });
  await page.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 120000 });
  // a project with an armed instrument track opens upstream's MIDI prompt, a modal over the studio
  const later = page.getByText('Not now', { exact: true });
  if (await later.waitFor({ timeout: 5000 }).then(() => true, () => false)) { await clickText(later); await closed(); }
  await page.waitForTimeout(1500);
  check(`5 reload: the opened project's device still says ${Last.modelName}`, (await shownModel()) === `Model: ${Last.modelName}`, String(await shownModel()));
  await queue(First);
  const reloaded = await match('5 reload, one file', Last, async () => { await openMenu(); await clickItem('Match an audio file'); });
  check('5 reload: the new session read the model\'s files from storage, no model file was fetched', reloaded.fetched.length === 0 && reloaded.ready?.files.every(({ from }) => from === 'storage') === true, `${reloaded.fetched.join(' ')} ${JSON.stringify(reloaded.ready?.files)}`);
  memories.push(await memory(`after reload, ${Last.modelId} only`));

  // 6
  const junk = 'f'.repeat(64);
  await page.evaluate(async (name) => {
    let directory = await navigator.storage.getDirectory();
    for (const part of ['sound-match', 'model']) directory = await directory.getDirectoryHandle(part);
    const writable = await (await directory.getFileHandle(name, { create: true })).createWritable();
    await writable.write(new Uint8Array([1, 2, 3])); await writable.close();
  }, junk);
  const gone = `**/sound-match/${B.directory}manifest.json`;
  await context.route(gone, (route) => route.fulfill({ status: 404, body: 'not found' }));
  await chooseInMenu(A);
  const notesBefore = consoleNotes.length;
  await queue(First);
  await match('6 manifest, B\'s answers 404, A matched', A, async () => { await openMenu(); await clickItem('Match an audio file'); });
  const kept = await stored();
  check(`6 manifest: with ${B.modelId}'s manifest unreadable nothing stored was deleted`, [A, ...others].every((each) => holds(kept, each)) && kept.includes(junk), kept.map((name) => name.slice(0, 12)).join(' '));
  check('6 manifest: and it is said', consoleNotes.slice(notesBefore).some((note) => note.includes('not tidied')), consoleNotes.slice(notesBefore).join(' | '));
  await context.unroute(gone);
  await queue(First);
  await match('6 manifest, every manifest answers, A matched', A, async () => { await openMenu(); await clickItem('Match an audio file'); });
  const tidied = await stored();
  check('6 manifest: once every manifest answers, the file no manifest names is removed and every model\'s stay', [A, ...others].every((each) => holds(tidied, each)) && !tidied.includes(junk), tidied.map((name) => name.slice(0, 12)).join(' '));
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
};
const write = () => writeFileSync(resultPath, `${JSON.stringify({ title, origin, backend: Backend, steps: Steps, workerHolds: Hold ? 'every bundle' : 'one bundle', plugin: made.pluginSha256,
  models: served.map(({ modelId, modelName, directory, pin, files }) => ({ modelId, modelName, directory, release: pin.tag, source: pin.source, standInFor: pin.standInFor, manifestSha256: pin.manifestSha256, files })),
  runs: runs.map(({ outputs, ...rest }) => rest), memories }, null, 1)}\n`);
const end = async () => { write(); console.log(`result: ${resultPath}`); await context.close().catch(() => {}); rmSync(profile, { recursive: true, force: true }); };
await run().catch(async (error) => { await page.screenshot({ path: `${out}choice-failure.png` }).catch(() => {}); await end(); await guard(null, title)(error); });
await end();
await finish(null, title);
