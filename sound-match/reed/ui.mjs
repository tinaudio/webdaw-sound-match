// Reed through the built studio's service and UI: the registry gets a second row (the studio's own file plus Reed's,
// from samples.json), the start page's device loads Reed from its Load button, Sound Match > Match with options opens
// the dialog generated from the Reed bundle's inputs, and each declared sound becomes a matched device. The worker,
// the model runtime, the plugin and the engine are the studio's own; only the files of the second synth are served
// from this directory. Each match is judged as the host check judges it (judge.mjs). Reed is made up: the checks
// assert and exit non-zero on a failure, and keep no audio and no dataset.
// usage: STUDIO_URL=http://127.0.0.1:<port> node reed/ui.mjs [--with-shipped]      (the built studio, served)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { launch, newPage, openStart, loadPluginUi, soundMatchButton, clickButton, check, finish, guard, shot, origin, PluginName, DialogPattern } from '../e2e/opendaw/lib.mjs';
import { judge, sound, wav } from './judge.mjs';
import { ClapId, Version } from './reed.mjs';

const here = new URL('.', import.meta.url).pathname;
const declaration = JSON.parse(readFileSync(`${here}samples.json`, 'utf8'));
const { synth, thresholds } = declaration;
const samples = declaration.samples.filter(({ name }) => declaration.ui.includes(name));
const manifest = JSON.parse(readFileSync(`${here}bundle/manifest.json`, 'utf8'));
const baseState = new Uint8Array(readFileSync(`${here}bundle/state.bin`));
const module = readFileSync(`${here}reed.wasm`);
// what a plugin's build writes beside its bundle; a bare module.wasm is a bundle
const digest = { file: 'reed.wasm', sha256: createHash('sha256').update(module).digest('hex'), bytes: module.length, clapId: ClapId, version: Version };
const title = 'reed through the UI';
// narrower than this, a file's name in the dialog is not a name: about four characters
const MinNameWidth = 30;
// the file a sample's sound is chosen from: 16-bit, at the input's rate
const InputRate = manifest.inputs.find(({ kind }) => kind === 'audio').sampleRate;
const fileOf = (sample) => `reed-${sample.name}.wav`;

const { browser, context, page } = await launch();
const requests = [];
// the second synth's files and the registry that names it, on every page of the context and in their workers
const serveReed = async () => {
  await context.route('**/sound-match/synths.json', async (route) => {
    const response = await route.fetch();
    const rows = response.ok() && (response.headers()['content-type'] ?? '').includes('json') ? await response.json() : [];
    await route.fulfill({ json: [...rows, synth] });
  });
  await context.route('**/sound-match/reed/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/sound-match/reed/')[1];
    requests.push(path);
    if (path === 'reed.wclap.json') return route.fulfill({ json: digest });
    if (path.includes('..') || !existsSync(`${here}${path}`)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ path: `${here}${path}`, contentType: 'application/octet-stream' });
  });
  // on the page: the harness serves its own fixture sounds there, and a page's routes come first
  await page.route('**/e2e-fixture/reed-*.wav', (route) => {
    const name = new URL(route.request().url()).pathname.split('/e2e-fixture/reed-')[1].replace(/\.wav$/, '');
    const sample = samples.find((each) => each.name === name);
    return route.fulfill({ body: wav([sound(sample.sound, InputRate, InputRate * 2)], InputRate), contentType: 'audio/wav' });
  });
};
const text = (target = page) => target.evaluate(() => document.body.innerText);

