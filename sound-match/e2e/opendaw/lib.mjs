// Shared harness for the Sound Match checks: launch, stubs, UI steps on the built studio, asserts, the run's dataset.
// HEADED=1 launches a visible Chromium (needs a display).
import { chromium } from 'playwright';
import * as lancedb from '@lancedb/lancedb';
import * as arrow from 'apache-arrow';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { spawnSync } from 'node:child_process';

export const here = new URL('.', import.meta.url).pathname;
export const out = `${here}out/`;
mkdirSync(out, { recursive: true });
export const origin = process.env.STUDIO_URL ?? 'http://localhost:8080';
export const PluginName = 'Surge XT 1.3.4 (Sound Match)';

// Where the model runs and for how many sampler steps, set here and nowhere else. A local run uses the GPU: WebGPU in
// headless Chromium, 20 steps. CI has no GPU: WASM at CiSteps. SM_BACKEND and SM_STEPS override both, which is how
// the WASM path is checked locally, at CiSteps. A long run, for the checks that interrupt one, is LongSteps.
export const CiSteps = 5;
export const Backend = process.env.SM_BACKEND ?? (process.env.CI ? 'wasm' : 'webgpu');
export const Steps = Number(process.env.SM_STEPS ?? (process.env.CI ? CiSteps : 20));
export const LongSteps = Steps * 25;
// The plugin's clock and random bytes are pinned for every match of the checks: the worker's `renderSeed`, the seed
// of the headless run's trusted renderer. Surge XT starts its oscillators from the wall clock, so without a seed two
// renders of one prediction differ (measured on reference.wav: 5.16 to 6.66 dB at 5 steps, 3.61 to 4.50 at 20). The
// studio itself sends no seed. SM_RENDER_SEED names another seed, or `real` for what the studio does.
export const RenderSeed = process.env.SM_RENDER_SEED === 'real' ? null : Number(process.env.SM_RENDER_SEED ?? 0);
// The match of a run under this many steps is scored and not judged: at 5 steps the score sits on the threshold
// whatever the clock (seeds 0 to 9: 5.35 to 6.40 dB, median 6.04), so one seed's pass or fail says nothing. Match
// quality is judged by the headless run, at the bundle's own step count, over seeds (e2e/headless/samples.json).
export const JudgedFromSteps = 20;

// ---- what the checks load ----
// The model bundle must be the one sound-match/bundle.sh installed: the release sound-match/bundle/bundle.pin names, or
// one built from the carve commit sound-match/carve.pin names. The plugin bundle must be the one sound-match/plugin.pin
// names. A run states both; anything else is refused before a page opens.
const publicDir = `${here}../../../packages/app/studio/public/sound-match/`;
const pin = (file) => Object.fromEntries(readFileSync(`${here}../../${file}`, 'utf8').split('\n').filter((line) => /^\w+=/.test(line)).map((line) => line.split(/=(.*)/s).slice(0, 2)));
const sha256 = (path) => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
});
// the directory of the model a new device runs: the registry's first row
export const defaultDirectory = JSON.parse(readFileSync(`${publicDir}synths.json`, 'utf8'))[0].model;
export const provenance = async () => {
  const carve = pin('carve.pin');
  const bundle = pin('bundle/bundle.pin');
  const plugin = pin('plugin.pin');
  let made;
  try { made = JSON.parse(readFileSync(`${publicDir}model/PROVENANCE.json`, 'utf8')); } catch { throw new Error('no model bundle made by sound-match/bundle.sh (model/PROVENANCE.json is missing)'); }
  const manifestSha256 = await sha256(`${publicDir}model/manifest.json`);
  if (made.manifestSha256 !== manifestSha256) throw new Error('the model bundle is not the one sound-match/bundle.sh made: manifest.json does not match PROVENANCE.json');
  if (made.release !== undefined) {
    if (made.release !== bundle.tag || manifestSha256 !== bundle.manifestSha256) throw new Error(`the model bundle is release ${made.release}, bundle.pin names ${bundle.tag}`);
  } else if (made.carveRepo !== carve.repo || made.carveCommit !== carve.commit) throw new Error(`the model bundle was made from ${made.carveRepo} ${made.carveCommit}, carve.pin names ${carve.repo} ${carve.commit}`);
  for (const [file, digest] of Object.entries(made.files)) {
    if (await sha256(`${publicDir}model/${file}`) !== digest) throw new Error(`model/${file} does not match PROVENANCE.json`);
  }
  const pluginSha256 = await sha256(`${publicDir}plugin-ui/${plugin.PLUGIN_FILE}`).catch(() => null);
  if (pluginSha256 !== plugin.PLUGIN_SHA256) throw new Error(`the plugin bundle is ${pluginSha256 ?? 'missing'}, plugin.pin names ${plugin.PLUGIN_SHA256} (sound-match/plugin.sh)`);
  const installed = { source: made.release !== undefined ? `release ${made.release}` : `${made.carveRepo} at ${made.carveCommit}`, manifestSha256, pluginSha256 };
  if (defaultDirectory === 'model/') return installed;
  // a new device runs the registry's first row: when that is not model/, the run is stated as that model's bundle
  const other = JSON.parse(readFileSync(`${publicDir}${defaultDirectory}PROVENANCE.json`, 'utf8'));
  const pinned = pin(`bundle/models/${other.modelId}.pin`);
  const otherSha256 = await sha256(`${publicDir}${defaultDirectory}manifest.json`);
  if (other.manifestSha256 !== otherSha256 || pinned.manifestSha256 !== otherSha256) throw new Error(`${defaultDirectory} is not the bundle bundle/models/${other.modelId}.pin names`);
  for (const [file, digest] of Object.entries(other.files)) {
    if (await sha256(`${publicDir}${defaultDirectory}${file}`) !== digest) throw new Error(`${defaultDirectory}${file} does not match PROVENANCE.json`);
  }
  return { source: `${other.modelName}, ${other.release !== undefined ? `release ${other.release}` : other.source}`, manifestSha256: otherSha256, pluginSha256 };
};

