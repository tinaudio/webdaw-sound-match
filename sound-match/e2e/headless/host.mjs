#!/usr/bin/env node
// The production path with no UI: the built studio served by `vite preview`, headless Chromium, the worker chunk the
// studio ships, created as the studio creates it and sent the messages the studio sends (`load` with no fields, then
// `run`), the pinned bundle at the studio's own /sound-match/model/, the pinned module.wasm. WebGPU by default.
//   node host.mjs --run <dir written by inputs.py> [--backend webgpu|wasm] [--steps <n>] [--only <name,name>] [--cases]
//                 [--render-seed <n>|real] [--renders <seed|real,...>]
// A sample that names a backend runs on it whatever --backend says. --steps gives every sample that step count. --cases also runs the failure
// cases, which assert and write nothing. Exit code 1 when a sample got no record or a case did not fail as it must.
// The plugin's clock and random bytes are pinned (the worker's `renderSeed`) to samples.json's trustedRenderSeed;
// --render-seed names another seed, or `real` for what the studio does: no seed, the real clock.
// --renders is the spread measurement (spread.py): every sample is matched once per entry and each render is kept
// under <sample>/renders/<backend>-<steps>/; the sample's own files are left alone.
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Pins, digest, fetchBundle, fetchModule, verifyBundle } from './artifacts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const studio = join(here, '../../../packages/app/studio');
const dist = join(studio, 'dist');
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const run = option('--run');
const backend = option('--backend') ?? 'webgpu';
const steps = option('--steps') === undefined ? undefined : Number(option('--steps'));
const only = option('--only')?.split(',');
// null: no seed is sent, the plugin reads the real clock
const seedOf = (entry) => (entry === 'real' ? null : Number(entry));
const declaration = JSON.parse(readFileSync(join(here, 'samples.json'), 'utf8'));
if (!run || !existsSync(run)) throw new Error('--run <directory written by inputs.py> is required');
const renderSeed = seedOf(option('--render-seed') ?? String(declaration.trustedRenderSeed));
const renders = option('--renders')?.split(',');

// ---- artifacts: pinned, verified, and the bundle where the studio serves it from ----
const bundle = fetchBundle();
const modulePath = fetchModule();
const served = join(dist, 'sound-match/model');
if (!existsSync(join(served, 'manifest.json')) || digest(join(served, 'manifest.json')) !== Pins.bundle.manifestSha256) {
  rmSync(served, { recursive: true, force: true });
  cpSync(bundle, served, { recursive: true });
}
const manifest = verifyBundle(served);
// the Sound Match worker's chunk: the one that loads the stage modules by url (src/sound-match/worker.ts)
const chunks = readdirSync(join(dist, 'assets')).filter((name) => /^worker-[\w-]+\.js$/.test(name)
  && readFileSync(join(dist, 'assets', name), 'utf8').includes('/sound-match/host/worker.mjs'));
if (chunks.length !== 1) throw new Error(`expected one Sound Match worker chunk in the build, found ${chunks.length}`);

