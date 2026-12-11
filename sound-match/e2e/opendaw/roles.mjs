// The quick entry for a bundle that hears more than one sound: Sound Match > Match a reference and a control sound.
// One chooser, one file per audio input, every value at the bundle's default.
//   1. the entry's match equals the options dialog's match of the same two files at the dialog's defaults: every
//      event column, difference 0 (the bound is fixed here, before any run), and the same tensors posted;
//   2. the result names which file played which role; "Match again" swaps the two roles without a chooser;
//   3. one file picked: the second is asked for behind a button; three picked: refused, nothing runs;
//   4. the dialog's Clear puts an audio row back on the first row's file, and the next dialog shows it so;
//   5. a bundle that declares one audio input has no such entry.
// usage: STUDIO_URL=http://127.0.0.1:<port> node e2e/opendaw/roles.mjs [--screenshots]     (the built studio, served; WebGPU)
//   --screenshots: the menu and the result are also written to e2e/opendaw/screenshots, which is checked in
import { launch, newPage, openStart, loadSurgeUi, soundMatchButton, clickButton, check, finish, guard, shot, here, origin, Steps } from './lib.mjs';
const keep = (name) => (process.argv.includes('--screenshots') ? page.screenshot({ path: `${here}screenshots/${name}.png` }) : null);
const title = 'roles';
const EventBound = 0;
const [First, Second] = ['reference.wav', 'second.wav'];
const { browser, context, page } = await launch();
// the model a new device runs: the registry's first row
const [{ model: defaultDirectory }] = await (await fetch(`${origin}/sound-match/synths.json`)).json();
const manifest = await (await fetch(`${origin}/sound-match/${defaultDirectory}manifest.json`)).json();
const audio = manifest.inputs.filter(({ kind }) => kind === 'audio').map(({ name }) => name);
const Entry = 'Match a reference and a control';
const openMenu = async (target = page) => { await soundMatchButton(target).last().click(); await target.waitForTimeout(600); };
const clickItem = async (text) => {
  const box = await page.getByText(text, { exact: false }).first().boundingBox();
  await page.mouse.click(box.x + 20, box.y + 6);
};
const queue = (...entries) => page.evaluate((entries) => { window.__pickerQueue.push(...entries); }, entries);
const records = () => page.evaluate(() => window.__records.length);
// the run that follows `start`: its record's events, a digest of each tensor it was posted, and the notice it ends in
const runAfter = async (start, timeout = 8 * 60 * 1000) => {
  const before = await records();
  // a notice of an earlier match may still be on the page, and below the new one
  const shown = await page.evaluate(() => document.body.innerText.match(/Created [^\n]* on a new track[^\n]*/g) ?? []);
  const began = Date.now();
  await start();
  const done = await page.waitForFunction((before) => window.__records.length > before, before, { timeout, polling: 200 }).then(() => true, () => false);
  if (!done) return null;
  await page.waitForFunction((count) => (document.body.innerText.match(/Created [^\n]* on a new track/g) ?? []).length >= count || true, before + 1, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const run = await page.evaluate(async ([index, shown]) => {
    const hex = async (value) => {
      const parts = (Array.isArray(value) && value.some((each) => ArrayBuffer.isView(each)) ? value : [value]).map((each) => (ArrayBuffer.isView(each) ? each : Float64Array.from(each)));
      const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
      parts.reduce((offset, part) => { bytes.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), offset); return offset + part.byteLength; }, 0);
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
    };
    const { feeds } = window.__runs[index];
    const { events, backend } = window.__records[index];
    const notices = document.body.innerText.match(/Created [^\n]* on a new track[^\n]*/g) ?? [];
    return { events, backend, notice: notices.filter((notice) => !shown.includes(notice)).at(-1) ?? notices.at(-1) ?? '', feeds: Object.fromEntries(await Promise.all(Object.entries(feeds).map(async ([name, value]) => [name, await hex(value)]))) };
  }, [before, shown]);
  return { ...run, seconds: (Date.now() - began) / 1000 };
};
// the largest difference over every column of both event lists; Infinity when the lists differ in length
const eventDistance = (a, b) => {
  let worst = 0;
  for (const list of ['parameters', 'notes']) {
    if (a[list].length !== b[list].length) return Infinity;
    a[list].forEach((event, index) => { for (const [column, value] of Object.entries(event)) worst = Math.max(worst, Math.abs(Number(value) - Number(b[list][index][column]))); });
  }
  return worst;
};
const openDialog = async () => {
  await openMenu();
  await clickItem('Match with options');
  await page.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
};
const fileShown = (name) => page.evaluate((name) => document.querySelector(`dialog [data-input="${name}"] .file`)?.textContent ?? null, name);
const chooseInRow = async (name, file) => {
  await queue(file);
  const choose = await page.locator(`dialog [data-input="${name}"]`).getByText('Choose…').boundingBox();
  await page.mouse.click(choose.x + choose.width / 2, choose.y + choose.height / 2);
  await page.waitForFunction(([name, file]) => document.querySelector(`dialog [data-input="${name}"] .file`)?.textContent === file, [name, file], { timeout: 10000 }).catch(() => {});
};
const closed = () => page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 60000, polling: 100 }).catch(() => {});