// ---- evidence of a real match ----
// Only for a match of the real bundle, rendered by the real plugin, on a real input sound: a Lance dataset and,
// beside it, a zip of plain folders to listen to. Nothing else writes either.
// The one metric, fixed before any run: the third-octave profile distance between the sound the model heard and the
// clip the plugin rendered. Per band (24 bands, 50 Hz to 12.8 kHz) the long-term level in dB relative to the
// loudest band, floored at -60; the distance is the mean absolute difference. 6 dB is the bound the v1 suite used
// for "the same sound". A sample above it fails and is reported by name; the threshold is not tuned to a run.
export const ProfileThresholdDb = 6;
const fft = (re, im) => {
  const size = re.length;
  for (let index = 1, reversed = 0; index < size; index++) {
    let bit = size >> 1;
    for (; reversed & bit; bit >>= 1) reversed ^= bit;
    reversed ^= bit;
    if (index < reversed) { [re[index], re[reversed]] = [re[reversed], re[index]]; [im[index], im[reversed]] = [im[reversed], im[index]]; }
  }
  for (let length = 2; length <= size; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    for (let start = 0; start < size; start += length) {
      for (let offset = 0; offset < length / 2; offset++) {
        const [cos, sin] = [Math.cos(angle * offset), Math.sin(angle * offset)];
        const [a, b] = [start + offset, start + offset + length / 2];
        const [x, y] = [re[b] * cos - im[b] * sin, re[b] * sin + im[b] * cos];
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
      }
    }
  }
};
export const bandProfile = (samples, sampleRate) => {
  const [size, hop] = [8192, 4096];
  const edges = Array.from({ length: 25 }, (_, index) => 50 * 2 ** (index / 3));
  const energy = new Float64Array(edges.length - 1);
  for (let start = 0; start + size <= samples.length; start += hop) {
    const re = Float64Array.from({ length: size }, (_, index) => samples[start + index] * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1))));
    const im = new Float64Array(size);
    fft(re, im);
    for (let bin = 1; bin < size / 2; bin++) {
      const frequency = (bin * sampleRate) / size;
      if (frequency < edges[0] || frequency >= edges.at(-1)) continue;
      energy[Math.min(energy.length - 1, Math.floor(3 * Math.log2(frequency / 50)))] += re[bin] * re[bin] + im[bin] * im[bin];
    }
  }
  const db = Array.from(energy, (value) => 10 * Math.log10(value + 1e-12));
  const top = Math.max(...db);
  return db.map((value) => Math.max(value - top, -60));
};
export const profileDistance = (a, b) => a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length;
const mono = (channels) => Float32Array.from(channels[0], (value, index) => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length);
const rms = (samples) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / Math.max(1, samples.length));
const wav = (path, channels, sampleRate) => {
  const frames = channels[0].length;
  const data = Buffer.alloc(frames * channels.length * 2);
  for (let frame = 0; frame < frames; frame++) for (let channel = 0; channel < channels.length; channel++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channels[channel][frame])) * 32767), (frame * channels.length + channel) * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels.length, 22); header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * channels.length * 2, 28);
  header.writeUInt16LE(channels.length * 2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
  writeFileSync(path, Buffer.concat([header, data]));
};
// The run `index` of a page: the worker's record, and what it was fed by input name (audio as its channels)
export const runOf = (page, index) => page.evaluate((index) => {
  const record = window.__records[index];
  const { feeds = {} } = window.__runs[index] ?? {};
  const plain = (value) => (Array.isArray(value) && value.some((each) => ArrayBuffer.isView(each) || Array.isArray(each)) ? value.map((each) => Array.from(each, Number)) : Array.from(value, Number));
  return { record: { ...record, state: undefined }, feeds: Object.fromEntries(Object.entries(feeds).map(([name, value]) => [name, typeof value === 'number' ? value : plain(value)])) };
}, index);

