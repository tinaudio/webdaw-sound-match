// A v2 bundle through the built studio's UI: the start page's device -> Load Surge XT 1.3.4 (Sound Match) -> Sound
// Match > Match with options -> the dialog generated from the bundle's inputs -> Match -> the result toast and the new
// device. The first match is real on every side (the exported bundle, the plugin, reference.wav), so it leaves
// evidence: a Lance dataset and a zip with reference.wav, match.wav, params.json and metrics.json, the match scored
// against the sound by a metric and threshold fixed in lib.mjs. The plugin's clock is pinned (lib.mjs RenderSeed), so
// the same prediction renders to the same samples; under lib.mjs's JudgedFromSteps the score is written and not judged.
// Exits non-zero on any failed assertion.
// usage: [SM_BACKEND=wasm] [SM_STEPS=5] [SM_THREADS=1] [SM_RENDER_SEED=0|real] [STUDIO_URL=http://localhost:8080] node e2e/opendaw/v2-match.mjs [name=value ...]
//          [--out record.json] [--expect record.json] [--tolerance 1e-5] [--two-input] [--evidence name]
//   SAMPLES_ZIP=<path> also copies the zip there
//   name=value sets the dialog row captioned `name` (a value input of the bundle); the sound is e2e/opendaw/reference.wav
//   --expect: a record of the same bundle and settings (for instance SM_THREADS=1); every event column must be within
//   the tolerance of it, the integer columns equal
//   --two-input: three matches instead of one. The bundle's first audio input alone (the host feeds it to every audio
//   input), then a different file in each audio row, then the two files swapped. Each row must show its own file, and
//   the three predictions must differ: an override that is dropped or swapped would pass a one-sound run. The second
//   file is a made-up tone, so these two matches assert and leave no evidence.
import { readFileSync, writeFileSync } from 'node:fs';
import { defaultDirectory, launch, newPage, openStart, loadSurgeUi, soundMatchButton, clickButton, runOf, writeEvidence, check, finish, guard, shot, here, out, DialogPattern, Backend, Steps, RenderSeed } from './lib.mjs';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const recordPath = option('--out') ?? `${out}v2-match-record.json`;
const expected = option('--expect') ? JSON.parse(readFileSync(option('--expect'), 'utf8')) : null;
const tolerance = Number(option('--tolerance') ?? 1e-5);
const given = args.filter((arg) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)).map((arg) => arg.split('='));
// the step count is lib.mjs's unless the command names one
const settings = given.some(([name]) => name === 'steps') ? given : [['steps', Steps], ...given];
const title = `v2 match through the UI (${Backend}, ${settings.find(([name]) => name === 'steps')[1]} steps${process.env.SM_THREADS ? `, ${process.env.SM_THREADS} thread` : ''})`;
const manifest = JSON.parse(readFileSync(`${here}../../../packages/app/studio/public/sound-match/${defaultDirectory}manifest.json`, 'utf8'));
const twoInput = args.includes('--two-input');
const { browser, context, page, made } = await launch();
const evidence = option('--evidence') ?? `v2-match-${Backend}`;
const audioInputs = manifest.inputs.filter(({ kind }) => kind === 'audio').map(({ name }) => name);
const Sounds = ['reference.wav', 'second.wav'];

// One match on a page that is on the start project. `files`: audio input name -> fixture file, in the order chosen.
const match = async (target, files, label) => {
  await soundMatchButton(target).click(); await target.waitForTimeout(600);
  const item = await target.getByText('Match with options', { exact: false }).first().boundingBox();
  await target.mouse.click(item.x + 20, item.y + 6);
  await target.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
  const rows = await target.locator('dialog [data-input]').evaluateAll((elements) => elements.map((element) => element.dataset.input));
  const declared = manifest.inputs.filter(({ kind }) => kind !== 'noise').map(({ name }) => name);
  check(`${label}: the dialog has one row per audio and value input the bundle declares, captioned by name`,
    declared.every((name) => rows.includes(name)) && rows.filter((name) => !['Model', 'Seed', 'Backend', 'WASM threads'].includes(name)).length === declared.length,
    rows.join(' '));
  for (const [name, value] of settings) {
    const field = target.locator(`dialog [data-input="${name}"] [contenteditable]`);
    await field.click();
    await target.keyboard.press('Control+a');
    await target.keyboard.type(String(value));
    await target.keyboard.press('Tab');
  }
  for (const [name, file] of Object.entries(files)) {
    await target.evaluate((file) => { window.__pickerQueue.push(file); }, file);
    // the button is a label over its input: clicked where it is, as a user does
    const choose = await target.locator(`dialog [data-input="${name}"]`).getByText('Choose…').boundingBox();
    await target.mouse.click(choose.x + choose.width / 2, choose.y + choose.height / 2);
    await target.waitForFunction(([name, file]) => document.querySelector(`dialog [data-input="${name}"] .file`)?.textContent === file, [name, file], { timeout: 10000 }).catch(() => {});
  }
  const labels = await target.evaluate((names) => Object.fromEntries(names.map((name) => [name, document.querySelector(`dialog [data-input="${name}"] .file`)?.textContent ?? null])), Object.keys(files));
  check(`${label}: each audio row shows the file chosen in it`, Object.entries(files).every(([name, file]) => labels[name] === file), JSON.stringify(labels));
  await shot(target, `v2-match-${label}-1-dialog`);
  await clickButton(target, 'Match');
  await target.waitForFunction((source) => new RegExp(source).test(document.body.innerText), DialogPattern.source, { timeout: 60 * 60 * 1000, polling: 200 });
  const dialog = (await target.evaluate(() => document.body.innerText)).match(DialogPattern)?.[0] ?? '';
  await shot(target, `v2-match-${label}-2-result`);
  check(`${label}: the result toast reports a new device on a new track`, /^Created .* on a new track/.test(dialog), dialog.slice(0, 200));
  await target.waitForTimeout(1500);
  await shot(target, `v2-match-${label}-3-device`);
  return target.evaluate(() => {
    const last = window.__records.at(-1);
    return last ? { ...last, state: Array.from(last.state) } : null;
  });
};
// the largest difference between two records' event columns
const distance = (a, b) => Object.entries(a.outputs).reduce((most, [name, column]) =>
  column.reduce((seen, value, index) => Math.max(seen, Math.abs(value - (b.outputs[name]?.[index] ?? NaN))), most), 0);