const run = async () => {
  check('the bundle under test declares two audio inputs', audio.length === 2, audio.join(' '));
  await openStart(page);
  await loadSurgeUi(page);

  await openMenu();
  const entryShown = await page.getByText(Entry, { exact: false }).first().isVisible().catch(() => false);
  check(`the menu has "${Entry}..."`, entryShown);
  await shot(page, 'roles-1-menu');
  if (!entryShown) return;

  // 1 and 2: the entry, then the dialog with the same two files and nothing else touched
  await queue([First, Second]);
  const quick = await runAfter(() => clickItem(Entry));
  check('the entry runs a match from one chooser that takes several files', quick !== null
    && (await page.evaluate(() => window.__pickerCalls.at(-1)))?.multiple === true, quick === null ? 'no record' : `${quick.backend}, ${quick.seconds.toFixed(1)} s`);
  if (quick === null) return;
  check('the result names which file played which role', quick.notice.includes(`with ${First} as reference, ${Second} as control`), quick.notice.slice(0, 200));
  await shot(page, 'roles-2-result');
  await keep('roles-result');
  await closed();
  await openDialog();
  await chooseInRow(audio[0], First);
  await chooseInRow(audio[1], Second);
  await shot(page, 'roles-3-dialog');
  const dialog = await runAfter(() => clickButton(page, 'Match'));
  check('the options dialog matches the same two files at its defaults', dialog !== null, dialog === null ? 'no record' : `${dialog.backend}, ${dialog.seconds.toFixed(1)} s`);
  if (dialog === null) return;
  check('both ran on WebGPU', quick.backend === 'webgpu' && dialog.backend === 'webgpu', `${quick.backend} ${dialog.backend}`);
  const posted = Object.keys(quick.feeds).filter((name) => quick.feeds[name] !== dialog.feeds[name]);
  check('the entry posts the tensors the dialog posts, input by input', posted.length === 0 && Object.keys(quick.feeds).length === manifest.inputs.length, posted.length === 0 ? `${Object.keys(quick.feeds).length} inputs` : `differ: ${posted.join(' ')}`);
  const distance = eventDistance(quick.events, dialog.events);
  check(`the entry's events equal the dialog's: largest difference over every column <= ${EventBound}`, distance <= EventBound,
    `${distance}; ${quick.events.parameters.length} parameter events, ${quick.events.notes.length} note events`);
  check('the dialog names the roles too', dialog.notice.includes(`with ${First} as reference, ${Second} as control`), dialog.notice.slice(0, 200));
  await closed();

  // the rest is about what is posted, not what the model makes of it: cut to Steps
  await page.evaluate((steps) => { window.__runSteps = steps; }, Steps);
  const Again = `Match again: ${Second} as reference, ${First} as control`;
  await openMenu();
  const againShown = await page.getByText(Again, { exact: false }).first().isVisible().catch(() => false);
  check(`the menu offers "${Again}"`, againShown);
  await shot(page, 'roles-4-again');
  await keep('roles-menu');
  if (againShown) {
    const calls = await page.evaluate(() => window.__pickerCalls.length);
    const swapped = await runAfter(() => clickItem(Again));
    check('it swaps the two files without a chooser', swapped !== null && swapped.feeds[audio[0]] === quick.feeds[audio[1]] && swapped.feeds[audio[1]] === quick.feeds[audio[0]]
      && (await page.evaluate(() => window.__pickerCalls.length)) === calls, swapped === null ? 'no record' : JSON.stringify(swapped.feeds));
    check('and names the swapped roles', swapped?.notice.includes(`with ${Second} as reference, ${First} as control`) === true, swapped?.notice.slice(0, 200));
    await closed();
  } else await page.keyboard.press('Escape');

  // 3: one file picked
  await queue(First, Second);
  await openMenu();
  const asked = await runAfter(async () => {
    await clickItem(Entry);
    const prompt = page.getByText(`${First} as reference. Now choose the file for the control`, { exact: false }).first();
    check('one file picked: the second is asked for, by its role', await prompt.waitFor({ timeout: 10000 }).then(() => true, () => false));
    await shot(page, 'roles-5-second-file');
    await clickButton(page, 'Choose...');
  });
  check('the two choosers give the match of the two files', asked !== null && asked.feeds[audio[0]] === quick.feeds[audio[0]] && asked.feeds[audio[1]] === quick.feeds[audio[1]], asked === null ? 'no record' : asked.notice.slice(0, 160));
  await closed();
  const before = await records();
  await queue([First, Second, First]);
  await openMenu();
  await clickItem(Entry);
  const refused = await page.getByText('Choose 2 files', { exact: false }).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  await page.waitForTimeout(1500);
  check('three files picked: refused with the count, nothing runs', refused && (await records()) === before && (await page.evaluate(() => window.__runs.length)) === before);

  // 4: the dialog kept the second file of the match above; Clear takes it out
  await closed();
  await openDialog();
  check('the next dialog shows the file its second audio row had', (await fileShown(audio[1])) === Second, String(await fileShown(audio[1])));
  const clear = page.locator(`dialog [data-input="${audio[1]}"]`).getByText('Clear', { exact: true });
  check('that row has a Clear button, the first row has none', await clear.isVisible().catch(() => false)
    && !(await page.locator(`dialog [data-input="${audio[0]}"]`).getByText('Clear', { exact: true }).isVisible().catch(() => false)));
  const box = await clear.boundingBox().catch(() => null);
  if (box !== null) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(300);
  check('Clear puts the row back on the first row\'s file', (await fileShown(audio[1])) === 'the reference file', String(await fileShown(audio[1])));
  await shot(page, 'roles-6-cleared');
  const cleared = await runAfter(() => clickButton(page, 'Match'));
  check('the match after Clear feeds the first file to both inputs', cleared !== null && cleared.feeds[audio[1]] === cleared.feeds[audio[0]] && cleared.feeds[audio[0]] === quick.feeds[audio[0]], cleared === null ? 'no record' : JSON.stringify(cleared.feeds));
  check('and names one file', cleared?.notice.includes(`from ${First}:`) === true && !cleared.notice.includes(' as control'), cleared?.notice.slice(0, 160));
  await closed();
  await openDialog();
  check('the dialog after that has no file in the second row', (await fileShown(audio[1])) === 'the reference file', String(await fileShown(audio[1])));
  await clickButton(page, 'Cancel');
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));

  // 5: the same studio with a manifest that declares one audio input (the graphs are not loaded for a menu)
  const single = await newPage(context);
  await single.route(`**/sound-match/${defaultDirectory}manifest.json`, async (route) => {
    const body = await (await route.fetch()).json();
    const first = body.inputs.find(({ kind }) => kind === 'audio');
    await route.fulfill({ json: { ...body, inputs: body.inputs.filter((input) => input.kind !== 'audio' || input === first) } });
  });
  await openStart(single);
  await single.waitForTimeout(1000);
  await soundMatchButton(single).last().waitFor({ timeout: 300000 });
  await single.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 120000 });
  await single.waitForTimeout(1500);
  await openMenu(single);
  const plain = await single.getByText('Match an audio file', { exact: false }).first().isVisible().catch(() => false);
  const twoFiles = await single.getByText('Match a reference and a control', { exact: false }).first().isVisible().catch(() => false);
  check('a bundle that declares one audio input has the plain entry and no two-file entry', plain && !twoFiles, `plain ${plain}, two files ${twoFiles}`);
  await shot(single, 'roles-7-one-input');
};
await run().catch(guard(browser, title));
await finish(browser, title);