const f32 = () => new arrow.List(new arrow.Field('item', new arrow.Float32(), true));
const f64 = () => new arrow.List(new arrow.Field('item', new arrow.Float64(), true));
const EvidenceSchema = () => new arrow.Schema([
  new arrow.Field('probe', new arrow.Utf8()), new arrow.Field('sample', new arrow.Utf8()), new arrow.Field('written_at', new arrow.Utf8()), new arrow.Field('run_id', new arrow.Utf8()),
  new arrow.Field('bundle_source', new arrow.Utf8()), new arrow.Field('manifest_sha256', new arrow.Utf8()), new arrow.Field('plugin_sha256', new arrow.Utf8()),
  new arrow.Field('backend', new arrow.Utf8()), new arrow.Field('inference_ms', new arrow.Float64()), new arrow.Field('sample_rate', new arrow.Int32()), new arrow.Field('frames', new arrow.Int32()),
  new arrow.Field('metric', new arrow.Utf8()), new arrow.Field('metric_value', new arrow.Float64()), new arrow.Field('threshold', new arrow.Float64()), new arrow.Field('passed', new arrow.Bool()),
  // value inputs and the event columns as JSON by name; the two lists the host built from the columns
  new arrow.Field('input_values', new arrow.Utf8()), new arrow.Field('event_columns', new arrow.Utf8()),
  new arrow.Field('param_id', f64()), new arrow.Field('param_value', f64()), new arrow.Field('param_time', f64()),
  new arrow.Field('note_type', f64()), new arrow.Field('note_time', f64()), new arrow.Field('note_key', f64()), new arrow.Field('note_velocity', f64()),
  // the sound the model heard (its first audio input) and the clip the plugin rendered
  new arrow.Field('reference_left', f32()), new arrow.Field('reference_right', f32()), new arrow.Field('audio_left', f32()), new arrow.Field('audio_right', f32()),
]);
// samples: [{ name, run }] with run from runOf. Writes out/lance/<probe>.lance and out/<probe>-samples.zip (also to
// $SAMPLES_ZIP when set), records one check per sample, and returns the two paths.
export const writeEvidence = async (probe, samples, made, referenceInput) => {
  const column = (list, field) => list.map((event) => Number(event[field] ?? 0));
  const folder = `${out}samples/${probe}`;
  rmSync(folder, { recursive: true, force: true });
  const rows = [];
  const index = [];
  for (const { name, run: { record, feeds } } of samples) {
    const reference = feeds[referenceInput];
    const distance = profileDistance(bandProfile(mono(reference), record.sampleRate), bandProfile(mono(record.audio), record.sampleRate));
    const passed = distance <= ProfileThresholdDb;
    const steps = Number(feeds.steps?.[0] ?? feeds.steps ?? NaN);
    const judged = !(steps < JudgedFromSteps);
    const seeded = record.renderSeed === null ? 'the real clock' : `render seed ${record.renderSeed}`;
    if (judged) check(`sample ${name}: the rendered match is within ${ProfileThresholdDb} dB of the sound the model heard (third-octave profile, ${seeded})`, passed, `${distance.toFixed(2)} dB`);
    else console.log(`NOT JUDGED  sample ${name}: ${distance.toFixed(2)} dB from the sound the model heard at ${steps} steps (${seeded}); judged from ${JudgedFromSteps} steps`);
    const values = Object.fromEntries(Object.entries(feeds).filter(([, value]) => typeof value === 'number' || (value.length === 1 && typeof value[0] === 'number')).map(([key, value]) => [key, typeof value === 'number' ? value : value[0]]));
    const metrics = { metric: 'third-octave profile distance, dB', value: distance, threshold: ProfileThresholdDb, passed, judged, steps, renderSeed: record.renderSeed,
      referenceRms: rms(mono(reference)), matchRms: rms(mono(record.audio)), backend: record.backend, inferenceMs: record.inferenceMs, ...made };
    mkdirSync(`${folder}/${name}`, { recursive: true });
    wav(`${folder}/${name}/reference.wav`, reference, record.sampleRate);
    wav(`${folder}/${name}/match.wav`, record.audio, record.sampleRate);
    writeFileSync(`${folder}/${name}/params.json`, `${JSON.stringify({ inputs: values, parameters: record.events.parameters, notes: record.events.notes }, null, 1)}\n`);
    writeFileSync(`${folder}/${name}/metrics.json`, `${JSON.stringify(metrics, null, 1)}\n`);
    index.push({ sample: name, metric: metrics.metric, value: distance, threshold: ProfileThresholdDb, result: !judged ? 'not judged' : passed ? 'pass' : 'FAIL', backend: record.backend });
    rows.push({ probe, sample: name, written_at: new Date().toISOString(), run_id: record.runId, bundle_source: made.source, manifest_sha256: made.manifestSha256, plugin_sha256: made.pluginSha256,
      backend: record.backend, inference_ms: record.inferenceMs, sample_rate: record.sampleRate, frames: record.frames,
      metric: metrics.metric, metric_value: distance, threshold: ProfileThresholdDb, passed,
      input_values: JSON.stringify(values), event_columns: JSON.stringify(record.outputs),
      param_id: column(record.events.parameters, 'param_id'), param_value: column(record.events.parameters, 'value'), param_time: column(record.events.parameters, 'time'),
      note_type: column(record.events.notes, 'type'), note_time: column(record.events.notes, 'time'), note_key: column(record.events.notes, 'key'), note_velocity: column(record.events.notes, 'velocity'),
      reference_left: reference[0], reference_right: reference.at(-1), audio_left: record.audio[0], audio_right: record.audio[1] });
  }
  writeFileSync(`${folder}/index.json`, `${JSON.stringify({ probe, ...made, samples: index }, null, 1)}\n`);
  writeFileSync(`${folder}/index.md`, [`# ${probe}`, '', `Bundle ${made.source}, manifest ${made.manifestSha256}, plugin ${made.pluginSha256}.`, '',
    '| Sample | Metric | Value | Threshold | Result |', '| --- | --- | --- | --- | --- |',
    ...index.map((row) => `| ${row.sample} | ${row.metric} | ${row.value.toFixed(2)} | ${row.threshold} | ${row.result} |`), ''].join('\n'));
  const zip = `${out}${probe}-samples.zip`;
  rmSync(zip, { force: true });
  const zipped = spawnSync('zip', ['-q', '-r', zip, probe], { cwd: `${out}samples` });
  if (zipped.status !== 0) throw new Error(`zip failed: ${zipped.stderr}`);
  if (process.env.SAMPLES_ZIP) copyFileSync(zip, process.env.SAMPLES_ZIP);
  const directory = `${out}lance`;
  mkdirSync(directory, { recursive: true });
  const database = await lancedb.connect(directory);
  if ((await database.tableNames()).includes(probe)) await (await database.openTable(probe)).add(rows);
  else await database.createTable(probe, rows, { schema: EvidenceSchema() });
  return { dataset: `${directory}/${probe}.lance`, zip: process.env.SAMPLES_ZIP ?? zip };
};