const run = async () => {
  await openStart(page);
  check('the studio is cross-origin isolated', await page.evaluate(() => crossOriginIsolated));
  await loadSurgeUi(page);
  const record = await match(page, { [audioInputs[0]]: Sounds[0] }, 'one');
  if (record !== null) {
    const paths = await writeEvidence(evidence, [{ name: 'reference', run: await runOf(page, 0) }], made, audioInputs[0]);
    console.log(`dataset: ${paths.dataset}\nsamples: ${paths.zip}`);
  }
  if (twoInput && record !== null) {
    check('the bundle declares two audio inputs', audioInputs.length === 2, audioInputs.join(' '));
    // each on its own page of the same profile: the stored plugin is loaded at boot
    const other = async (files, label) => {
      const fresh = await newPage(context);
      await openStart(fresh);
      await soundMatchButton(fresh).waitFor({ timeout: 120000 });
      await fresh.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 120000 });
      return match(fresh, files, label);
    };
    const both = await other({ [audioInputs[0]]: Sounds[0], [audioInputs[1]]: Sounds[1] }, 'two');
    const swapped = await other({ [audioInputs[0]]: Sounds[1], [audioInputs[1]]: Sounds[0] }, 'swapped');
    if (both !== null && swapped !== null) {
      const [oneTwo, twoSwapped, oneSwapped] = [distance(record, both), distance(both, swapped), distance(record, swapped)];
      check('a second file in the second audio row changes the prediction', oneTwo > 1e-6, `largest event-column difference ${oneTwo.toExponential(2)}`);
      check('swapping the two files changes it again', twoSwapped > 1e-6 && oneSwapped > 1e-6, `two vs swapped ${twoSwapped.toExponential(2)}, one vs swapped ${oneSwapped.toExponential(2)}`);
    } else check('the two-file and swapped matches returned a record', false);
  }
  check('the worker returned one record', record !== null && (await page.evaluate(() => window.__records.length)) === 1);
  check(`the model ran on ${Backend}`, record?.backend === Backend, record?.backend);
  check(`the plugin's clock was ${RenderSeed === null ? 'the real one' : `pinned to seed ${RenderSeed}`}`, record?.renderSeed === RenderSeed, String(record?.renderSeed));
  if (record === null) return;
  const peak = record.audio.flat().reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  check('the render completed and is audible', record.audio.length === 2 && record.audio[0].length === record.frames && peak > 1e-3 && peak <= 1, `peak ${peak.toFixed(4)}`);
  check('the worker checked the plugin the bundle names', record.plugin.clapId === manifest.plugin.id && manifest.plugin.versions.includes(record.plugin.version),
    `${record.plugin.clapId} ${record.plugin.version}`);
  check('the events are the last graph\'s columns: one parameter event per row, notes paired',
    record.events.parameters.length === record.outputs.param_id.length && record.events.notes.length === record.outputs.note_type.length,
    `${record.events.parameters.length} parameter events, ${record.events.notes.length} note events`);
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  if (expected !== null) {
    const worst = Object.entries(expected.outputs).reduce((most, [name, column]) =>
      column.reduce((seen, value, index) => Math.max(seen, Math.abs(value - (record.outputs[name]?.[index] ?? NaN))), most), 0);
    const integers = Object.entries(expected.outputs).filter(([, column]) => column.every(Number.isInteger))
      .every(([name, column]) => JSON.stringify(column) === JSON.stringify(record.outputs[name]));
    check(`the prediction is within ${tolerance} of the expected record, integer columns equal`, worst <= tolerance && integers,
      `largest difference ${worst.toExponential(2)} over ${Object.keys(expected.outputs).length} event columns`);
  }
  writeFileSync(recordPath, JSON.stringify({ title, settings: Object.fromEntries(settings), chromium: browser.version(), ...record }));
  console.log(`record: ${recordPath} (${record.backend}, ${(record.inferenceMs / 1000).toFixed(1)} s in the graphs)`);
};
await run().catch(guard(browser, title));
await finish(browser, title);