// Sound Match > Match with options on `target`, for one declared sample; returns the run as judge.mjs takes it
const match = async (sample) => {
  await soundMatchButton(page).first().click(); await page.waitForTimeout(600);
  const item = await page.getByText('Match with options', { exact: false }).first().boundingBox();
  await page.mouse.click(item.x + 20, item.y + 6);
  await page.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
  const rows = await page.locator('dialog [data-input]').evaluateAll((elements) => elements.map((element) => [element.dataset.input, element.querySelector('label')?.textContent]));
  for (const [name, value] of Object.entries({ tilt: 0, octave: 0, ...sample.values })) {
    await page.locator(`dialog [data-input="${name}"] [contenteditable]`).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type(String(value));
    await page.keyboard.press('Tab');
  }
  await page.evaluate((file) => { window.__pickerQueue.push(file); }, fileOf(sample));
  const choose = await page.locator('dialog [data-input="target"]').getByText('Choose…').boundingBox();
  await page.mouse.click(choose.x + choose.width / 2, choose.y + choose.height / 2);
  await page.locator('dialog [data-input="target"] .file', { hasText: fileOf(sample) }).waitFor({ state: 'attached', timeout: 10000 });
  await page.waitForTimeout(500);
  const note = await page.locator('dialog [data-input="target"] .note').textContent();
  // the name and the note share a row: the note must not leave the name without room
  const nameWidth = await page.locator('dialog [data-input="target"] .file').evaluate((element) => element.getBoundingClientRect().width);
  await shot(page, `reed-${sample.name}-1-dialog`);
  const before = await page.evaluate(() => window.__records.length);
  await clickButton(page, 'Match');
  await page.waitForFunction(([source, count]) => window.__records.length > count || /Sound Match failed/.test(document.body.innerText) && new RegExp(source).test(document.body.innerText),
    [DialogPattern.source, before], { timeout: 5 * 60 * 1000, polling: 100 });
  await page.waitForFunction((source) => new RegExp(source).test(document.body.innerText), DialogPattern.source, { timeout: 60000, polling: 100 });
  const toast = (await text()).match(DialogPattern)?.[0] ?? '';
  await shot(page, `reed-${sample.name}-2-result`);
  const taken = await page.evaluate((count) => {
    if (window.__records.length <= count) return null;
    const record = window.__records.at(-1);
    const { feeds } = window.__runs.at(-1);
    return {
      record: { ...record, state: Array.from(record.state) },
      fed: Array.from(feeds.target[0]), channels: feeds.target.length,
      values: Object.fromEntries(Object.entries(feeds).filter(([name]) => name !== 'target').map(([name, value]) => [name, Number(value[0])])),
    };
  }, before);
  // the toast leaves before the next match starts
  await page.waitForFunction((source) => !new RegExp(source).test(document.body.innerText), DialogPattern.source, { timeout: 60000, polling: 200 }).catch(() => {});
  return { rows, note, nameWidth, toast, taken };
};

