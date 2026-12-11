// The browser stage of the settings check: every row of matrix.mjs through the Sound Match dialog of the built
// studio, as a user sets it. Headless Chromium, the studio's own worker, the bundle and plugin the opendaw checks
// accept (lib.mjs provenance), WebGPU, real sounds. Per row it writes
//   <out>/rows/<row>/     source.wav, sketch.wav (when a file was chosen in a second audio row), match.wav,
//                         feeds.json (the dialog as shown, what the worker was posted, each audio tensor's digest),
//                         events.json (the columns, the two lists, the note's on and off times), metrics.json
//   <out>/tensors/<row>/  the tensors the worker built, raw little-endian float32, and its record, for python.py
// usage: STUDIO_URL=http://127.0.0.1:<port> node dialog.mjs --out <dir> [--shard k/n] [--only row,row] [--guidance [--steps n] [--sounds key,key]]
//   --guidance: the rows of the guidance sweep instead of the matrix (matrix.mjs guidanceRows)
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { audioData } from '../../../packages/app/studio/public/sound-match/host.mjs';
import { launch, newPage, openStart, loadSurgeUi, soundMatchButton, clickButton, check, finish, guard, Backend, DialogPattern } from '../opendaw/lib.mjs';
import { declaration, rows, guidanceRows } from './matrix.mjs';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const root = new URL('../../../', import.meta.url).pathname;
const out = `${option('--out') ?? new URL('out', import.meta.url).pathname}/`;
const only = option('--only')?.split(',') ?? null;
const [shard, shards] = (option('--shard') ?? '0/1').split('/').map(Number);
const title = `dialog settings (${Backend}${shards > 1 ? `, shard ${shard} of ${shards}` : ''})`;
const { silentPeak, nearSilentRms } = declaration.bounds;

const publicDir = `${root}packages/app/studio/public/sound-match/`;
const synth = JSON.parse(readFileSync(`${publicDir}synths.json`, 'utf8')).find(({ clapId }) => clapId === declaration.synth);
const manifest = JSON.parse(readFileSync(`${publicDir}${synth.model}manifest.json`, 'utf8'));
const valueInputs = manifest.inputs.filter(({ kind }) => kind === 'value');
const audioInputs = manifest.inputs.filter(({ kind }) => kind === 'audio').map(({ name }) => name);
const Sounds = Object.fromEntries(Object.entries(declaration.sounds).filter(([key]) => key !== 'meaning').map(([key, path]) => [key, { file: basename(path), path: `${root}${path}` }]));
// A dialog keeps the last match's files and cannot clear a row, so rows are ordered by how many audio rows they fill,
// then by their files, and a shard takes one stretch of that order: it rarely needs a new page. The rows at the
// default step count are dealt out first, one a shard: they are the long ones for the Python stage, which follows
const signature = ({ sounds }) => `${Object.keys(sounds).length}${audioInputs.map((input) => sounds[input] ?? '').join('/')}`;
const long = ({ name }) => name.endsWith('@default-steps');
const wanted = (args.includes('--guidance') ? guidanceRows(manifest, declaration, { steps: option('--steps') === null ? null : Number(option('--steps')), sounds: option('--sounds')?.split(',') ?? null }) : rows(manifest, synth.controls)).filter(({ name }) => only === null || only.includes(name)).sort((a, b) => signature(a).localeCompare(signature(b)));
const short = wanted.filter((row) => !long(row));
const mine = [...wanted.filter(long).filter((_, position) => position % shards === shard),
  ...short.slice(Math.floor((shard * short.length) / shards), Math.floor(((shard + 1) * short.length) / shards))];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const level = (samples) => {
  let peak = 0, power = 0;
  for (const value of samples) { peak = Math.max(peak, Math.abs(value)); power += value * value; }
  return { peak, rms: Math.sqrt(power / Math.max(1, samples.length)) };
};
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
const raw = (path, array) => writeFileSync(path, Buffer.from(Float32Array.from(array).buffer));

const { browser, context, page: firstPage, made } = await launch();
const index = [];

// The dialog as it stands: a switch as 0 or 1, a number as its text, an audio row as its file label
const shownRows = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('dialog [data-input]')].map((row) => {
  const box = row.querySelector('input[type=checkbox]');
  if (box) return [row.dataset.input, box.checked ? 1 : 0];
  const field = row.querySelector('[contenteditable]');
  return [row.dataset.input, field ? field.textContent.trim() : row.querySelector('.file')?.textContent ?? null];
})));
const errorReplies = () => window.__smWorkers.reduce((count, { replies }) => count + replies.filter(({ type }) => type === 'error').length, 0);

