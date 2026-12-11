// The file chooser comes up every time. Sound Match > Match an audio file, over and over on one page, with the
// browser's own chooser (chooser.mjs; the other checks replace it with a stub and cannot see this): a pick, a
// dismissed chooser, a cancelled match, the same file again, an entry clicked while a match runs. After each of them
// the next click must bring the chooser up.
// usage: STUDIO_URL=http://127.0.0.1:<port> e2e/opendaw/picker.sh      (the built studio, served)
import { launch, openStart, loadSurgeUi, soundMatchButton, matchResult, clickButton, check, finish, guard, shot, here, Steps } from './lib.mjs';
import { chooserOpens, chooserShown, choose as pickFile, dismiss } from './chooser.mjs';
const title = 'picker';
const { browser, page } = await launch({ headed: true, realPicker: true, runSteps: Steps });
const calls = () => page.evaluate(() => window.__pickerCalls);
// the newest device's menu: a match adds a device with its own Sound Match button
const clickEntry = async (label = 'Match an audio file') => {
  await soundMatchButton(page).last().click(); await page.waitForTimeout(600);
  const item = await page.getByText(label, { exact: false }).first().boundingBox();
  await page.mouse.click(item.x + 20, item.y + 6);
};
const opens = async (name) => {
  const before = (await calls()).length;
  await clickEntry();
  const shown = await chooserOpens();
  const call = (await calls())[before];
  check(`${name}: the chooser comes up`, shown, call === undefined ? 'the picker was not asked for' : `picker: ${JSON.stringify(call)}`);
  return shown;
};
const created = () => page.evaluate(() => (document.body.innerText.match(/Created [^\n]* on a new track/g) ?? []).length);
const match = async (name, file, timeout = 90 * 1000) => {
  if (!(await opens(name))) return;
  const before = await page.evaluate(() => window.__records.length);
  await pickFile(`${here}${file}`);
  const started = Date.now();
  const done = await page.waitForFunction((before) => window.__records.length > before, before, { timeout, polling: 200 }).then(() => true, () => false);
  const call = (await calls()).at(-1);
  check(`${name}: ${file} is matched`, done, `${((Date.now() - started) / 1000).toFixed(1)} s; picker: ${JSON.stringify(call)}; ${await page.evaluate(() => window.__records.at(-1)?.backend ?? '')}`);
  if (!done) {
    await shot(page, `picker-stuck-${name.replace(/\W+/g, '-')}`);
    console.log('dialogs:', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('dialog')].filter((dialog) => dialog.open).map((dialog) => dialog.innerText.slice(0, 200)))));
    console.log('workers:', JSON.stringify(await page.evaluate(() => window.__smWorkers.map(({ posted, replies, errors, progress, terminated }) => ({ posted: posted.map(({ type }) => type), replies: replies.map(({ type, message }) => `${type}:${message ?? ''}`.slice(0, 80)), errors, progress, terminated })))));
  }
  await page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 60000, polling: 100 }).catch(() => {});
};
const run = async () => {
  await openStart(page);
  await loadSurgeUi(page);
  // A chooser that is still open, as when it sits behind the window: the next click cannot open another, and says so
  if (await opens('a chooser that is left open')) {
    const before = (await calls()).length;
    await clickEntry();
    const said = await page.getByText('A file chooser is already open', { exact: false }).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
    check('a click while a chooser is open says a chooser is open', said, `picker asked again: ${(await calls()).length > before}`);
    await shot(page, 'picker-still-open');
    await dismiss();
    await page.waitForTimeout(500);
  }
  // the options dialog's own Choose…
  await clickEntry('Match with options');
  const choose = await page.locator('dialog [data-input]').getByText('Choose…').first().boundingBox();
  await page.mouse.click(choose.x + choose.width / 2, choose.y + choose.height / 2);
  const inDialog = await chooserOpens();
  check('the options dialog: the chooser comes up', inDialog);
  if (inDialog) {
    await pickFile(`${here}reference.wav`);
    check('and its file is shown in the row', await page.locator('dialog [data-input] .file', { hasText: 'reference.wav' }).first().waitFor({ timeout: 10000 }).then(() => true, () => false));
  }
  await clickButton(page, 'Cancel');
  await page.waitForTimeout(500);
  // the two-file entry with one file picked: the second chooser opens from the prompt's button, a click of its own
  await clickEntry('Match a reference and a control sound');
  if (check('the two-file entry: the chooser comes up', await chooserOpens())) {
    await pickFile(`${here}reference.wav`);
    await page.getByText('Now choose the file for the control sound', { exact: false }).first().waitFor({ timeout: 10000 });
    await clickButton(page, 'Choose...');
    const second = await chooserOpens();
    check('the chooser for the second file comes up', second, `picker: ${JSON.stringify((await calls()).at(-1))}`);
    if (second) {
      const before = await page.evaluate(() => window.__records.length);
      await pickFile(`${here}second.wav`);
      const done = await page.waitForFunction((before) => window.__records.length > before, before, { timeout: 5 * 60 * 1000, polling: 200 }).then(() => true, () => false);
      // the notice follows the record: the device is created in between
      const named = await page.getByText('with reference.wav as reference, second.wav as control sound', { exact: false }).first().waitFor({ timeout: 30000 }).then(() => true, () => false);
      check('the two files are matched, each in its role', done && named, `record ${done}, notice ${named}`);
      await page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 60000, polling: 100 }).catch(() => {});
    }
  }
  await match('first match', 'reference.wav', 5 * 60 * 1000);
  await match('second match, the same file', 'reference.wav');
  if (await opens('a chooser that is dismissed')) await dismiss();
  await page.waitForTimeout(500);
  if (await opens('after a dismissed chooser')) await dismiss();
  await match('third match, another file', 'second.wav');
  // a match cancelled while it runs
  if (await opens('a match that is cancelled')) {
    await pickFile(`${here}reference.wav`);
    await page.getByText('Cancel', { exact: true }).last().waitFor({ timeout: 60000 });
    await page.waitForTimeout(300);
    await clickButton(page, 'Cancel');
    await page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 10000, polling: 50 }).catch(() => {});
  }
  await match('after a cancelled match', 'reference.wav');
  for (let round = 4; round <= 6; round++) await match(`match ${round + 1}`, round % 2 ? 'second.wav' : 'reference.wav');
  await shot(page, 'picker-end');
  check('no chooser is left open', !chooserShown());
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  console.log('picker calls:', JSON.stringify(await calls()));
};
await run().catch(guard(browser, title));
await finish(browser, title);