// ---- assertions: every check is recorded, finish() prints them and sets the exit code ----
const checks = [];
export const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  [${detail}]`}`);
  return Boolean(pass);
};
// passCode: what to exit with when nothing failed (77 when a part was skipped)
export const finish = async (browser, title, passCode = 0) => {
  const failed = checks.filter(({ pass }) => !pass);
  console.log(`\n${title}: ${checks.length - failed.length} passed, ${failed.length} failed`);
  await browser?.close();
  process.exit(failed.length === 0 ? passCode : 1);
};
export const guard = (browser, title) => async (error) => {
  check(`${title} ran to the end`, false, String(error?.stack ?? error).slice(0, 600));
  await finish(browser, title);
};

// What gives headless Chromium the hardware adapter on Linux: without --use-angle=vulkan and the Vulkan feature,
// --enable-unsafe-webgpu alone hands out SwiftShader.
// WEBGPU_ARGS replaces them (other platforms; an empty value launches with none).
export const GpuArgs = process.env.WEBGPU_ARGS?.split(' ').filter(Boolean) ?? ['--enable-unsafe-webgpu', '--use-angle=vulkan', '--enable-features=Vulkan'];

// gpu (the default when Backend is webgpu) launches with GpuArgs and leaves navigator.gpu in place; otherwise the pages get no WebGPU.
// runSteps cuts every run to that many steps, for a check of an entry that sends the bundle's own count.
// realPicker leaves the browser's own file chooser in place (chooser.mjs drives it); it needs a headed browser, and
// the portal off so the chooser is a window of the browser's display.
export const launch = async ({ headed = process.env.HEADED === '1', storage, gpu = Backend === 'webgpu', realPicker = false, runSteps = null } = {}) => {
  const made = await provenance();
  console.log(`bundle: ${made.source}, manifest ${made.manifestSha256}; plugin ${made.pluginSha256}`);
  if (headed && !process.env.DISPLAY) throw new Error('HEADED=1 needs a display (run through e2e/opendaw/run.sh or xvfb-run)');
  const browser = await chromium.launch({
    headless: !headed,
    ...(realPicker ? { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'disabled:', GTK_USE_PORTAL: '0' } } : {}),
    args: ['--autoplay-policy=no-user-gesture-required', ...(headed ? ['--window-size=1640,1100'] : []), ...(gpu ? GpuArgs : [])],
  });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ...(storage ? { storageState: storage } : {}) });
  const page = await newPage(context, { gpu, realPicker, runSteps });
  return { browser, context, page, headed, gpu, made };
};

