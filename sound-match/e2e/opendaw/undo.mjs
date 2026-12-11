// One undo step: a match adds a device on a new track with its note region; one Ctrl+Z removes them, one redo
// brings them back, and the source device is untouched throughout. Asserted through the UI, on the built studio.
// usage: [STUDIO_URL=http://localhost:8080] node e2e/opendaw/undo.mjs      (the built studio, served)
import { launch, openStart, loadSurgeUi, startOptionsMatch, matchResult, check, finish, guard, shot, PluginName, Steps } from './lib.mjs';
const title = 'undo';
const { browser, page } = await launch();
const text = () => page.evaluate(() => document.body.innerText);
const count = (haystack, needle) => haystack.split(needle).length - 1;
const run = async () => {
  await openStart(page);
  await loadSurgeUi(page);
  const before = await text();
  await startOptionsMatch(page, { steps: Steps });
  const result = await matchResult(page);
  check('the match created its device', /^Created .* on a new track/.test(result), result.slice(0, 160));
  const label = result.match(/^Created the preset (.*?) on a new track/)?.[1] ?? '';
  await page.waitForFunction(() => !/Created .* on a new track/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {});
  const matched = await text();
  check('the new track and its device are shown by their label', label.length > 0 && count(matched, label) > count(before, label), `"${label}" ${count(matched, label)} times`);
  await shot(page, 'undo-1-matched');
  await page.keyboard.press('Control+z'); await page.waitForTimeout(1500);
  const undone = await text();
  check('one undo removes the matched track and device', count(undone, label) === count(before, label), `"${label}" ${count(undone, label)} times`);
  check('and leaves the source device with its plugin', undone.includes(PluginName) && undone.includes('Surge Synth Team'));
  await shot(page, 'undo-2-undone');
  await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(3000);
  const redone = await text();
  check('one redo brings them back', count(redone, label) === count(matched, label), `"${label}" ${count(redone, label)} times`);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(1500);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(1000);
  check('a further undo does not remove the start device', await page.getByText('Load Plugin').first().isVisible());
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
};
await run().catch(guard(browser, title));
await finish(browser, title);