const run = async () => {
  await serveReed();
  await openStart(page);
  const loadReed = page.getByText(`Load ${synth.name}`, { exact: true });
  const offered = await loadReed.waitFor({ timeout: 15000 }).then(() => true, () => false);
  check('row 6, 16: the start device offers the second synth beside the shipped one', offered && await page.getByText(`Load ${PluginName}`, { exact: true }).isVisible(),
    (await text()).split('\n').filter((line) => line.startsWith('Load ')).join(' | '));
  if (!offered) {
    check('row 7: the second synth\'s digest file was asked for', requests.includes('reed.wclap.json'), `requests under sound-match/reed/: ${requests.join(' ') || 'none'}`);
    return;
  }
  check('the Sound Match menu is hidden until a plugin of the registry is loaded', !(await soundMatchButton(page).isVisible()));
  await loadPluginUi(page, synth.name, 'Sound Match checks');
  check('row 7: the plugin was fetched through the row\'s digest file', requests.includes('reed.wclap.json') && requests.includes('reed.wasm'), requests.join(' '));
  check('row 6: a device that holds the second synth shows its name, its vendor and the Sound Match menu',
    (await text()).includes(synth.name) && (await text()).includes('Sound Match checks') && await soundMatchButton(page).isVisible());
  await shot(page, 'reed-0-loaded');
  for (const sample of samples) {
    const { rows, note, nameWidth, toast, taken } = await match(sample);
    const label = `ui ${sample.name}`;
    check(`${label}: the dialog is the Reed bundle's inputs, captioned by the row's controls, with no seed`,
      JSON.stringify(rows) === JSON.stringify([['target', 'Target from'], ['tilt', 'Tilt'], ['octave', 'octave'], ['Backend', 'Backend'], ['WASM threads', 'WASM threads']]), JSON.stringify(rows));
    check(`${label}: the chosen file's name can be read beside that note (at least ${MinNameWidth} px wide)`, nameWidth >= MinNameWidth, `${nameWidth.toFixed(0)} px`);
    check(`${label}: the dialog says what of the 2 s file the model will not hear`, /^only the first (1|1\.5) s of 2 s are matched$/.test(note ?? ''), note ?? '');
    if (taken === null) {
      check(`${label}: the match returned a record`, false, toast.slice(0, 300));
      continue;
    }
    const { record } = taken;
    const result = {
      fed: Float32Array.from(taken.fed), values: taken.values, columns: record.outputs, events: record.events, state: Uint8Array.from(record.state),
      audio: [Float32Array.from(record.audio[0]), Float32Array.from(record.audio[1])], sampleRate: record.sampleRate, frames: record.frames, backend: record.backend, plugin: record.plugin,
    };
    const verdict = judge(sample, thresholds, result, baseState);
    for (const { name, value, threshold, pass } of verdict.checks) check(`${label}: ${name} ${threshold}`, pass, String(value));
    check(`${label}: row 8: the run used the Reed bundle and the Reed plugin`, taken.channels === 1 && record.plugin.clapId === ClapId && record.plugin.version === Version && Object.keys(taken.values).join() === 'tilt,octave',
      `${record.plugin.clapId} ${record.plugin.version}, target ${taken.channels} x ${taken.fed.length}, values ${JSON.stringify(taken.values)}`);
    const keys = record.events.notes.filter(({ type }) => type === 0).map(({ key }) => key).join(', ');
    check(`${label}: the result toast reports a new device with the model's 7 parameter events and both notes`,
      new RegExp(`^Created the preset Match .* on a new track from ${fileOf(sample).replace(/[.]/g, '\\.')}: 7 parameters, MIDI note ${keys} \\(wasm`).test(toast), toast.slice(0, 220));
  }
  // the engine: the last matched device plays its region's two notes when the transport runs. Every matched device
  // plays with it, each on its own track, so the last one is heard as a line at each of its notes' pitches: at least
  // -60 dB there and 30 dB over the level three semitones above, where no device of this run plays
  const last = await page.evaluate(() => window.__records.at(-1)?.events.notes.filter(({ type }) => type === 0).map(({ key }) => key) ?? []);
  if (last.length === 2) {
    await page.keyboard.press('Space');
    const heard = await page.evaluate(async (keys) => {
      const wanted = keys.map((key) => 440 * 2 ** ((key - 69 + 0.07) / 12));
      const seen = { rms: 0, near: wanted.map(() => false) };
      for (let poll = 0; poll < 80; poll++) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        if (!window.__tap) continue;
        seen.rms = Math.max(seen.rms, window.__rms());
        const spectrum = window.__spectrum();
        const level = (hz) => { const bin = Math.round(hz * 8192 / window.__audioContext.sampleRate); return Math.max(...spectrum.slice(bin - 1, bin + 2)); };
        wanted.forEach((hz, index) => { if (level(hz) >= -60 && level(hz) - level(hz * 2 ** (3 / 12)) >= 30) seen.near[index] = true; });
      }
      return { ...seen, wanted };
    }, last);
    await page.keyboard.press('Space');
    check('the matched device sounds when the transport plays, at both notes\' pitches', heard.rms > 1e-3 && heard.near.every(Boolean),
      `output RMS ${heard.rms.toFixed(4)}, a line seen at ${heard.wanted.map((hz, index) => `${hz.toFixed(1)} Hz: ${heard.near[index]}`).join(', ')}`);
    await shot(page, 'reed-3-played');
  }
  check('row 8: the worker loaded the Reed bundle from its own directory', await page.evaluate(() => window.__smWorkers.some(({ posted }) => posted.some(({ type }) => type === 'load'))) && requests.includes('bundle/manifest.json'), requests.join(' '));
  // the shipped synth beside it, where its bundle is installed: one profile, both models kept
  const cached = () => page.evaluate(async () => {
    let [directory, count] = [await navigator.storage.getDirectory(), 0];
    try { for (const part of ['sound-match', 'model']) directory = await directory.getDirectoryHandle(part); } catch { return 0; }
    for await (const name of directory.keys()) count += name.length > 0 ? 1 : 0;
    return count;
  });
  const reedFiles = manifest.graphs.length + 1;
  check('the Reed bundle\'s files are in the model cache', (await cached()) >= reedFiles, `${await cached()} files`);
  const model = `${here}../../packages/app/studio/public/sound-match/model/manifest.json`;
  if (process.argv.includes('--with-shipped') && existsSync(model)) {
    const shipped = JSON.parse(readFileSync(model, 'utf8'));
    const other = await newPage(context);
    await openStart(other);
    await loadPluginUi(other, PluginName, 'Surge Synth Team');
    await soundMatchButton(other).click(); await other.waitForTimeout(600);
    const item = await other.getByText('Match with options', { exact: false }).first().boundingBox();
    await other.mouse.click(item.x + 20, item.y + 6);
    await other.locator('dialog [data-input="steps"] [contenteditable]').click();
    await other.keyboard.press('Control+a'); await other.keyboard.type('20'); await other.keyboard.press('Tab');
    const choose = await other.locator('dialog [data-input]', { hasText: 'Choose…' }).first().getByText('Choose…').boundingBox();
    await other.mouse.click(choose.x + choose.width / 2, choose.y + choose.height / 2);
    await other.waitForTimeout(1000);
    await clickButton(other, 'Match');
    await other.waitForFunction((source) => new RegExp(source).test(document.body.innerText), DialogPattern.source, { timeout: 30 * 60 * 1000, polling: 200 });
    const toast = (await text(other)).match(DialogPattern)?.[0] ?? '';
    check('row 8: the shipped synth matches in the same profile, with its own bundle', /^Created .* on a new track.*: 89 parameters/.test(toast), toast.slice(0, 200));
    check('row 8: both bundles\' files stay in the model cache', (await cached()) === reedFiles + shipped.graphs.length + 1, `${await cached()} files`);
    check('no page error on the shipped synth\'s page', other.errors.length === 0, other.errors.slice(0, 2).join(' | '));
  }
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
};
await run().catch(guard(browser, title));
console.log(`studio: ${origin}`);
await finish(browser, title);