// ---- the server: this build, on 127.0.0.1 and a port nothing listens on at either address ----
const listening = execFileSync('ss', ['-ltn'], { encoding: 'utf8' });
const port = [8085, 8087, 8088, 8089, 8081, 8082].find((candidate) => !new RegExp(`:${candidate}\\s`).test(listening));
if (port === undefined) throw new Error('no free port');
const origin = `http://127.0.0.1:${port}`;
const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: studio, stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ } };
process.on('exit', stop);
const reachable = async () => { try { return (await fetch(`${origin}/index.html`)).ok; } catch { return false; } };
for (let attempt = 0; attempt < 100 && !(await reachable()); attempt++) await new Promise((resolve) => setTimeout(resolve, 200));
const sha = (bytes) => (async () => Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex'))();
const page0 = await fetch(`${origin}/index.html`);
const identity = { served: await sha(await page0.arrayBuffer()), built: digest(join(dist, 'index.html')), entry: readFileSync(join(dist, 'index.html'), 'utf8').match(/assets\/index-[\w-]+\.js/)?.[0] };
if (identity.served !== identity.built) { stop(); throw new Error(`${origin} does not serve this build: the run is void`); }
if (page0.headers.get('cross-origin-opener-policy') !== 'same-origin') { stop(); throw new Error('the server is not cross-origin isolated'); }
console.log(`server ${origin} pid ${server.pid}, index.html sha256 ${identity.served} = dist, entry ${identity.entry}, worker ${chunks[0]}`);

// ---- the browser ----
// what gives headless Chromium the hardware adapter on Linux (e2e/opendaw/lib.mjs GpuArgs)
const GpuArgs = process.env.WEBGPU_ARGS?.split(' ').filter(Boolean) ?? ['--enable-unsafe-webgpu', '--use-angle=vulkan', '--enable-features=Vulkan'];
const browser = await chromium.launch({ headless: true, args: backend === 'webgpu' ? GpuArgs : [] });
const open = async (reroute = {}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => console.log('[pageerror]', error.message.slice(0, 300)));
  await context.route('**/e2e-fixture/**', (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/e2e-fixture/')[1]);
    return route.fulfill({ path: name === 'module.wasm' ? modulePath : join(run, name), contentType: 'application/octet-stream' });
  });
  for (const [file, body] of Object.entries(reroute)) await context.route(`**/sound-match/model/${file}`, (route) => route.fulfill({ body, contentType: 'application/octet-stream' }));
  // a plain file of the build: a document on the studio's origin with its headers, and none of the studio's UI
  await page.goto(`${origin}/sound-match/host.mjs`);
  if (!(await page.evaluate(() => crossOriginIsolated))) throw new Error('the page is not cross-origin isolated');
  // what SoundMatch.ts does around a match, without its dialog: the worker, an exchange, the two helper modules
  await page.evaluate(async (chunk) => {
    const worker = new Worker(chunk, { type: 'module' });
    window.__exchange = (message) => new Promise((resolve) => {
      const listen = ({ data }) => { if (data.type !== 'progress') { worker.removeEventListener('message', listen); resolve(data); } };
      worker.addEventListener('message', listen);
      worker.addEventListener('error', (event) => resolve({ type: 'error', code: null, message: `worker error: ${event.message}` }), { once: true });
      worker.postMessage(message);
    });
    window.__audio = await import('/sound-match/host/audio.mjs');
    window.__noise = await import('/sound-match/noise.mjs');
    window.__module = new Uint8Array(await (await fetch('/e2e-fixture/module.wasm')).arrayBuffer());
  }, `/assets/${chunks[0]}`);
  return { context, page };
};
const load = (page) => page.evaluate(async () => {
  const started = performance.now();
  const reply = await window.__exchange({ type: 'load' });
  window.__feeds = reply.feeds;
  return { ...reply, seconds: (performance.now() - started) / 1000, adapter: await (async () => { const adapter = await navigator.gpu?.requestAdapter(); return adapter ? `${adapter.info.vendor} ${adapter.info.architecture} ${adapter.info.description}${adapter.info.isFallbackAdapter ?? adapter.isFallbackAdapter ? ' (FALLBACK, software)' : ''}`.trim() : null; })(), cores: navigator.hardwareConcurrency };
});
// one match: decode the file with the studio's decoder, draw the studio's noise, defaults for the rest
const match = (page, sample, seed = renderSeed) => page.evaluate(async ({ sample, backend, steps, clip, seed }) => {
  const base64 = (floats) => { const bytes = new Uint8Array(floats.buffer, floats.byteOffset, floats.byteLength); let text = ''; for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768)); return btoa(text); };
  const file = await (await fetch(`/e2e-fixture/${sample.name}/input.wav`)).arrayBuffer();
  const feeds = {}, fed = { values: {}, noise: {}, audio: {}, channels: 0 };
  for (const feed of window.__feeds) {
    if (feed.kind === 'audio') {
      const channels = sample.channels ?? await window.__audio.decodeAudio(file, feed.sampleRate, feed.dims[2]);
      feeds[feed.name] = sample.channels ? Array.from({ length: sample.channels }, () => new Float32Array(feed.dims[2])) : channels;
      fed.channels = feeds[feed.name].length;
      fed.audio[feed.name] = base64(Float32Array.from(feeds[feed.name].flatMap((channel) => Array.from(channel))));
    } else if (feed.kind === 'noise') {
      feeds[feed.name] = window.__noise.gaussianNoise(sample.seed, feed.dims.reduce((total, dim) => total * dim, 1));
      fed.noise[feed.name] = Array.from(feeds[feed.name]);
    } else {
      fed.values[feed.name] = feed.name === 'steps' && steps !== null ? steps : sample.values?.[feed.name] ?? feed.default;
      feeds[feed.name] = [fed.values[feed.name]];
    }
  }
  const started = performance.now();
  const reply = await window.__exchange({ type: 'run', feeds, module: window.__module, sampleRate: clip.sampleRate, frames: clip.frames, backend: sample.backend ?? backend, ...(seed === null ? {} : { renderSeed: seed }) });
  const seconds = (performance.now() - started) / 1000;
  if (reply.type !== 'complete') return { reply, seconds };
  const { audio, state, ...record } = reply.record;
  return { record, seconds, fed, state: Array.from(state), match: base64(Float32Array.from([...audio[0], ...audio[1]])) };
}, { sample, backend, steps: steps ?? null, clip: declaration.clip, seed });

