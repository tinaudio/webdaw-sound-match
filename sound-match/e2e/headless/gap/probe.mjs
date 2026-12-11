#!/usr/bin/env node
// A graph (probe.py's solve.onnx with more outputs) under the studio's own onnxruntime-web build, in headless Chromium,
// on the feeds a host run recorded: every output of the graph, for comparing with sides.py's onnxruntime.
//   node probe.mjs --run <dir of sample folders with fed.json> --solve <graph.onnx> [--backend webgpu|wasm]
//                  [--only <name,name>] [--tag <text>] [--threads <n>] [--ort <dist directory of another onnxruntime-web>]
// --ort answers the studio's /sound-match/ort/ from that directory instead: the same page, another runtime version.
// The page is a file of the built studio (its origin, its headers, its /sound-match/ort/), the runtime settings are
// the worker's (public/sound-match/host/worker.mjs): the same thread rule, the same session options. Nothing of the
// worker runs here: that the two give the same state on the same feeds is checked by table.py, not assumed.
// Writes <sample>/probe-<backend><tag>.json: {name: {type, dims, data: base64 of the little-endian values}}.
import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const studio = join(here, '../../../../packages/app/studio');
const dist = join(studio, 'dist');
const args = process.argv.slice(2);
// --name value or --name=value
const option = (name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const run = resolve(option('--run'));
const solve = resolve(option('--solve'));
const backend = option('--backend') ?? 'webgpu';
const only = option('--only')?.split(',');
const tag = option('--tag') ?? '';
const ortDist = option('--ort') === undefined ? null : resolve(option('--ort'));
const threads = option('--threads') === undefined ? null : Number(option('--threads'));
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

// the graph is too large to hand over through the browser's protocol: the server serves it from beside the build
const beside = join(dist, 'sound-match/gap-probe');
mkdirSync(beside, { recursive: true });
copyFileSync(solve, join(beside, 'solve.onnx'));
process.on('exit', () => rmSync(beside, { recursive: true, force: true }));

// the server: this build, on 127.0.0.1 and a port nothing listens on at either address (host.mjs's steps)
const listening = execFileSync('ss', ['-ltn'], { encoding: 'utf8' });
const port = [8091, 8092, 8093, 8094, 8095, 8096].find((candidate) => !new RegExp(`:${candidate}\\s`).test(listening));
if (port === undefined) throw new Error('no free port');
const origin = `http://127.0.0.1:${port}`;
const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: studio, stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ } };
process.on('exit', stop);
const reachable = async () => { try { return (await fetch(`${origin}/index.html`)).ok; } catch { return false; } };
for (let attempt = 0; attempt < 100 && !(await reachable()); attempt++) await new Promise((resolve) => setTimeout(resolve, 200));
const served = createHash('sha256').update(Buffer.from(await (await fetch(`${origin}/index.html`)).arrayBuffer())).digest('hex');
if (served !== digest(join(dist, 'index.html'))) { stop(); throw new Error(`${origin} does not serve this build: the run is void`); }
console.log(`server ${origin} pid ${server.pid}, index.html sha256 ${served} = dist`);