export const newPage = async (context, { gpu = Backend === 'webgpu', realPicker = false, runSteps = null } = {}) => {
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (error) => { page.errors.push(error.message); console.log('[pageerror]', error.message.slice(0, 300)); });
  page.on('console', (message) => {
    const text = message.text();
    if (process.env.VERBOSE) console.log(`[${message.type()}]`, text.slice(0, 300));
  });
  // the fixture sounds beside this file, by name: reference.wav and second.wav
  await page.route('**/e2e-fixture/*.wav', (route) => route.fulfill({ path: `${here}${basename(new URL(route.request().url()).pathname)}`, contentType: 'audio/wav' }));
  // openDAW's own servers may be unreachable; the instrument list waits on them
  await page.route(/https:\/\/(api|assets)\.opendaw\.studio\/.*/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]', headers: { 'access-control-allow-origin': '*' },
  }));
  await page.addInitScript(({ keepGpu, threads, realPicker, runSteps, renderSeed, hold }) => {
    // the app's "auto" backend takes any adapter, and without GpuArgs that is none or SwiftShader, far slower than WASM
    if (!keepGpu) Object.defineProperty(navigator, 'gpu', { value: undefined });
    performance.setResourceTimingBufferSize(100000);
    // each open takes the next name of window.__pickerQueue, reference.wav when it is empty
    window.__pickerQueue = [];
    // the real chooser is only watched: each call, whether a user gesture was live, and how it ended
    window.__pickerCalls = [];
    const nativePicker = window.showOpenFilePicker;
    window.showOpenFilePicker = realPicker ? (...options) => {
      const call = { active: navigator.userActivation.isActive };
      window.__pickerCalls.push(call);
      return nativePicker.apply(window, options).then((handles) => { call.files = handles.map(({ name }) => name); return handles; },
        (error) => { call.error = `${error.name}: ${error.message}`; throw error; });
    } : async (options) => {
      // an entry of the queue is one name, or the names picked together in a chooser that takes several
      const names = [window.__pickerQueue.shift() ?? 'reference.wav'].flat();
      window.__pickerCalls.push({ multiple: options?.multiple === true, files: names });
      return names.map((name) => ({ name, getFile: async () => new File([await (await fetch(`/e2e-fixture/${name}`)).arrayBuffer()], name) }));
    };
    // a build without the File System Access API falls back to an <input type=file>, which no script can fill
    window.__pickerStubbed = true;
    // tap whatever reaches the speakers
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...rest) {
      if (target instanceof AudioDestinationNode) {
        if (!window.__tap) {
          const tap = window.__tap = target.context.createAnalyser();
          tap.fftSize = 8192;
          tap.smoothingTimeConstant = 0;
          window.__audioContext = target.context;
        }
        // every node that plays to that output, an audition's source included
        if (target.context === window.__tap.context) connect.call(this, window.__tap);
      }
      return connect.call(this, target, ...rest);
    };
    window.__rms = () => {
      const data = new Float32Array(8192);
      window.__tap.getFloatTimeDomainData(data);
      return Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
    };
    window.__spectrum = () => {
      const data = new Float32Array(window.__tap.frequencyBinCount);
      window.__tap.getFloatFrequencyData(data);
      return Array.from(data.slice(0, 1024));
    };
    // keep every worker record (the studio only keeps part of it), and per Sound Match worker what was posted to it,
    // what it replied (progress aside) and the errors it raised: window.__smWorkers, one entry per worker created
    const NativeWorker = window.Worker;
    window.__records = [];
    window.__runs = [];
    window.__smWorkers = [];
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        super(url, options);
        this.__url = new URL(String(url), location.href).href;
        // the dev server's url of the worker's entry, or its chunk in a production build
        if (String(url).includes('/sound-match/') || /\/assets\/worker-[\w-]+\.js/.test(String(url))) {
          const log = this.__log = { posted: [], replies: [], errors: [], progress: null };
          window.__smWorkers.push(log);
          this.addEventListener('message', ({ data }) => {
            if (data?.type === 'complete') window.__records.push(data.record);
            if (data?.type === 'progress') log.progress = data.message;
            // graphs: the digests of the manifest a `ready` answers with, which the worker held every loaded file to
            else log.replies.push({ type: data?.type, message: data?.message, files: data?.files, notices: data?.notices, at: performance.now(),
              graphs: data?.manifest?.graphs?.map(({ sha256 }) => sha256) });
          });
          this.addEventListener('error', (event) => log.errors.push({ message: event.message, at: performance.now() }));
        }
      }
      terminate() {
        if (this.__log) this.__log.terminated = performance.now();
        return super.terminate();
      }
      postMessage(message, ...rest) {
        this.__log?.posted.push({ type: message?.type, root: message?.root, at: performance.now() });
        // SM_THREADS: the load names ORT's thread count, as the worker's `load` message allows; the UI itself never does
        if (this.__log && threads && message?.type === 'load') message = { ...message, threads };
        // SM_HOLD=1: the worker keeps every bundle it loaded, which the studio never asks for
        if (this.__log && hold && message?.type === 'load') message = { ...message, hold: true };
        // window.__runSteps does the same from inside a check, for the runs after it is set
        const cut = window.__runSteps ?? runSteps;
        if (this.__log && cut !== null && message?.type === 'run' && message.feeds.steps !== undefined) message = { ...message, feeds: { ...message.feeds, steps: [cut] } };
        // the checks pin the plugin's clock, as the worker's `run` message allows; the UI itself never does
        if (this.__log && renderSeed !== null && message?.type === 'run') message = { ...message, renderSeed };
        // what a run was fed, by input name, for the dataset of the run
        if (this.__log && message?.type === 'run') window.__runs.push({ feeds: message.feeds, backend: message.backend, url: this.__url, root: message.root });
        return super.postMessage(message, ...rest);
      }
    };
  }, { keepGpu: gpu, threads: process.env.SM_THREADS ? Number(process.env.SM_THREADS) : null, realPicker, runSteps, renderSeed: RenderSeed, hold: process.env.SM_HOLD === '1' });
  return page;
};

