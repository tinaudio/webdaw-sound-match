// A stranger's first visit to the deployed page, measured: a new profile, the page as served, the default entry
// (Sound Match > Match an audio file, the bundle's own step count), one sound. Nothing is judged; the result is a
// JSON file, a timeline of what the page showed and screenshots.
//   STUDIO_URL=https://<host> node sound-match/deploy/visit.mjs --out <directory> [--browser chromium|firefox|webkit]
//       [--no-gpu] [--viewport 1600x1000] [--throttle <down kbit/s>/<up kbit/s>/<latency ms>] [--file <sound>] [--no-match] [--deny-storage]
// --throttle is Chromium's network emulation on the page and on every worker it starts. --no-gpu hides WebGPU from
// the page, as a browser without it does. The file chooser is the studio's <input type=file>, given the file.
// The timeline has a line whenever the visible text of the dialogs or of the device changes; `longestStill` is the
// longest stretch of the download and of the match in which nothing a visitor can see changed.
import * as playwright from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { newPage, soundMatchButton, GpuArgs, DialogPattern, PluginName, origin, here } from '../e2e/opendaw/lib.mjs';

const args = process.argv.slice(2);
const option = (name, fallback = null) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const directory = `${option('--out', `${new URL('.', import.meta.url).pathname}out/visit`)}/`;
const kind = option('--browser', 'chromium');
const gpu = !args.includes('--no-gpu') && kind === 'chromium';
const [width, height] = option('--viewport', '1600x1000').split('x').map(Number);
const throttle = option('--throttle')?.split('/').map(Number) ?? null;
const file = option('--file', `${here}reference.wav`);
mkdirSync(directory, { recursive: true });