// One match through the dialog. Every value row is set, changed or not: a dialog starts from the last match's values.
const match = async (page, { name, values, sounds, backend }) => {
  const wanted = Object.fromEntries(valueInputs.map(({ name: input, default: initial }) => [input, values[input] ?? initial]));
  const clock = [Date.now()];
  const lap = () => { clock.push(Date.now()); return (clock.at(-1) - clock.at(-2)) / 1000; };
  const seconds = {};
  const before = await page.evaluate(`({ records: window.__records.length, errors: (${errorReplies})() })`);
  // a notice of an earlier match may still be on the page: this match's is one that was not there before
  const noticesShown = (source) => [...document.body.innerText.matchAll(new RegExp(source, 'g'))].map((found) => found[0]);
  const earlier = await page.evaluate(noticesShown, DialogPattern.source);
  await soundMatchButton(page).first().click(); await page.waitForTimeout(600);
  const item = await page.getByText('Match with options', { exact: false }).first().boundingBox();
  await page.mouse.click(item.x + 20, item.y + 6);
  await page.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
  seconds.openDialog = lap();
  for (const [input, value] of Object.entries(wanted)) {
    const row = page.locator(`dialog [data-input="${input}"]`);
    const box = row.locator('input[type=checkbox]');
    if ((await box.count()) > 0) {
      if ((await box.isChecked()) === (value !== 0)) continue;
      // the checkbox is a label over its input: clicked where it is, as a user does
      const label = await row.locator('label').last().boundingBox();
      await page.mouse.click(label.x + label.width / 2, label.y + label.height / 2);
    } else if ((await row.locator('[contenteditable]').textContent()).trim() !== String(value)) {
      await row.locator('[contenteditable]').click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type(String(value));
      await page.keyboard.press('Tab');
    }
  }
  for (const [input, sound] of Object.entries(sounds)) {
    const { file } = Sounds[sound];
    if ((await page.locator(`dialog [data-input="${input}"] .file`).textContent()) === file) continue;
    await page.evaluate((file) => { window.__pickerQueue.push(file); }, file);
    const choose = await page.locator(`dialog [data-input="${input}"]`).getByText('Choose…').boundingBox();
    await page.mouse.click(choose.x + choose.width / 2, choose.y + choose.height / 2);
    await page.waitForFunction(([input, file]) => document.querySelector(`dialog [data-input="${input}"] .file`)?.textContent === file, [input, file], { timeout: 10000 });
  }
  // the Backend row is a radio group: its label is clicked, and the choice read back
  const choice = await page.locator('dialog [data-input="Backend"] label', { hasText: backend === 'wasm' ? /^WASM$/ : /^WebGPU$/ }).boundingBox();
  await page.mouse.click(choice.x + choice.width / 2, choice.y + choice.height / 2);
  const shown = await shownRows(page);
  seconds.setRows = lap();
  await clickButton(page, 'Match');
  await page.waitForFunction(`window.__records.length > ${before.records} || (${errorReplies})() > ${before.errors} || /Sound Match failed/.test(document.body.innerText)`, null, { timeout: 9 * 60 * 1000, polling: 200 });
  seconds.untilRecord = lap();
  // the notice the user is left with
  const fresh = ([source, earlier]) => [...document.body.innerText.matchAll(new RegExp(source, 'g'))].map((found) => found[0]).find((text) => !earlier.includes(text)) ?? '';
  await page.waitForFunction(fresh, [DialogPattern.source, earlier], { timeout: 120000, polling: 200 }).catch(() => {});
  const notice = await page.evaluate(fresh, [DialogPattern.source, earlier]);
  seconds.untilNotice = lap();
  const got = await page.evaluate((records) => {
    if (window.__records.length <= records) return null;
    const { feeds } = window.__runs.at(-1);
    const dims = Object.fromEntries(window.__smWorkers.flatMap(({ ready }) => ready ?? []).map(({ name, dims }) => [name, dims]));
    // samples leave the page as base64 of their float32 bytes: as numbers a clip takes seconds to cross
    const packed = (samples) => {
      const bytes = new Uint8Array(Float32Array.from(samples).buffer);
      let text = '';
      for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
      return btoa(text);
    };
    const plain = (value) => (Array.isArray(value) && value.some((each) => ArrayBuffer.isView(each)) ? value.map(packed) : value.length > 16 ? packed(value) : Array.from(value, Number));
    const record = window.__records.at(-1);
    return { record: { ...record, state: undefined, audio: record.audio.map(packed) }, dims, feeds: Object.fromEntries(Object.entries(feeds).map(([key, value]) => [key, plain(value)])) };
  }, before.records);
  if (got !== null) {
    const floats = (text) => { const bytes = Buffer.from(text, 'base64'); return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4).slice(); };
    const unpacked = (value) => (typeof value === 'string' ? floats(value) : Array.isArray(value) && typeof value[0] === 'string' ? value.map(floats) : value);
    got.record.audio = got.record.audio.map(floats);
    got.feeds = Object.fromEntries(Object.entries(got.feeds).map(([key, value]) => [key, unpacked(value)]));
  }
  // dismissed, so the next match's notice is the only one on the page
  const ok = page.getByText('Ok', { exact: true }).last();
  if (await ok.isVisible().catch(() => false)) { const box = await ok.boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); }
  await page.waitForTimeout(500);
  seconds.collect = lap();
  return { wanted, shown, notice, seconds, ...(got ?? { record: null, feeds: null, dims: null }) };
};