export const shot = (page, name) => page.screenshot({ path: `${out}${name}.png` }).catch(() => {});

// The start page: booting the studio lands in a project that holds one WebCLAP instrument
export const openStart = async (page) => {
  await page.goto(`${origin}/`, { waitUntil: 'load' });
  if (!(await page.evaluate(() => crossOriginIsolated))) throw new Error('the studio is not cross-origin isolated');
  await page.waitForURL('**/create', { timeout: 120000 });
  await page.getByText('Load Plugin').first().waitFor({ timeout: 30000 });
  // a first project opens upstream's tour prompt, a modal over the studio
  const later = page.getByText('Not now', { exact: true });
  if (await later.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    // the button is a label over its input: clicked where it is
    const box = await later.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await later.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  }
};

// The device's own Load button for a synth of the registry: the plugin is downloaded once and reports itself
export const loadPluginUi = async (page, name, vendor) => {
  const box = await page.getByText(`Load ${name}`, { exact: true }).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await soundMatchButton(page).waitFor({ timeout: 300000 });
  await page.waitForFunction((vendor) => document.body.innerText.includes(vendor), vendor, { timeout: 120000 });
};
export const loadSurgeUi = (page) => loadPluginUi(page, PluginName, 'Surge Synth Team');
// the device's Sound Match menu button
export const soundMatchButton = (page) => page.locator('.button-label', { hasText: /^Sound Match$/ });