const GpuArgs = process.env.WEBGPU_ARGS?.split(' ').filter(Boolean) ?? ['--enable-unsafe-webgpu', '--use-angle=vulkan', '--enable-features=Vulkan'];
const browser = await chromium.launch({ headless: true, args: backend === 'webgpu' ? GpuArgs : [] });
const context = await browser.newContext();
const page = await context.newPage();
page.on('pageerror', (error) => console.log('[pageerror]', error.message.slice(0, 300)));
if (args.includes('--verbose')) page.on('console', (message) => console.log('[console]', message.text().slice(0, 400)));
await context.route('**/e2e-fixture/**', (route) => {
  const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/e2e-fixture/')[1]);
  return route.fulfill({ path: join(run, name), contentType: 'application/octet-stream' });
});
if (ortDist) await context.route('**/sound-match/ort/**', (route) => {
  const file = join(ortDist, new URL(route.request().url()).pathname.split('/sound-match/ort/')[1]);
  return existsSync(file) ? route.fulfill({ path: file, contentType: file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
    // a worker script in an isolated page must carry the policy itself
    headers: { 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin' } }) : route.fulfill({ status: 404, body: '' });
});
await page.goto(`${origin}/sound-match/host.mjs`);
if (!(await page.evaluate(() => crossOriginIsolated))) throw new Error('the page is not cross-origin isolated');
const loaded = await page.evaluate(async ({ backend, threads, verbose }) => {
  const ort = await import(backend === 'webgpu' ? '/sound-match/ort/ort.webgpu.min.mjs' : '/sound-match/ort/ort.wasm.min.mjs');
  // the worker's settings
  ort.env.wasm.numThreads = threads ?? Math.max(1, Math.min(4, Math.ceil((navigator.hardwareConcurrency ?? 1) / 2)));
  ort.env.wasm.wasmPaths = new URL('/sound-match/ort/', location.href).href;
  ort.env.logLevel = verbose ? 'verbose' : 'error';
  const bytes = new Uint8Array(await (await fetch('/sound-match/gap-probe/solve.onnx')).arrayBuffer());
  const started = performance.now();
  window.__ort = ort;
  window.__session = await ort.InferenceSession.create(bytes, { executionProviders: [backend], logSeverityLevel: verbose ? 0 : 3 });
  const adapter = await navigator.gpu?.requestAdapter();
  return { seconds: (performance.now() - started) / 1000, threads: ort.env.wasm.numThreads, adapter: adapter ? `${adapter.info.vendor} ${adapter.info.architecture}` : null,
    inputs: window.__session.inputMetadata.map(({ name, type, shape }) => ({ name, type, dims: shape })) };
}, { backend, threads, verbose: args.includes('--verbose') });
console.log(`session on ${backend} in ${loaded.seconds.toFixed(1)} s, ${loaded.threads} threads, adapter ${loaded.adapter}`);
let failed = 0;
for (const name of readdirSync(run).filter((entry) => existsSync(join(run, entry, 'fed.json')) && (!only || only.includes(entry)))) {
  const fed = JSON.parse(readFileSync(join(run, name, 'fed.json'), 'utf8'));
  const result = await page.evaluate(async ({ name, fed, inputs }) => {
    const ort = window.__ort;
    const base64 = (bytes) => { let text = ''; for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768)); return btoa(text); };
    const feeds = {};
    for (const { name: input, type, dims } of inputs) {
      if (fed.audio[input] !== undefined) {
        const given = new Float32Array(await (await fetch(`/e2e-fixture/${name}/${fed.audio[input]}`)).arrayBuffer());
        if (given.length !== dims.reduce((a, b) => a * b, 1)) return { error: `${input}: the recorded audio is not the input's size` };
        feeds[input] = new ort.Tensor('float32', given, dims);
      } else if (fed.noise[input] !== undefined) feeds[input] = new ort.Tensor('float32', Float32Array.from(fed.noise[input]), dims);
      else feeds[input] = type === 'int64' ? new ort.Tensor('int64', BigInt64Array.from([BigInt(fed.values[input])]), dims) : new ort.Tensor('float32', Float32Array.from([fed.values[input]]), dims);
    }
    const started = performance.now();
    try {
      const outputs = await window.__session.run(feeds);
      return { seconds: (performance.now() - started) / 1000, outputs: Object.fromEntries(Object.entries(outputs).map(([output, tensor]) =>
        [output, { type: tensor.type, dims: [...tensor.dims], data: base64(new Uint8Array(tensor.data.buffer, tensor.data.byteOffset, tensor.data.byteLength)) }])) };
    } catch (error) { return { error: String(error.message).slice(0, 500) }; }
  }, { name, fed, inputs: loaded.inputs });
  if (result.error) { failed++; console.log(`${name}: FAILED ${result.error}`); continue; }
  writeFileSync(join(run, name, `probe-${backend}${tag}.json`), JSON.stringify(result.outputs));
  console.log(`${name}: ${Object.keys(result.outputs).length} outputs in ${result.seconds.toFixed(1)} s`);
}
await browser.close();
stop();
process.exit(failed === 0 ? 0 : 1);