const write = ({ name, origin, values: changed, sounds, backend, sweep }, { wanted, shown, notice, seconds, record, feeds, dims }) => {
  const folder = `${out}rows/${name}/`;
  const tensors = `${out}tensors/${name}/`;
  for (const each of [folder, tensors]) { rmSync(each, { recursive: true, force: true }); mkdirSync(each, { recursive: true }); }
  if (record === null) {
    writeFileSync(`${folder}metrics.json`, `${JSON.stringify({ row: name, origin, completed: false, notice }, null, 1)}\n`);
    index.push({ row: name, origin, completed: false, notice });
    check(`${name}: the match completed`, false, notice.slice(0, 200));
    return;
  }
  const sent = Object.fromEntries(valueInputs.map(({ name: input }) => [input, feeds[input][0]]));
  // a control that does not reach the graph with the value shown
  const unsent = valueInputs.filter(({ name: input }) => Number(shown[input]) !== sent[input] || wanted[input] !== sent[input]).map(({ name: input }) => `${input}: shown ${shown[input]}, wanted ${wanted[input]}, sent ${sent[input]}`);
  check(`${name}: every value row reaches the worker as shown`, unsent.length === 0, unsent.join('; '));
  const audio = Object.fromEntries(audioInputs.map((input) => {
    const channels = feeds[input];
    // the tensor as the worker builds it from the channels it was posted (host.mjs audioData)
    const tensor = audioData(channels, dims[input]);
    raw(`${tensors}${input}.f32`, tensor);
    const { file, path } = Sounds[sounds[input] ?? sounds[audioInputs[0]]];
    return [input, { file, path, chosenInRow: sounds[input] !== undefined, shown: shown[input], postedChannels: channels.length, postedFrames: channels[0].length, dims: dims[input],
      sha256: sha256(Buffer.from(tensor.buffer)), ...level(tensor) }];
  }));
  check(`${name}: the model ran on the backend chosen (${backend})`, record.backend === backend, record.backend);
  // a row that shows a file is fed that file
  const misfed = audioInputs.filter((input) => sounds[input] !== undefined && audio[input].shown !== audio[input].file);
  check(`${name}: every audio row shows the file chosen in it`, misfed.length === 0, misfed.join(', '));
  const noise = Object.fromEntries(manifest.inputs.filter(({ kind }) => kind === 'noise').map(({ name: input }) => {
    raw(`${tensors}${input}.f32`, feeds[input]);
    return [input, { elements: feeds[input].length, sha256: sha256(Buffer.from(Float32Array.from(feeds[input]).buffer)) }];
  }));
  writeFileSync(`${tensors}fed.json`, `${JSON.stringify({ values: sent, dims })}\n`);
  writeFileSync(`${tensors}record.json`, JSON.stringify({ outputs: record.outputs, lastInputs: record.lastInputs, events: record.events, sampleRate: record.sampleRate, frames: record.frames }));
  raw(`${tensors}match.f32`, record.audio.flatMap((channel) => Array.from(channel)));
  wav(`${folder}source.wav`, feeds[audioInputs[0]], record.sampleRate);
  for (const input of audioInputs.slice(1)) if (sounds[input] !== undefined) wav(`${folder}${input}.wav`, feeds[input], record.sampleRate);
  wav(`${folder}match.wav`, record.audio, record.sampleRate);
  writeFileSync(`${folder}feeds.json`, `${JSON.stringify({ row: name, origin, changed, dialog: shown, values: sent, audio, noise, backend: record.backend }, null, 1)}\n`);
  const pick = (type) => record.outputs.note_time.filter((_, row) => record.outputs.note_type[row] === type);
  const frames = (type) => record.events.notes.filter((note) => note.type === type).map(({ time }) => time);
  const note = { key: record.events.notes.filter(({ type }) => type === 0).map(({ key }) => key), onSeconds: pick(0), offSeconds: pick(1), onFrame: frames(0), offFrame: frames(1) };
  note.lengthFrames = note.offFrame.map((frame, row) => frame - note.onFrame[row]);
  writeFileSync(`${folder}events.json`, `${JSON.stringify({ note, columns: record.outputs, state: record.lastInputs, parameters: record.events.parameters, notes: record.events.notes }, null, 1)}\n`);
  const sound = level(record.audio.flatMap((channel) => Array.from(channel)));
  // the largest absolute value of the row the first graph returned: how far the prediction left its usual range
  const stateLargest = Object.values(record.lastInputs ?? {}).flat(Infinity).reduce((most, value) => Math.max(most, Math.abs(Number(value))), 0);
  const silent = sound.peak < silentPeak;
  const nearSilent = !silent && sound.rms < nearSilentRms;
  writeFileSync(`${folder}metrics.json`, `${JSON.stringify({ row: name, origin, sweep, completed: true, notice, ...sound, silent, nearSilent, note, stateLargest, backend: record.backend, inferenceMs: record.inferenceMs, harnessSeconds: seconds, steps: sent.steps, chromium: browser.version(), ...made }, null, 1)}\n`);
  index.push({ row: name, origin, completed: true });
  // settings.json `notice`: a match nobody can hear is not announced as one to play
  const noLength = note.lengthFrames.length > 0 && note.lengthFrames.every((length) => length <= 0);
  const seconds3 = (frame) => (frame / record.sampleRate).toFixed(3);
  const times = note.onFrame.every((frame, at) => notice.includes(`on at ${seconds3(frame)} s, off at ${seconds3(note.offFrame[at])} s`));
  if (silent || noLength) check(`${name}: a match that is silent or has a note of no length is not reported as a success, and its notice gives the note's times`,
    !/^Created/.test(notice) && /silent|no length/i.test(notice) && times, notice.slice(0, 240));
  else check(`${name}: a match that can be heard is reported as created`, /^Created [^\n]* on a new track/.test(notice), notice.slice(0, 160));
  // last: python.py takes a row once this is there
  writeFileSync(`${tensors}done`, '');
  check(`${name}: the rendered match is not silent (peak >= ${silentPeak})`, !silent, `peak ${sound.peak.toExponential(2)}, rms ${sound.rms.toExponential(2)}, note ${note.key[0]} on ${note.onSeconds[0]?.toFixed(4)} s off ${note.offSeconds[0]?.toFixed(4)} s`);
  if (nearSilent) check(`${name}: the rendered match is not near-silent (rms >= ${nearSilentRms})`, false, `rms ${sound.rms.toExponential(2)}`);
};

