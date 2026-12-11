// One real match on the deployed page, as deployed: no request to openDAW's servers is stubbed, nothing is read
// from the checkout but the fixture sound. Headless Chromium, a fresh profile.
//   STUDIO_URL=https://<host> [SM_BACKEND=wasm] [SM_STEPS=5] node sound-match/deploy/check.mjs [--out <directory>]
// Asserts: cross-origin isolated, the plugin loads, the match completes on the backend asked for, the rendered match
// is within the checks' own threshold of the sound the model heard (lib.mjs ProfileThresholdDb; scored and not
// judged under lib.mjs JudgedFromSteps steps; the run asks for lib.mjs's render seed), the matched device
// sounds when the transport plays. Prints seconds, bytes received on the cold load and every console error; writes
// reference.wav, match.wav and result.json to the directory. The file picker and the speaker tap are lib.mjs's.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { newPage, openStart, loadSurgeUi, startOptionsMatch, matchResult, runOf, bandProfile, profileDistance, ProfileThresholdDb,
  GpuArgs, Backend, Steps, JudgedFromSteps, origin, check as record } from '../e2e/opendaw/lib.mjs';

const args = process.argv.slice(2);
const directory = args.includes('--out') ? args[args.indexOf('--out') + 1] : `${new URL('.', import.meta.url).pathname}out/${Backend}`;
mkdirSync(directory, { recursive: true });
const gpu = Backend === 'webgpu';
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', ...(gpu ? GpuArgs : [])] });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await newPage(context, { gpu });
// the page as deployed: openDAW's own servers are asked, not stubbed
await page.unroute(/https:\/\/(api|assets)\.opendaw\.studio\/.*/);

const consoleErrors = [];
const failedRequests = [];
const received = { bytes: 0, requests: 0, largest: [] };
page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 400)); });
page.on('requestfailed', (request) => failedRequests.push(`${request.url().slice(0, 200)} ${request.failure()?.errorText ?? ''}`));
page.on('response', (response) => { if (response.status() >= 400) failedRequests.push(`${response.url().slice(0, 200)} ${response.status()}`); });
page.on('requestfinished', async (request) => {
  const sizes = await request.sizes().catch(() => null);
  if (sizes === null) return;
  const bytes = sizes.responseBodySize + sizes.responseHeadersSize;
  received.bytes += bytes;
  received.requests += 1;
  received.largest.push([bytes, new URL(request.url()).pathname]);
});
const mono = (channels) => Float32Array.from(channels[0], (value, index) => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length);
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

const result = { url: origin, backendAsked: Backend, steps: Steps, chromium: browser.version() };
let failed = false;
// a failed assertion fails the run
const check = (...given) => { const pass = record(...given); if (!pass) failed = true; return pass; };
try {
  const started = Date.now();
  await openStart(page);
  result.crossOriginIsolated = await page.evaluate(() => crossOriginIsolated);
  check('crossOriginIsolated is true', result.crossOriginIsolated);
  result.adapter = gpu ? await page.evaluate(async () => { const adapter = await navigator.gpu?.requestAdapter(); return adapter ? `${adapter.info?.vendor} ${adapter.info?.architecture} ${adapter.info?.description}` : null; }) : null;
  result.bootSeconds = (Date.now() - started) / 1000;
  const loading = Date.now();
  await loadSurgeUi(page);
  result.pluginSeconds = (Date.now() - loading) / 1000;
  check('the plugin loads', true, `${result.pluginSeconds.toFixed(1)} s`);
  const matching = Date.now();
  await startOptionsMatch(page);
  const notice = await matchResult(page);
  result.matchSeconds = (Date.now() - matching) / 1000;
  result.notice = notice;
  check('the match ends with a new device on a new track', /^Created .* on a new track/.test(notice), notice.slice(0, 200));
  await page.waitForTimeout(1500);
  result.coldLoad = { bytes: received.bytes, requests: received.requests, largest: received.largest.sort((a, b) => b[0] - a[0]).slice(0, 8) };
  const { record, feeds } = await runOf(page, 0);
  const referenceName = Object.keys(feeds).find((name) => Array.isArray(feeds[name]) && Array.isArray(feeds[name][0]));
  const reference = feeds[referenceName];
  result.backend = record.backend;
  result.inferenceSeconds = record.inferenceMs / 1000;
  check(`the model ran on ${Backend}`, record.backend === Backend, record.backend);
  const distance = profileDistance(bandProfile(mono(reference), record.sampleRate), bandProfile(mono(record.audio), record.sampleRate));
  // a deployed build older than the worker's `renderSeed` ignores it and renders on the real clock: its record has no seed
  const judged = !(Steps < JudgedFromSteps);
  result.metric = { name: 'third-octave profile distance, dB', value: distance, threshold: ProfileThresholdDb, passed: distance <= ProfileThresholdDb, judged, renderSeed: record.renderSeed ?? 'real clock' };
  if (judged) check(`the rendered match is within ${ProfileThresholdDb} dB of the sound the model heard (third-octave profile)`, result.metric.passed, `${distance.toFixed(2)} dB, render seed ${result.metric.renderSeed}`);
  else console.log(`NOT JUDGED  ${distance.toFixed(2)} dB from the sound the model heard at ${Steps} steps (render seed ${result.metric.renderSeed}); judged from ${JudgedFromSteps} steps`);
  wav(`${directory}/reference.wav`, reference, record.sampleRate);
  wav(`${directory}/match.wav`, record.audio, record.sampleRate);
  // the matched device in the live engine: the transport plays the note region the match made
  await page.screenshot({ path: `${directory}/matched.png` }).catch(() => {});
  const silent = await page.evaluate(() => (window.__tap ? window.__rms() : 0));
  await page.keyboard.press('Space');
  let loudest = 0;
  for (let poll = 0; poll < 50; poll++) {
    await page.waitForTimeout(100);
    loudest = Math.max(loudest, await page.evaluate(() => (window.__tap ? window.__rms() : 0)));
  }
  await page.keyboard.press('Space');
  result.playback = { rmsBefore: silent, rmsLoudest: loudest };
  check('the matched device sounds when the transport plays', loudest > 1e-3 && silent < loudest / 10, `rms ${silent.toExponential(1)} before, ${loudest.toFixed(4)} loudest`);
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
} catch (error) {
  failed = true;
  check('the check ran to the end', false, String(error?.stack ?? error).slice(0, 600));
  await page.screenshot({ path: `${directory}/failure.png` }).catch(() => {});
}
result.pageErrors = page.errors;
result.consoleErrors = consoleErrors;
result.failedRequests = failedRequests;
writeFileSync(`${directory}/result.json`, `${JSON.stringify(result, null, 1)}\n`);
console.log(JSON.stringify({ ...result, coldLoad: result.coldLoad && { bytes: result.coldLoad.bytes, requests: result.coldLoad.requests },
  consoleErrors: [...new Set(consoleErrors)].slice(0, 12), failedRequests: [...new Set(failedRequests)].slice(0, 12) }, null, 1));
await browser.close();
process.exit(failed ? 1 : 0);
