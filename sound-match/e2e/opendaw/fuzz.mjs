// A seeded fuzzer of Sound Match on a served studio, as a visitor could drive it: odd input files, every row of the
// options dialog at random, each model, both backends, and misbehaviour around a match. Headless Chromium, one
// browser profile, the page as served (nothing of the studio is stubbed but the file chooser's window: the studio's
// <input type=file> path is filled with real files from disk, fuzz-files.mjs).
//   STUDIO_URL=https://<host> node e2e/opendaw/fuzz.mjs --seed <n> [--cases 50] [--from 0] [--kinds match,behaviour]
//       [--only <behaviour>] [--minutes <n>] [--log fuzz.jsonl] [--files <dir>] [--profile <dir>] [--fresh] [--max-steps 200] [--bundled] [--file <name>] [--second <name>]
// --file and --second put that file of fuzz-files.mjs in the first and the second audio row of every match case.
// A case is a function of (seed, its number) and the site's registry; `--seed S --from N --cases 1 --fresh` replays
// case N of seed S on a new page. Every line of the log and of the console carries seed/number.
// Outcome classes, one per case:
//   audible          a match was made and its rendered clip has a level
//   silent-warned    the studio said the match is silent or its note has no length
//   silent-unwarned  the studio said "Created" and the rendered clip has no level
//   refused          a message that says what is wrong, in the dialog or as a notice
//   unhelpful        a message that does not (see Unhelpful below)
//   exception        an uncaught exception in the page, whatever else happened
//   hang             no outcome within the case's cap and the progress text stood still; the wait is in `seconds`
//   slow             no outcome within the cap while the progress text still moved
//   crash            the page crashed, closed or navigated away
//   harness          the fuzzer itself failed to drive the page: not a finding about the studio
// Nothing is judged: the exit code is 0 when the run finished. The log is the result. Each line names the commit the
// site's /version.json gave before the case (null where a site has none).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newPage, openStart, loadSurgeUi, soundMatchButton, GpuArgs, DialogPattern, origin, out } from './lib.mjs';
import { catalogue, fileOf } from './fuzz-files.mjs';

const args = process.argv.slice(2);
const option = (name, fallback = null) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const Seed = Number(option('--seed', 1));
const From = Number(option('--from', 0));
const Cases = Number(option('--cases', 50));
const Minutes = Number(option('--minutes', 0));
const Kinds = option('--kinds', 'match,behaviour').split(',');
const Only = option('--only');
const MaxSteps = Number(option('--max-steps', 200));
const Fresh = args.includes('--fresh');
// --bundled: an audio row may take one of the site's bundled sounds instead of a file, and may be auditioned
const Bundled = args.includes('--bundled');
const Forced = [option('--file'), option('--second')];
const logPath = option('--log', `${out}fuzz-${Seed}.jsonl`);
const filesDir = option('--files', `${out}fuzz-files`);
const profile = option('--profile') ?? mkdtempSync(join(tmpdir(), 'sound-match-fuzz-'));
mkdirSync(out, { recursive: true });