const run = async () => {
  mkdirSync(`${out}rows`, { recursive: true });
  // the worker's ready reply names each input's shape: kept beside lib.mjs's log of that worker
  await context.addInitScript(() => {
    const Logged = window.Worker;
    window.Worker = class extends Logged {
      constructor(url, options) {
        super(url, options);
        this.addEventListener('message', ({ data }) => { if (data?.type === 'ready' && this.__log) this.__log.ready = data.feeds.map(({ name, dims }) => ({ name, dims })); });
      }
    };
  });
  let page = null;
  let kept = null;
  for (const row of mine) {
    // a page whose dialog remembers a file this row leaves unchosen cannot run it
    if (page === null || audioInputs.some((input) => kept[input] !== undefined && row.sounds[input] === undefined)) {
      if (page !== null) { check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | ')); await page.close(); }
      const first = page === null;
      const booted = Date.now();
      page = first ? firstPage : await newPage(context);
      for (const { file, path } of Object.values(Sounds)) await page.route(`**/e2e-fixture/${file}`, (route) => route.fulfill({ path, contentType: 'audio/wav' }));
      await openStart(page);
      if (first) await loadSurgeUi(page);
      else {
        await soundMatchButton(page).first().waitFor({ timeout: 120000 });
        await page.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 120000 });
      }
      kept = {};
      console.log(`      page ready: ${((Date.now() - booted) / 1000).toFixed(1)} s`);
    }
    const started = Date.now();
    const result = await match(page, row).catch((error) => ({ wanted: {}, shown: {}, notice: `harness: ${String(error?.message ?? error).slice(0, 300)}`, record: null, feeds: null, dims: null }));
    Object.assign(kept, row.sounds);
    write(row, result);
    console.log(`      ${row.name}: ${((Date.now() - started) / 1000).toFixed(1)} s ${JSON.stringify(result.seconds ?? {})}`);
    // a failed dialog may be left open
    if (result.record === null) { await page.close(); page = null; }
  }
  if (page !== null) check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  writeFileSync(`${out}rows/browser-${shard}.json`, `${JSON.stringify({ title, chromium: browser.version(), ...made, rows: index }, null, 1)}\n`);
};
await run().catch(guard(browser, title));
await finish(browser, title);