export const clickButton = async (page, text) => {
  const box = await page.getByText(text, { exact: true }).last().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

// Sound Match > Match with options: set value rows by caption, choose the sound of the first audio row, press Match.
// It returns when the match has started; matchResult waits for its end.
export const startOptionsMatch = async (page, settings = { steps: Steps }, file = 'reference.wav') => {
  await soundMatchButton(page).click(); await page.waitForTimeout(600);
  const item = await page.getByText('Match with options', { exact: false }).first().boundingBox();
  await page.mouse.click(item.x + 20, item.y + 6);
  await page.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
  for (const [name, value] of Object.entries(settings)) {
    await page.locator(`dialog [data-input="${name}"] [contenteditable]`).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type(String(value));
    await page.keyboard.press('Tab');
  }
  await page.evaluate((file) => { window.__pickerQueue.push(file); }, file);
  const row = page.locator('dialog [data-input]', { hasText: 'Choose…' }).first();
  const choose = await row.getByText('Choose…').boundingBox();
  await page.mouse.click(choose.x + choose.width / 2, choose.y + choose.height / 2);
  await row.locator('.file', { hasText: file }).waitFor({ timeout: 10000 });
  await clickButton(page, 'Match');
};
// the notice a match ends in: "Created <label> on a new track ..." or "Sound Match failed: ..."
export const matchResult = async (page, timeout = 60 * 60 * 1000) => {
  await page.waitForFunction((source) => new RegExp(source).test(document.body.innerText), DialogPattern.source, { timeout, polling: 200 });
  return (await page.evaluate(() => document.body.innerText)).match(DialogPattern)?.[0] ?? '';
};
// The Sound Match worker among the page's workers: the newest one running the script that was posted the last
// run. Found by url, never by asking it: a worker inside a graph run answers late.
export const soundMatchWorker = async (page) => {
  const url = await page.evaluate(() => window.__runs.at(-1)?.url ?? null);
  return page.workers().filter((worker) => worker.url() === url).at(-1) ?? null;
};

// the last two: a match that cannot be heard (src/sound-match/Verdict.ts)
export const DialogPattern = /(Created [^\n]* on a new track[^\n]*|Sound Match failed[^\n]*|Silent match:[^\n]*|Match without a held note:[^\n]*)/;