// what a message must not look like to count as saying what is wrong
const Unhelpful = /undefined|\[object |TypeError|RangeError|ReferenceError|\bNaN\b|\bnull\b|ERR:|Error:|\bat [\w.$]+ \(|^.{0,12}$/;
const SilentPeak = 1e-3;
// raised when the draws change: a line replays with the fuzzer of its own Draws
const Draws = 3;
const Behaviours = ['second-while-running', 'cancel', 'undo-redo', 'reload-mid-run', 'two-tabs', 'corrupt-stored', 'dialog-open-close', 'chooser-dismissed', 'many-matches',
  'network-drop', 'reload-mid-download', 'switch-model-mid-download'];

// mulberry32 over a mix of the seed and the case number
const generator = (seed, number) => {
  let state = (Math.imul(seed | 0, 0x9E3779B1) ^ Math.imul((number + 1) | 0, 0x85EBCA6B)) | 0;
  const next = () => {
    state = (state + 0x6D2B79F5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(next() * list.length)];
  const weighted = (list) => {
    let at = next() * list.reduce((sum, { weight }) => sum + weight, 0);
    for (const entry of list) { at -= entry.weight; if (at <= 0) return entry; }
    return list.at(-1);
  };
  return { next, pick, weighted, chance: (odds) => next() < odds, between: (low, high) => low + next() * (high - low) };
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const registry = await (await fetch(`${origin}/sound-match/synths.json`)).json();
// each model's own defaults: a row a case does not fuzz is set to its default, so a case does not depend on the cases before it
const defaults = {};
for (const { modelName, model } of registry) defaults[modelName] = Object.fromEntries((await (await fetch(`${origin}/sound-match/${model}manifest.json`)).json()).inputs.filter(({ kind }) => kind === 'value').map(({ name, default: initial }) => [name, initial]));
const Files = catalogue();

// ---- what a case will do, drawn before anything is touched ----
const drawValue = (random, name, { control, min, max }, initial) => {
  if (control === 'toggle') return random.chance(0.3) ? (initial === 0 ? 1 : 0) : initial;
  if (name === 'steps') return random.chance(0.03) ? random.pick(['0', '-5', '2.5', 'many', String(max), String(max + 1)]) : random.pick([1, 2, 5, 5, 5, 20, 20, 50, MaxSteps].filter((steps) => steps <= MaxSteps));
  const roll = random.next();
  if (roll < 0.5) return initial;
  if (roll < 0.8) return control === 'int' ? Math.round(random.between(min, max)) : Number(random.between(min, max).toFixed(3));
  if (roll < 0.98) return random.pick([min, max]);
  // what the dialog must refuse: outside the range, a fraction in a whole-number row, not a number, nothing
  return random.pick([String(max + 1), String(min - 1), control === 'int' ? '1.5' : '1e9', 'abc', '', '-', '1e400']);
};
const drawMatch = (random) => {
  const model = random.pick(registry);
  const entry = random.weighted([{ name: 'options', weight: 8 }, { name: 'one-file', weight: 1 }, { name: 'two-files', weight: 1 }]).name;
  const files = [random.weighted(Files).name, ...(random.chance(entry === 'two-files' ? 0.9 : 0.4) ? [random.weighted(Files).name] : [])];
  const values = {};
  // drawn for every control of the row; applied to the rows the model's dialog has
  for (const [name, control] of Object.entries(model.controls)) if (defaults[model.modelName][name] !== undefined) values[name] = { draw: drawValue(random, name, control, defaults[model.modelName][name]), control };
  // drawn last, so a case without --bundled is the case it was before the site had bundled sounds
  const late = () => ({ bundled: files.map(() => (random.chance(0.3) ? random.next() : null)), audition: random.chance(0.25) });
  return { kind: 'match', model: model.modelName, entry, files, values, backend: random.chance(0.7) ? 'WebGPU' : 'WASM', late, seed: random.chance(0.1) ? random.pick(['0', '4294967295', '4294967295', '0', '4294967296', '-1', 'x', '3.5']) : '17' };
};
const drawCase = (number) => {
  const random = generator(Seed, number);
  const kind = random.pick(Kinds);
  if (kind === 'behaviour') return { random, kind, behaviour: Only ?? random.pick(Behaviours.slice(0, 9)), delay: random.between(0, 15000), count: Math.round(random.between(8, 30)), plan: drawMatch(random) };
  return { random, ...drawMatch(random) };
};

// ---- the browser ----
const launchContext = (directory) => chromium.launchPersistentContext(directory, {
  headless: true, viewport: { width: 1600, height: 1000 }, args: ['--autoplay-policy=no-user-gesture-required', '--js-flags=--expose-gc', ...GpuArgs],
});
let context = await launchContext(profile);
// a browser that died takes its context with it: the next case gets a new one on the same profile
const alive = { context: true };
context.on('close', () => { alive.context = false; });
const watched = new WeakMap();
const open = async (owner = context) => {
  const page = await newPage(owner, { gpu: true });
  // the page as deployed: openDAW's own servers are asked, not stubbed
  await page.unroute(/https:\/\/(api|assets)\.opendaw\.studio\/.*/);
  // without the File System Access API the studio opens an <input type=file>, which takes real files from disk
  await page.addInitScript(() => { window.showOpenFilePicker = undefined; });
  const state = { errors: [], console: [], crashed: false, chooser: [], choosers: 0, cases: 0 };
  watched.set(page, state);
  page.on('pageerror', (error) => state.errors.push(String(error.message).slice(0, 300)));
  page.on('console', (message) => { if (message.type() === 'error' && !/opendaw\.studio|ERR_FAILED|Failed to load resource/.test(message.text())) state.console.push(message.text().slice(0, 300)); });
  page.on('crash', () => { state.crashed = true; });
  page.on('close', () => { state.crashed = true; });
  page.on('filechooser', (chooser) => { state.choosers += 1; chooser.setFiles(state.chooser.shift() ?? []).catch(() => {}); });
  await openStart(page);
  // a profile that stored the plugin has it on the device at boot, and no Load button
  const stored = await Promise.race([soundMatchButton(page).first().waitFor({ timeout: 8000 }).then(() => true, () => false), page.getByText(/^Load Surge XT/).first().waitFor({ timeout: 8000 }).then(() => false, () => false)]);
  if (stored || await soundMatchButton(page).first().isVisible().catch(() => false)) await page.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 120000 });
  else await loadSurgeUi(page);
  return page;
};
const text = (page) => page.evaluate(() => document.body.innerText);
const notices = (page) => page.evaluate((source) => [...document.body.innerText.matchAll(new RegExp(source, 'g'))].map((found) => found[0]), DialogPattern.source);
const openDialogs = (page) => page.evaluate(() => [...document.querySelectorAll('dialog')].filter((dialog) => dialog.open).map((dialog) => dialog.innerText.slice(0, 300)));
const clickAt = async (locator) => {
  // the dialog scrolls: a row below its fold is brought into view first
  await locator.scrollIntoViewIfNeeded({ timeout: 10000 }).catch(() => {});
  const box = await locator.boundingBox({ timeout: 10000 });
  if (box === null) throw new Error('nothing to click');
  await locator.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};
const menu = async (page, entry) => {
  await soundMatchButton(page).first().click({ timeout: 15000 });
  await page.waitForTimeout(500);
  const item = await page.getByText(entry, { exact: false }).first().boundingBox({ timeout: 10000 });
  await page.mouse.click(item.x + 20, item.y + 6);
};
// every dialog shut and every notice acknowledged, so the next case starts from the studio
const settle = async (page) => {
  for (let round = 0; round < 6 && (await openDialogs(page)).length > 0; round++) {
    const button = page.locator('dialog[open]').last().getByText(/^(Cancel|Ok|OK|Close)$/).first();
    if (await button.isVisible().catch(() => false)) await clickAt(button).catch(() => {});
    else await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }
  return (await openDialogs(page)).length === 0;
};
const type = async (page, row, value) => {
  await row.locator('[contenteditable]').click();
  await page.keyboard.press('Control+a');
  if (String(value) === '') await page.keyboard.press('Delete'); else await page.keyboard.type(String(value));
  await page.keyboard.press('Tab');
};

// ---- one match through the UI ----
// Sets the dialog (or takes a quick entry), presses Match and returns without waiting: { started, said? }.
const start = async (page, plan, note) => {
  const state = watched.get(page);
  state.chooser.length = 0;
  const paths = plan.files.map((name) => fileOf(filesDir, name));
  if (paths.includes(null)) return { started: false, skipped: `cannot make ${plan.files[paths.indexOf(null)]} here` };
  if (plan.entry !== 'options') {
    const model = await page.getByText(/^Model: /).first().textContent({ timeout: 100 }).catch(() => null);
    note.model = model ?? 'as the device holds';
    state.chooser.push(plan.entry === 'two-files' ? paths : [paths[0]]);
    await menu(page, plan.entry === 'two-files' ? 'Match two files' : 'Match an audio file');
    // one file given to the two-file entry: the studio asks for the second behind a button
    if (plan.entry === 'two-files' && paths.length === 1) {
      const more = page.getByText('Choose...', { exact: true }).last();
      if (await more.waitFor({ timeout: 20000 }).then(() => true, () => false)) { state.chooser.push([paths[0]]); await clickAt(more); }
    }
    return { started: true };
  }
  await menu(page, 'Match with options');
  await page.locator('dialog[open] [data-input]').first().waitFor({ timeout: 30000 });
  const chosen = () => page.evaluate(() => [...document.querySelectorAll('dialog[open] [data-input="Model"] label')].find((label) => label.querySelector('input')?.checked || label.previousElementSibling?.checked || label.control?.checked)?.textContent?.trim() ?? null);
  if ((await page.locator('dialog[open] [data-input="Model"]').count()) > 0 && (await chosen()) !== plan.model) {
    await clickAt(page.locator('dialog[open] [data-input="Model"]').getByText(plan.model, { exact: true }));
    // another model's dialog replaces this one
    await page.waitForFunction((name) => [...document.querySelectorAll('dialog[open] [data-input="Model"] input')].some((input) => input.checked && (input.closest('label') ?? input.nextElementSibling ?? input.parentElement).textContent.includes(name)), plan.model, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
  note.model = plan.model;
  const rows = await page.locator('dialog[open] [data-input]').evaluateAll((elements) => elements.map((element) => ({ name: element.dataset.input, audio: element.textContent.includes('Choose…'), toggle: element.querySelector('input[type=checkbox]') !== null, text: element.querySelector('[contenteditable]')?.textContent?.trim() ?? null })));
  note.set = {};
  for (const { name, toggle, text: shown } of rows) {
    const row = page.locator(`dialog[open] [data-input="${name}"]`);
    const wanted = name === 'Seed' ? plan.seed : plan.values[name]?.draw;
    if (wanted === null || wanted === undefined) continue;
    if (toggle) {
      const box = row.locator('input[type=checkbox]');
      if ((await box.isChecked()) !== (wanted !== 0)) await clickAt(row.locator('label').last());
    } else if (shown !== String(wanted)) await type(page, row, wanted);
    note.set[name] = wanted;
  }
  const audio = rows.filter((row) => row.audio).map(({ name }) => name);
  for (const [at, name] of audio.entries()) {
    const row = page.locator(`dialog[open] [data-input="${name}"]`);
    if (paths[at] === undefined) {
      const clear = row.getByText('Clear', { exact: true });
      if (await clear.isVisible().catch(() => false)) await clickAt(clear);
      continue;
    }
    const chips = plan.bundled?.[at] === null || plan.bundled === undefined ? [] : await row.locator('[data-sounds] > :not(.lead)').all();
    if (chips.length > 0) {
      // one of the site's own sounds, by its place among the row's chips
      const chip = chips[Math.floor(plan.bundled[at] * chips.length)];
      note.bundled = { ...note.bundled, [name]: (await chip.textContent()).trim() };
      await clickAt(chip);
      await page.waitForFunction((input) => !['none', ''].includes(document.querySelector(`dialog[open] [data-input="${input}"] .file`)?.textContent ?? '') || (document.querySelector('dialog[open] .error')?.textContent ?? '') !== '', name, { timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(400);
      if (plan.audition) { await clickAt(row.getByText('Play', { exact: true })).catch(() => {}); await page.waitForTimeout(600); }
      continue;
    }
    state.chooser.push([paths[at]]);
    await clickAt(row.getByText('Choose…'));
    // the dialog reads the file when it is chosen: its name in the row, or a sentence under the rows
    const large = plan.files[at].includes('600s') || plan.files[at] === 'huge.wav';
    await page.waitForFunction(([input, file]) => document.querySelector(`dialog[open] [data-input="${input}"] .file`)?.textContent === file || (document.querySelector('dialog[open] .error')?.textContent ?? '') !== '', [name, plan.files[at]], { timeout: large ? 300000 : 60000 }).catch(() => {});
    await page.waitForTimeout(large ? 3000 : 400);
    note.shown = { ...note.shown, [name]: await row.locator('.file').textContent().catch(() => null) };
  }
  note.audioRows = audio.length;
  await clickAt(page.locator('dialog[open] [data-input="Backend"] label', { hasText: new RegExp(`^${plan.backend}$`) }).first()).catch(() => { note.backendRow = 'not clickable'; });
  note.dialog = await page.locator('dialog[open] [data-input]').evaluateAll((elements) => Object.fromEntries(elements.map((element) => [element.dataset.input, element.querySelector('input[type=checkbox]') ? (element.querySelector('input[type=checkbox]').checked ? 1 : 0) : element.querySelector('[contenteditable]')?.textContent?.trim() ?? [...element.querySelectorAll('input[type=radio]')].findIndex((input) => input.checked)])));
  const early = await page.evaluate(() => document.querySelector('dialog[open] .error')?.textContent ?? '');
  await clickAt(page.locator('dialog[open]').last().getByText('Match', { exact: true }).last());
  return { started: true, early };
};
// Waits for what the match ends in, up to `cap` ms.
const outcome = async (page, before, cap) => {
  const state = watched.get(page);
  const began = Date.now();
  let progress = '', moved = Date.now();
  while (Date.now() - began < cap) {
    if (state.crashed) return { class: 'crash', message: 'the page crashed or closed' };
    const seen = await page.evaluate(([source, earlier]) => {
      const fresh = [...document.body.innerText.matchAll(new RegExp(source, 'g'))].map((found) => found[0]).find((each) => !earlier.includes(each)) ?? null;
      const dialogs = [...document.querySelectorAll('dialog')].filter((dialog) => dialog.open);
      const options = dialogs.find((dialog) => dialog.querySelector('[data-input]') !== null);
      return { fresh, error: options?.querySelector('.error')?.textContent ?? '', options: options !== undefined, progress: dialogs.map((dialog) => dialog.innerText).join(' | ').slice(0, 200), url: location.pathname };
    }, [DialogPattern.source, before.notices]).catch((error) => ({ gone: String(error.message).slice(0, 120) }));
    if (seen.gone !== undefined) { await sleep(500); if (state.crashed) continue; return { class: 'crash', message: `the page stopped answering: ${seen.gone}` }; }
    if (seen.fresh !== null) return { said: seen.fresh };
    if (seen.options && seen.error !== '') return { said: seen.error, inDialog: true };
    if (seen.progress !== progress) { progress = seen.progress; moved = Date.now(); }
    await sleep(300);
  }
  return { class: Date.now() - moved > 30000 ? 'hang' : 'slow', message: `no outcome after ${Math.round(cap / 1000)} s; the page showed: ${progress.replace(/\s+/g, ' ').slice(0, 160)}`, stoodStill: Math.round((Date.now() - moved) / 1000) };
};
const classify = async (page, result, before) => {
  if (result.class !== undefined) return result;
  const record = await page.evaluate((count) => {
    if (window.__records.length <= count) return null;
    const { audio, backend, events } = window.__records.at(-1);
    let peak = 0;
    for (const channel of audio) for (const sample of channel) { const size = Math.abs(sample); if (size > peak || Number.isNaN(size)) peak = size; }
    const on = events.notes.find(({ type }) => type === 0), off = events.notes.find(({ type }) => type === 1);
    return { peak, backend, key: on?.key, onFrame: on?.time, offFrame: off?.time };
  }, before.records).catch(() => null);
  const said = result.said;
  if (/^Created /.test(said)) return { class: record !== null && !(record.peak >= SilentPeak) ? 'silent-unwarned' : 'audible', message: said, record };
  if (/^(Silent match|Match without a held note)/.test(said)) return { class: 'silent-warned', message: said, record };
  return { class: Unhelpful.test(said.replace(/^Sound Match failed: /, '')) ? 'unhelpful' : 'refused', message: said, inDialog: result.inDialog === true, record };
};
const snapshot = async (page) => ({ notices: await notices(page), records: await page.evaluate(() => window.__records.length), errors: watched.get(page).errors.length, console: watched.get(page).console.length });
const capOf = (plan, stored) => {
  const steps = Number(plan.values?.steps?.draw);
  const run = (Number.isFinite(steps) ? Math.min(steps, 20000) : 200) * (plan.backend === 'WASM' ? 1500 : 500);
  const large = plan.files.some((name) => name.includes('600s') || name === 'huge.wav') ? 300000 : 0;
  return 120000 + run + large + (stored.has(plan.model) ? 0 : 420000);
};
const stored = new Set();
// One match to its end: { class, message, seconds, ... }
const match = async (page, plan, cap = null) => {
  const before = await snapshot(page);
  const note = {};
  const began = Date.now();
  const started = await start(page, plan, note);
  if (!started.started) return { class: 'harness', message: started.skipped, ...note };
  const result = await classify(page, await outcome(page, before, cap ?? capOf(plan, stored)), before);
  if (result.class === 'audible' || result.class.startsWith('silent')) stored.add(note.model);
  if (result.class === 'hang' || result.class === 'slow') {
    const cancel = page.locator('dialog[open]').last().getByText('Cancel', { exact: true });
    result.cancelled = (await cancel.isVisible().catch(() => false)) ? await clickAt(cancel).then(() => page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 20000 })).then(() => true, () => false) : 'no Cancel button';
  }
  return { ...result, seconds: (Date.now() - began) / 1000, ...note };
};
// the model's defaults on a plain sound, whatever the dialog remembers
const plain = (model = registry[0].modelName, steps = 5) => ({ kind: 'match', model, entry: 'options', files: ['sweep-2ch-44100-pcm16-4s.wav'], values: { ...Object.fromEntries(Object.entries(defaults[model]).map(([name, draw]) => [name, { draw }])), steps: { draw: steps } }, backend: 'WebGPU', seed: '17' });
const memory = async (page) => {
  const heap = await page.evaluate(() => { globalThis.gc?.(); return performance.memory?.usedJSHeapSize ?? null; }).catch(() => null);
  // the resident memory of this profile's browser processes, and what nvidia-smi says they hold
  const pids = execFileSync('ps', ['-eo', 'pid=,rss=,args=']).toString().split('\n').filter((line) => line.includes(profile)).map((line) => line.trim().split(/\s+/));
  const gpu = (() => { try { return execFileSync('nvidia-smi', ['--query-compute-apps=pid,used_memory', '--format=csv,noheader,nounits']).toString().split('\n').map((line) => line.split(',').map((part) => part.trim())); } catch { return []; } })();
  const mine = new Set(pids.map(([pid]) => pid));
  return { heapMB: heap === null ? null : Math.round(heap / 1e6), residentMB: Math.round(pids.reduce((sum, [, rss]) => sum + Number(rss), 0) / 1024), gpuMB: gpu.filter(([pid]) => mine.has(pid)).reduce((sum, [, used]) => sum + Number(used), 0) };
};

// ---- misbehaviour around a match ----
const behaviours = {
  // a second match asked for while one runs
  'second-while-running': async (page, { delay }) => {
    const before = await snapshot(page);
    const note = {};
    await start(page, plain(registry[0].modelName, MaxSteps), note);
    await page.getByText(/Running|Loading|Rendering/).first().waitFor({ timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(Math.min(delay, 3000));
    const second = await soundMatchButton(page).first().click({ timeout: 3000 }).then(() => 'the menu button took the click', (error) => (/intercepts pointer events/.test(error.message) ? 'the progress dialog takes the click' : String(error.message).slice(0, 100)));
    if (second.startsWith('the menu')) { await page.keyboard.press('Escape'); }
    const first = await classify(page, await outcome(page, before, 300000), before);
    return { ...first, second };
  },
  // Cancel at a random moment, then a match
  cancel: async (page, { delay, plan }) => {
    const before = await snapshot(page);
    const note = {};
    const began = Date.now();
    const started = await start(page, { ...plan, entry: 'options', files: ['sweep-2ch-44100-pcm16-4s.wav'], values: { ...plan.values, steps: { draw: MaxSteps } } }, note);
    if (!started.started) return { class: 'harness', message: started.skipped };
    await page.waitForTimeout(delay);
    const cancel = page.locator('dialog[open]').last().getByText('Cancel', { exact: true });
    if (!(await cancel.isVisible().catch(() => false))) return { ...(await classify(page, await outcome(page, before, 240000), before)), cancelAt: delay, cancel: 'the match had ended, or was refused, before the click' };
    await clickAt(cancel);
    const closed = await page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 20000 }).then(() => true, () => false);
    await page.waitForTimeout(2000);
    const stray = (await notices(page)).filter((each) => !before.notices.includes(each));
    if (!closed) return { class: 'hang', message: `the dialog did not close within 20 s of Cancel, ${Math.round(delay)} ms into the match`, seconds: (Date.now() - began) / 1000 };
    const next = await match(page, plain(note.model));
    return { ...next, cancelAt: Math.round(delay), afterCancel: stray.length === 0 ? 'no notice' : `a notice after Cancel: ${stray[0].slice(0, 120)}`, ...(stray.length > 0 && next.class === 'audible' ? { class: 'unhelpful', message: `a cancelled match still left a notice: ${stray[0].slice(0, 160)}` } : {}) };
  },
  // undo and redo around a match: the device goes and comes back, and the next match runs
  'undo-redo': async (page, { count }) => {
    const first = await match(page, plain());
    if (first.class !== 'audible') return first;
    const devices = () => page.evaluate(() => (document.body.innerText.match(/Match [^\n]{1,24}\n/g) ?? []).length);
    const made = await devices();
    const steps = 1 + (count % 3);
    await settle(page);
    for (let step = 0; step < steps; step++) { await page.keyboard.press('Control+z'); await page.waitForTimeout(1500); }
    const undone = await devices();
    // a redone device loads its plugin again
    for (let step = 0; step < steps; step++) { await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(3000); }
    const redone = await devices();
    const next = await match(page, plain());
    return { ...next, undo: `${steps} undo: ${made} -> ${undone} device labels, redo: ${redone}`, ...(redone !== made && next.class === 'audible' ? { class: 'unhelpful', message: `redo did not bring the matched device back: ${made} labels, ${redone} after undo and redo` } : {}) };
  },
  // the page reloaded while a match runs, then a match on the reloaded page
  'reload-mid-run': async (page, { delay }) => {
    await start(page, plain(registry[0].modelName, MaxSteps), {});
    await page.waitForTimeout(delay);
    return { reload: true, reloadAt: Math.round(delay) };
  },
  // two tabs of one profile matching at once
  'two-tabs': async (page, { plan }) => {
    const other = await open();
    const both = await Promise.all([match(page, plain(plan.model, 20)), match(other, plain(plan.model, 20))]);
    await other.close();
    const worst = both.find(({ class: kind }) => kind !== 'audible') ?? both[0];
    return { ...worst, tabs: both.map(({ class: kind, seconds, message }) => `${kind} in ${seconds.toFixed(1)} s: ${String(message).slice(0, 80)}`) };
  },
  // a stored model file with other bytes: the next session must notice, fetch it again and match
  'corrupt-stored': async (page, { random }) => {
    const first = await match(page, plain());
    if (first.class !== 'audible') return first;
    const how = random.pick(['flip', 'truncate', 'empty']);
    const touched = await page.evaluate(async (how) => {
      const root = await navigator.storage.getDirectory();
      const folder = await (await root.getDirectoryHandle('sound-match')).getDirectoryHandle('model');
      const files = [];
      for await (const [name, handle] of folder.entries()) files.push({ name, size: (await handle.getFile()).size, handle });
      const { name, size, handle } = files.sort((a, b) => b.size - a.size)[0];
      const writable = await handle.createWritable({ keepExistingData: how !== 'empty' });
      if (how === 'flip') await writable.write({ type: 'write', position: Math.floor(size / 2), data: new Uint8Array(4096).fill(0x5a) });
      if (how === 'truncate') await writable.truncate(Math.floor(size / 3));
      await writable.close();
      return { name: name.slice(0, 12), size, now: (await handle.getFile()).size, files: files.length };
    }, how).catch((error) => ({ failed: String(error.message).slice(0, 160) }));
    if (touched.failed !== undefined) return { class: 'harness', message: `could not reach the stored file: ${touched.failed}` };
    return { reload: true, corrupted: `${how} ${touched.name} (${touched.size} bytes before, ${touched.now} after, ${touched.files} files stored)`, then: 'notices' };
  },
  // the options dialog opened and closed many times, then a match
  'dialog-open-close': async (page, { count, random }) => {
    for (let round = 0; round < count; round++) {
      await menu(page, 'Match with options');
      await page.locator('dialog[open] [data-input]').first().waitFor({ timeout: 30000 });
      const escape = random.chance(0.5);
      if (escape) await page.keyboard.press('Escape'); else await clickAt(page.locator('dialog[open]').last().getByText('Cancel', { exact: true }));
      const closed = await page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 10000 }).then(() => true, () => false);
      if (!closed) return { class: 'unhelpful', message: `round ${round + 1}: the options dialog stayed open 10 s after ${escape ? 'Escape' : 'a click on Cancel'}`, rounds: round + 1 };
    }
    return { ...(await match(page, plain())), rounds: count };
  },
  // the chooser opened and dismissed many times, then a match
  'chooser-dismissed': async (page, { count }) => {
    const state = watched.get(page);
    const opened = state.choosers;
    for (let round = 0; round < count; round++) { await menu(page, 'Match an audio file'); await page.waitForTimeout(700); }
    const came = state.choosers - opened;
    const stray = await openDialogs(page);
    const next = await match(page, plain());
    return { ...next, rounds: count, choosers: came, ...(came !== count && next.class === 'audible' ? { class: 'unhelpful', message: `the chooser came up ${came} times for ${count} clicks; the page showed: ${stray.join(' | ').slice(0, 120)}` } : {}) };
  },
  // many matches on one page: time per match and memory
  'many-matches': async (page) => {
    const rounds = [];
    for (let round = 0; round < 20; round++) {
      const result = await match(page, plain(registry[0].modelName, 20));
      await settle(page);
      rounds.push({ class: result.class, seconds: Number(result.seconds.toFixed(1)), ...(await memory(page)) });
      if (result.class !== 'audible') return { ...result, rounds };
    }
    const [first, last] = [rounds[1], rounds.at(-1)];
    return { class: 'audible', message: `20 matches; seconds ${first.seconds} -> ${last.seconds}; heap ${first.heapMB} -> ${last.heapMB} MB; resident ${first.residentMB} -> ${last.residentMB} MB; GPU ${first.gpuMB} -> ${last.gpuMB} MB`, rounds };
  },
};
// The three that need a profile without the model: a new profile each, with the download in the way.
const downloads = async (behaviour, { delay, random }) => {
  const directory = mkdtempSync(join(tmpdir(), 'sound-match-fuzz-cold-'));
  const cold = await launchContext(directory);
  const model = behaviour === 'switch-model-mid-download' ? registry[1 % registry.length] : registry[0];
  try {
    const page = await open(cold);
    const note = {};
    const before = await snapshot(page);
    if (behaviour === 'network-drop') {
      // the model's files stop answering part of the way through, for a while
      let dropped = 0;
      const until = { at: 0 };
      await page.route(/\/sound-match\/models?\/.*\.(onnx|bin|part\d*)|\/sound-match\/models?\/[^?]*$/, async (route) => {
        if (/manifest\.json/.test(route.request().url())) return route.continue();
        if (until.at === 0) until.at = Date.now() + delay + 2000;
        if (Date.now() > until.at && dropped < 2) { dropped += 1; return route.abort('connectionreset'); }
        return route.continue();
      });
      await start(page, plain(model.modelName), note);
      const first = await classify(page, await outcome(page, before, 600000), before);
      await settle(page);
      await page.unroute(/\/sound-match\/models?\/.*\.(onnx|bin|part\d*)|\/sound-match\/models?\/[^?]*$/);
      const second = await match(page, plain(model.modelName), 900000);
      return { ...second, first: `${first.class}: ${String(first.message).slice(0, 200)}`, dropped, ...(first.class === 'unhelpful' ? { class: 'unhelpful', message: first.message } : {}) };
    }
    await start(page, plain(registry[0].modelName), note);
    await page.waitForTimeout(3000 + delay);
    if (behaviour === 'reload-mid-download') {
      const shown = (await openDialogs(page)).join(' | ').replace(/\s+/g, ' ').slice(0, 120);
      await page.reload({ waitUntil: 'load' });
      await page.waitForURL('**/create', { timeout: 120000 }).catch(() => {});
      await soundMatchButton(page).first().waitFor({ timeout: 300000 });
      await page.waitForTimeout(3000);
      await settle(page);
      return { ...(await match(page, plain(), 900000)), reloadedWhile: shown };
    }
    // switch-model-mid-download: the dialog is in the way of the menu; what the visitor can do is cancel and choose
    const blocked = await soundMatchButton(page).first().click({ timeout: 3000 }).then(() => false, () => true);
    if (!blocked) await page.keyboard.press('Escape');
    const cancel = page.locator('dialog[open]').last().getByText('Cancel', { exact: true });
    if (await cancel.isVisible().catch(() => false)) await clickAt(cancel);
    await page.waitForTimeout(1500);
    await settle(page);
    const other = await match(page, plain(model.modelName), 900000);
    const back = other.class === 'audible' ? await match(page, plain(registry[0].modelName), 900000) : null;
    return { ...(back ?? other), switched: `menu ${blocked ? 'blocked by the progress dialog' : 'reachable'}; ${model.modelName}: ${other.class}; back to ${registry[0].modelName}: ${back?.class ?? 'not tried'}` };
  } finally {
    await cold.close().catch(() => {});
    rmSync(directory, { recursive: true, force: true });
  }
};

// ---- the run ----
// the commit the site says it was built from, asked before every case: a site can be redeployed under a run
const siteCommit = () => fetch(`${origin}/version.json`).then((response) => response.json()).then(({ commit }) => String(commit).slice(0, 9), () => null);
const report = (line) => {
  appendFileSync(logPath, `${JSON.stringify(line)}\n`);
  console.log(`seed=${line.seed} ${line.class.padEnd(15)} ${String(line.seconds?.toFixed?.(1) ?? '').padStart(6)} s  ${line.what}  ::  ${String(line.message ?? '').replace(/\s+/g, ' ').slice(0, 200)}`);
};
const describe = (plan) => (plan.kind === 'behaviour' ? `behaviour ${plan.behaviour}` : `${plan.entry} ${plan.model} ${plan.backend} files=${plan.files.join('+')} ${Object.entries(plan.values).filter(([, { draw }]) => draw !== null).map(([name, { draw }]) => `${name}=${JSON.stringify(draw)}`).join(' ')}${plan.seed === null ? '' : ` Seed=${plan.seed}`}`);
const totals = {};
const ends = Minutes > 0 ? Date.now() + Minutes * 60000 : Infinity;
let page = null;
console.log(`fuzz: seed ${Seed}, cases ${From}..${From + Cases - 1}, ${origin}, profile ${profile}, log ${logPath}`);
for (let number = From; number < From + Cases && Date.now() < ends; number++) {
  const plan = drawCase(number);
  const site = await siteCommit();
  if (plan.late !== undefined) { Object.assign(plan, Bundled ? plan.late() : {}); delete plan.late; }
  if (plan.plan?.late !== undefined) delete plan.plan.late;
  if (plan.kind === 'match') {
    if (Forced[0] !== null) plan.files[0] = Forced[0];
    if (Forced[1] !== null) { plan.files[1] = Forced[1]; if (plan.entry === 'one-file') plan.entry = 'options'; }
  }
  const began = Date.now();
  let result;
  try {
    if (plan.kind === 'behaviour' && Behaviours.indexOf(plan.behaviour) >= 9) result = await downloads(plan.behaviour, plan);
    else {
      if (!alive.context) {
        context = await launchContext(profile);
        alive.context = true;
        context.on('close', () => { alive.context = false; });
        page = null;
      }
      if (page === null || Fresh || watched.get(page).crashed || watched.get(page).cases >= 12) { if (page !== null) await page.close().catch(() => {}); page = await open(); }
      const state = watched.get(page);
      state.cases += 1;
      const mark = { errors: state.errors.length, console: state.console.length };
      result = plan.kind === 'behaviour' ? await behaviours[plan.behaviour](page, plan) : await match(page, plan);
      if (result.reload) {
        await page.reload({ waitUntil: 'load' });
        await page.waitForURL('**/create', { timeout: 120000 }).catch(() => {});
        await soundMatchButton(page).first().waitFor({ timeout: 300000 });
        await page.waitForTimeout(3000);
        await settle(page);
        const after = await match(page, plain(), 600000);
        const told = await page.evaluate(() => window.__smWorkers.flatMap(({ replies }) => replies).filter(({ type }) => type === 'ready').map(({ notices, files }) => `notices ${JSON.stringify(notices ?? [])}, files ${JSON.stringify(files ?? [])}`).join('; ').slice(0, 600)).catch(() => '');
        result = { ...after, ...result, afterReload: told };
      }
      result.exceptions = state.errors.slice(mark.errors, mark.errors + 3);
      result.consoleErrors = state.console.slice(mark.console, mark.console + 3);
      if (result.exceptions.length > 0 && !['crash', 'hang'].includes(result.class)) { result.under = result.class; result.class = 'exception'; result.message = `${result.exceptions[0]} (the case otherwise ended: ${result.under}: ${String(result.message).slice(0, 120)})`; }
      result.pageCase = state.cases;
      const clean = !state.crashed && await settle(page).catch(() => false);
      if (!clean || ['crash', 'hang', 'harness'].includes(result.class)) { await page.close().catch(() => {}); page = null; }
    }
  } catch (error) {
    result = { class: 'harness', message: String(error?.stack ?? error).slice(0, 400), shown: page === null ? [] : await openDialogs(page).catch(() => []) };
    if (page !== null) { await page.close().catch(() => {}); page = null; }
  }
  const { random, values, ...kept } = plan;
  result.seconds ??= (Date.now() - began) / 1000;
  totals[result.class] = (totals[result.class] ?? 0) + 1;
  report({ seed: `${Seed}/${number}`, draws: Draws, site, what: describe(plan), ...result, plan: { ...kept, values: Object.fromEntries(Object.entries(values ?? {}).map(([name, { draw }]) => [name, draw])) }, origin, at: new Date().toISOString(), replay: `node e2e/opendaw/fuzz.mjs --seed ${Seed} --from ${number} --cases 1 --fresh${Only ? ` --only ${Only}` : ''} --kinds ${Kinds.join(',')} --max-steps ${MaxSteps}${Bundled ? ' --bundled' : ''}${Forced[0] ? ` --file ${Forced[0]}` : ''}${Forced[1] ? ` --second ${Forced[1]}` : ''}` });
}
console.log(`\nfuzz totals, seed ${Seed}: ${Object.entries(totals).map(([kind, count]) => `${kind} ${count}`).join(', ')}`);
await context.close().catch(() => {});
if (option('--profile') === null) rmSync(profile, { recursive: true, force: true });
process.exit(0);