const browser = await playwright[kind].launch({
  headless: true,
  ...(kind === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required', ...(gpu ? GpuArgs : [])] } : {}),
  // Firefox asks the visitor whether the site may keep its storage; headless it has nobody to ask, so the answer is given: yes
  ...(kind === 'firefox' ? { firefoxUserPrefs: { 'media.autoplay.default': 0, 'dom.storageManager.prompt.testing': true, 'dom.storageManager.prompt.testing.allow': !args.includes('--deny-storage') } } : {}),
});
const context = await browser.newContext({ viewport: { width, height } });
const page = await newPage(context, { gpu });
await page.unroute(/https:\/\/(api|assets)\.opendaw\.studio\/.*/);
await page.addInitScript(() => { window.showOpenFilePicker = undefined; });
const result = { url: origin, browser: `${kind} ${browser.version()}`, viewport: `${width}x${height}`, webgpuOffered: gpu, throttle: throttle === null ? 'none' : `${throttle[0]} kbit/s down, ${throttle[1]} kbit/s up, ${throttle[2]} ms latency`, file: file.split('/').at(-1), pageErrors: [], consoleErrors: [], prompts: [], timeline: [], seconds: {}, shots: [] };
const began = Date.now();
const elapsed = () => Number(((Date.now() - began) / 1000).toFixed(1));
page.on('pageerror', (error) => result.pageErrors.push(`${elapsed()} s ${String(error.message).slice(0, 300)}`));
page.on('console', (message) => { if (message.type() === 'error' && !/opendaw\.studio|ERR_FAILED|Failed to load resource/.test(message.text())) result.consoleErrors.push(`${elapsed()} s ${message.text().slice(0, 300)}`); });
page.on('filechooser', (chooser) => chooser.setFiles(file).catch(() => {}));
const received = { bytes: 0, requests: 0 };
page.on('requestfinished', async (request) => {
  const sizes = await request.sizes().catch(() => null);
  if (sizes !== null) { received.bytes += sizes.responseBodySize + sizes.responseHeadersSize; received.requests += 1; }
});
if (throttle !== null) {
  if (kind !== 'chromium') throw new Error('--throttle needs Chromium');
  const conditions = { offline: false, downloadThroughput: (throttle[0] * 1000) / 8, uploadThroughput: (throttle[1] * 1000) / 8, latency: throttle[2] };
  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditions', conditions);
  // a worker fetches on its own connection: each one that starts gets the same conditions
  await session.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  session.on('Target.attachedToTarget', ({ sessionId }) => {
    session.send('Network.enable', {}, sessionId).catch(() => {});
    session.send('Network.emulateNetworkConditions', conditions, sessionId).catch(() => {});
  });
}
const shot = async (name) => { await page.screenshot({ path: `${directory}${name}.png` }).then(() => result.shots.push(`${name}.png`), () => {}); };
// what a visitor can see change: the open dialogs and the device panel's text
const visible = () => page.evaluate(() => [[...document.querySelectorAll('dialog')].filter((dialog) => dialog.open).map((dialog) => dialog.innerText).join(' | '), document.querySelector('.devices, [data-panel="devices"]')?.innerText ?? '', (document.body.innerText.match(/[^\n]*(MB|%|Loading|Download|Fetching|Unpacking|Compiling)[^\n]*/g) ?? []).join(' | ')].join(' || ').replace(/\s+/g, ' ').slice(0, 400)).catch(() => '(the page did not answer)');
const watch = { last: '', at: Date.now(), longest: 0, running: true, phase: 'boot', stills: {} };
const watcher = (async () => {
  while (watch.running) {
    const now = await visible();
    if (now !== watch.last) { watch.last = now; watch.at = Date.now(); result.timeline.push(`${elapsed()} s [${watch.phase}] ${now.slice(0, 220)}`); }
    watch.stills[watch.phase] = Math.max(watch.stills[watch.phase] ?? 0, (Date.now() - watch.at) / 1000);
    // a prompt the studio puts in the way (Firefox: storage access) is recorded and answered as a visitor would
    const allow = page.locator('dialog[open]').getByText('Allow', { exact: true }).first();
    if (await allow.isVisible().catch(() => false)) {
      const said = (await page.locator('dialog[open]').last().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
      result.prompts.push(`${elapsed()} s ${said}`);
      await shot(`prompt-${result.prompts.length}`);
      const box = await allow.boundingBox().catch(() => null);
      if (box !== null) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      if (result.prompts.length > 5) watch.running = false;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
})();
const phase = (name) => { watch.phase = name; watch.at = Date.now(); };
const finish = async (code = 0) => {
  watch.running = false;
  await watcher;
  result.bytes = received.bytes; result.requests = received.requests;
  result.longestStill = Object.fromEntries(Object.entries(watch.stills).map(([name, seconds]) => [name, Number(seconds.toFixed(1))]));
  writeFileSync(`${directory}result.json`, `${JSON.stringify(result, null, 1)}\n`);
  const { timeline, ...short } = result;
  console.log(JSON.stringify(short, null, 1));
  await browser.close();
  process.exit(code);
};
const step = async (name, work) => {
  const started = Date.now();
  const ended = await work().then(() => null, (error) => String(error?.message ?? error).split('\n')[0].slice(0, 300));
  result.seconds[name] = Number(((Date.now() - started) / 1000).toFixed(1));
  if (ended !== null) { result.failedAt = name; result.failure = ended; result.pageText = (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 600); await shot(`failed-${name}`); await finish(1); }
};

await step('studio usable', async () => {
  await page.goto(`${origin}/`, { waitUntil: 'load', timeout: 600000 });
  result.crossOriginIsolated = await page.evaluate(() => crossOriginIsolated);
  result.webgpuInPage = await page.evaluate(async () => (navigator.gpu ? (await navigator.gpu.requestAdapter().catch(() => null)) !== null : false));
  result.filePickerApi = await page.evaluate(() => typeof window.showOpenFilePicker === 'function');
  await page.waitForURL('**/create', { timeout: 600000 });
  await page.getByText('Load Plugin').first().waitFor({ timeout: 600000 });
});
await shot('1-start');
const later = page.getByText('Not now', { exact: true });
if (await later.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
  await shot('1b-tour-prompt');
  const box = await later.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await later.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
}
// a prompt may still be coming (Firefox asks about storage a moment after the tour prompt): the visitor answers it first
for (let quiet = 0, round = 0; quiet < 6 && round < 60; round++) { quiet = (await page.locator('dialog[open]').count()) === 0 ? quiet + 1 : 0; await page.waitForTimeout(500); }
phase('plugin');
await step('plugin loaded', async () => {
  const load = page.getByText(`Load ${PluginName}`, { exact: true });
  await load.scrollIntoViewIfNeeded().catch(() => {});
  const box = await load.boundingBox({ timeout: 30000 });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  setTimeout(() => shot('2-plugin-loading'), 2500);
  await soundMatchButton(page).waitFor({ timeout: 1800000 });
  await page.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 600000 });
});
result.bytesAfterPlugin = received.bytes;
await shot('3-plugin-loaded');
if (args.includes('--no-match')) await finish();
phase('match');
await step('first match', async () => {
  await soundMatchButton(page).first().click();
  await page.waitForTimeout(600);
  await shot('4-menu');
  const item = await page.getByText('Match an audio file', { exact: false }).first().boundingBox();
  await page.mouse.click(item.x + 20, item.y + 6);
  const shots = setInterval(() => shot(`5-match-${String(result.shots.length).padStart(2, '0')}-${Math.round(elapsed())}s`), throttle === null ? 8000 : 60000);
  await page.waitForFunction((source) => new RegExp(source).test(document.body.innerText), DialogPattern.source, { timeout: 3 * 60 * 60 * 1000, polling: 500 }).finally(() => clearInterval(shots));
  result.notice = (await page.evaluate(() => document.body.innerText)).match(DialogPattern)?.[0] ?? '';
});
result.bytesAfterMatch = received.bytes;
await shot('6-result');
phase('play');
await step('play', async () => {
  await page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 30000 }).catch(() => {});
  // the transport, as deploy/check.mjs plays: the speaker tap of lib.mjs hears what the studio's output carries
  const before = await page.evaluate(() => (window.__tap ? window.__rms() : -1));
  await page.keyboard.press('Space');
  let loudest = 0;
  for (let poll = 0; poll < 40; poll++) { loudest = Math.max(loudest, await page.evaluate(() => (window.__tap ? window.__rms() : -1))); await page.waitForTimeout(100); }
  await page.keyboard.press('Space');
  result.playback = loudest < 0 ? 'nothing was connected to the speakers' : `rms ${before.toExponential(1)} before, ${loudest.toExponential(2)} loudest in 4 s of the transport playing`;
  result.plays = loudest > 1e-4;
});
phase('dialog');
await step('options dialog', async () => {
  await soundMatchButton(page).last().click();
  await page.waitForTimeout(600);
  const item = await page.getByText('Match with options', { exact: false }).first().boundingBox();
  await page.mouse.click(item.x + 20, item.y + 6);
  await page.locator('dialog[open] [data-input]').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  await shot('7-options-dialog');
  // whether the dialog and its buttons are inside the window
  result.dialogFits = await page.evaluate(() => {
    const dialog = [...document.querySelectorAll('dialog')].filter((each) => each.open).at(-1);
    const box = dialog.getBoundingClientRect();
    const buttons = [...dialog.querySelectorAll('footer *')].filter((each) => /^(Match|Cancel)$/.test(each.textContent.trim())).map((each) => each.getBoundingClientRect());
    return { dialog: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)], window: [innerWidth, innerHeight],
      inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, buttonsInside: buttons.length > 0 && buttons.every((each) => each.bottom <= innerHeight && each.right <= innerWidth && each.top >= 0 && each.left >= 0) };
  });
});
await finish();