let failed = 0;
const { context, page } = await open();
const loaded = await load(page);
if (loaded.type !== 'ready') { console.log(`load answered ${JSON.stringify(loaded)}`); await browser.close(); stop(); process.exit(1); }
console.log(`load: ready in ${loaded.seconds.toFixed(1)} s; ${loaded.cores} cores; WebGPU adapter: ${loaded.adapter}`);
writeFileSync(join(run, renders ? `host-renders-${backend}-${steps ?? 'declared'}.json` : 'host.json'), `${JSON.stringify({
  runtime: `headless Chromium ${browser.version()}, the studio's worker chunk ${chunks[0]}, default threads, backend ${backend}, adapter ${loaded.adapter}`,
  origin, build: identity, backend, steps: steps ?? 'as declared', renderSeed: renderSeed ?? 'real',
  bundle: { release: `${Pins.repo} ${Pins.bundle.tag}`, path: served, manifestSha256: Pins.bundle.manifestSha256, manifest },
  module: { release: `${Pins.repo} ${Pins.module.tag}`, path: modulePath, sha256: Pins.module.sha256 },
  feeds: loaded.feeds,
}, null, 1)}\n`);
for (const sample of declaration.samples.filter(({ name }) => !only || only.includes(name))) {
  const folder = join(run, sample.name);
  if (!existsSync(join(folder, 'input.wav'))) { console.log(`${sample.name}: no input.wav (inputs.py made none here)`); continue; }
  if (renders) {
    const kept = join(folder, 'renders', `${backend}-${steps ?? 'declared'}`);
    rmSync(kept, { recursive: true, force: true });
    mkdirSync(kept, { recursive: true });
    const started = Date.now();
    for (const [index, entry] of renders.entries()) {
      const result = await match(page, sample, seedOf(entry));
      if (!result.record) { failed++; console.log(`${sample.name} render ${index} (${entry}): FAILED ${JSON.stringify(result.reply)}`); continue; }
      const stem = join(kept, `${String(index).padStart(2, '0')}-${entry}`);
      writeFileSync(`${stem}.f32`, Buffer.from(result.match, 'base64'));
      writeFileSync(`${stem}.json`, `${JSON.stringify({ entry, renderSeed: result.record.renderSeed, backend: result.record.backend, values: result.fed.values, outputs: result.record.outputs, inferenceMs: result.record.inferenceMs, seconds: result.seconds })}\n`);
    }
    console.log(`${sample.name}: ${renders.length} renders in ${((Date.now() - started) / 1000).toFixed(0)} s -> ${kept}`);
    continue;
  }
  for (const stale of ['record.json', 'host-error.json', 'match.f32', 'fed.json', 'trusted.npz', 'trusted.json']) rmSync(join(folder, stale), { force: true });
  const result = await match(page, sample);
  if (!result.record) {
    failed++;
    writeFileSync(join(folder, 'host-error.json'), `${JSON.stringify(result.reply, null, 1)}\n`);
    console.log(`${sample.name}: FAILED ${JSON.stringify(result.reply)}`);
    continue;
  }
  for (const [name, encoded] of Object.entries(result.fed.audio)) {
    writeFileSync(join(folder, `fed-${name}.f32`), Buffer.from(encoded, 'base64'));
    result.fed.audio[name] = `fed-${name}.f32`;
  }
  writeFileSync(join(folder, 'fed.json'), `${JSON.stringify(result.fed)}\n`);
  writeFileSync(join(folder, 'match.f32'), Buffer.from(result.match, 'base64'));
  writeFileSync(join(folder, 'state.bin'), Buffer.from(result.state));
  writeFileSync(join(folder, 'record.json'), `${JSON.stringify({ ...result.record, seed: sample.seed, values: result.fed.values, seconds: result.seconds }, null, 1)}\n`);
  console.log(`${sample.name}: ${result.record.backend}, ${result.record.events.parameters.length} parameter events, ${result.record.events.notes.length} note events, `
    + `graphs ${(result.record.inferenceMs / 1000).toFixed(1)} s, match ${result.seconds.toFixed(1)} s`);
}

// ---- failure cases: each must end in the contract's error code, through the same worker and messages ----
if (args.includes('--cases')) {
  const expect = (name, reply, code) => {
    const pass = reply.type === 'error' && reply.code === code;
    if (!pass) failed++;
    console.log(`${pass ? 'PASS' : 'FAIL'}  case ${name}: expected error ${code}, got ${reply.type} ${reply.code ?? ''} ${String(reply.message ?? '').slice(0, 160)}`);
  };
  const first = declaration.samples.find(({ kind }) => kind === 'formula');
  // audio with a channel count the input cannot take: three channels into a two-channel input
  expect('audio with three channels', (await match(page, { ...first, channels: 3 })).reply ?? { type: 'complete' }, 'input/channels');
  await context.close();
  // a state file that is not the one the manifest names: same length, one byte changed
  const state = readFileSync(join(served, manifest.state.file));
  state[100] ^= 1;
  const wrong = await open({ [manifest.state.file]: state });
  expect('a file that differs from its digest', await load(wrong.page), 'bundle/digest');
  await wrong.context.close();
  // a bundle that does not list the plugin's version
  const other = await open({ 'manifest.json': JSON.stringify({ ...manifest, plugin: { ...manifest.plugin, versions: ['0.0.0'] } }) });
  const ready = await load(other.page);
  expect('a plugin version the bundle does not list', ready.type === 'ready' ? (await match(other.page, first)).reply ?? { type: 'complete' } : ready, 'bundle/plugin');
  await other.context.close();
}
await browser.close();
stop();
process.exit(failed === 0 ? 0 : 1);
