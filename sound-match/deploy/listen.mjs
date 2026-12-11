// Something to listen to from the deployed page: each model of the registry on each of a few sounds, through the
// options dialog at its defaults (the bundle's step count, WebGPU, the plugin's real clock). Per match a folder with
// reference.wav (what the model heard) and match.wav (what the plugin rendered), and an index with the third-octave
// profile distance of the two (lib.mjs; 6 dB is the checks' bound for "the same sound"). Nothing is judged.
//   STUDIO_URL=https://<host> SM_RENDER_SEED=real node sound-match/deploy/listen.mjs --out <directory> [sound ...]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { newPage, openStart, loadSurgeUi, soundMatchButton, bandProfile, profileDistance, ProfileThresholdDb, GpuArgs, DialogPattern, origin, here } from '../e2e/opendaw/lib.mjs';

const args = process.argv.slice(2);
const directory = `${args.includes('--out') ? args[args.indexOf('--out') + 1] : `${new URL('.', import.meta.url).pathname}out/listen`}/`;
const root = new URL('../../', import.meta.url).pathname;
const named = args.filter((each, at) => !each.startsWith('--') && args[at - 1] !== '--out');
const sounds = named.length > 0 ? named : [`${here}reference.wav`, `${root}test-files/probe/kiteracer-brass.wav`, `${root}test-files/probe/ring-bright.wav`, `${root}test-files/probe/dcw-sweep-pulse.wav`];
const registry = await (await fetch(`${origin}/sound-match/synths.json`)).json();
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
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', ...GpuArgs] });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await newPage(context, { gpu: true });
await page.unroute(/https:\/\/(api|assets)\.opendaw\.studio\/.*/);
await page.addInitScript(() => { window.showOpenFilePicker = undefined; });
const chosen = [];
page.on('filechooser', (chooser) => chooser.setFiles(chosen.shift() ?? []).catch(() => {}));
const clickAt = async (locator) => { const box = await locator.boundingBox({ timeout: 15000 }); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
await openStart(page);
await loadSurgeUi(page);
mkdirSync(directory, { recursive: true });
const lines = [`# Listen: ${origin}`, '', `Chromium ${browser.version()}, WebGPU, each model's default steps and settings, render clock ${process.env.SM_RENDER_SEED === 'real' ? 'real, as a visitor hears it' : 'pinned'}. Distance: third-octave profile, dB; the checks call under ${ProfileThresholdDb} dB the same sound.`, '',
  '| Model | Sound | Distance, dB | Peak | Note | Seconds | The studio said | Folder |', '| --- | --- | --- | --- | --- | --- | --- | --- |'];
for (const { modelName, modelId } of registry) for (const sound of sounds) {
  const name = `${modelId}-${basename(sound).replace(/\.\w+$/, '')}`;
  const began = Date.now();
  const before = await page.evaluate((source) => ({ records: window.__records.length, notices: [...document.body.innerText.matchAll(new RegExp(source, 'g'))].map((found) => found[0]) }), DialogPattern.source);
  await soundMatchButton(page).first().click();
  await page.waitForTimeout(600);
  const item = await page.getByText('Match with options', { exact: false }).first().boundingBox();
  await page.mouse.click(item.x + 20, item.y + 6);
  await page.locator('dialog[open] [data-input]').first().waitFor({ timeout: 30000 });
  const model = page.locator('dialog[open] [data-input="Model"]');
  if ((await model.count()) > 0 && !(await model.locator('label', { hasText: new RegExp(`^${modelName}$`) }).locator('input').isChecked().catch(() => false))) {
    await clickAt(model.getByText(modelName, { exact: true }));
    await page.waitForTimeout(1500);
    await page.locator('dialog[open] [data-input]').first().waitFor({ timeout: 30000 });
  }
  const row = page.locator('dialog[open] [data-input]', { hasText: 'Choose…' }).first();
  chosen.push([sound]);
  await clickAt(row.getByText('Choose…'));
  await row.locator('.file', { hasText: basename(sound) }).waitFor({ timeout: 30000 });
  // a file a model before left in a later row would be heard too
  for (const clear of await page.locator('dialog[open] [data-input]').getByText('Clear', { exact: true }).all()) if (await clear.isVisible().catch(() => false)) await clickAt(clear);
  await clickAt(page.locator('dialog[open]').last().getByText('Match', { exact: true }).last());
  const notice = await page.waitForFunction(([source, earlier]) => [...document.body.innerText.matchAll(new RegExp(source, 'g'))].map((found) => found[0]).find((each) => !earlier.includes(each)) ?? false, [DialogPattern.source, before.notices], { timeout: 20 * 60 * 1000, polling: 300 }).then((handle) => handle.jsonValue(), (error) => `no notice: ${String(error.message).slice(0, 80)}`);
  const run = await page.evaluate((count) => {
    if (window.__records.length <= count) return null;
    const { audio, sampleRate, events } = window.__records.at(-1);
    const first = Object.values(window.__runs.at(-1).feeds).find((value) => Array.isArray(value) && ArrayBuffer.isView(value[0]));
    const on = events.notes.find(({ type }) => type === 0), off = events.notes.find(({ type }) => type === 1);
    return { audio: audio.map((channel) => Array.from(channel)), reference: first.map((channel) => Array.from(channel)), sampleRate, note: `key ${on?.key}, ${(on?.time / sampleRate).toFixed(2)} to ${(off?.time / sampleRate).toFixed(2)} s` };
  }, before.records);
  const seconds = ((Date.now() - began) / 1000).toFixed(0);
  if (run === null) { lines.push(`| ${modelName} | ${basename(sound)} | | | | ${seconds} | ${String(notice).slice(0, 120)} | |`); console.log(lines.at(-1)); }
  else {
    mkdirSync(`${directory}${name}`, { recursive: true });
    wav(`${directory}${name}/reference.wav`, run.reference, run.sampleRate);
    wav(`${directory}${name}/match.wav`, run.audio, run.sampleRate);
    const mono = (channels) => channels[0].map((value, at) => channels.reduce((sum, channel) => sum + channel[at], 0) / channels.length);
    const distance = profileDistance(bandProfile(mono(run.reference), run.sampleRate), bandProfile(mono(run.audio), run.sampleRate));
    const peak = run.audio.flat().reduce((most, value) => Math.max(most, Math.abs(value)), 0);
    lines.push(`| ${modelName} | ${basename(sound)} | ${distance.toFixed(2)} | ${peak.toExponential(1)} | ${run.note} | ${seconds} | ${String(notice).split(':')[0].slice(0, 60)} | ${name}/ |`);
    console.log(lines.at(-1));
  }
  writeFileSync(`${directory}index.md`, `${lines.join('\n')}\n`);
  const open = page.locator('dialog[open]').last().getByText(/^(Ok|Cancel)$/).first();
  if (await open.isVisible().catch(() => false)) await clickAt(open);
  await page.waitForTimeout(800);
}
await browser.close();
