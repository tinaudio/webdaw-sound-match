// Cancel ends the worker, since a graph run cannot be interrupted: the match leaves no device, no notice and no
// failure, and the next match builds a new worker and runs to its result.
// usage: [STUDIO_URL=http://localhost:8080] node e2e/opendaw/cancel.mjs      (the built studio, served)
import { launch, openStart, loadSurgeUi, startOptionsMatch, matchResult, soundMatchWorker, clickButton, check, finish, guard, shot, Steps, LongSteps } from './lib.mjs';
const title = 'cancel';
const { browser, page } = await launch();
const text = () => page.evaluate(() => document.body.innerText);
const run = async () => {
  await openStart(page);
  await loadSurgeUi(page);
  // enough steps that the run outlasts the click
  await startOptionsMatch(page, { steps: LongSteps });
  await page.waitForFunction(() => window.__runs.length === 1, null, { timeout: 30 * 60 * 1000, polling: 100 });
  const victim = await soundMatchWorker(page);
  check('the match runs in a Sound Match worker', victim !== null);
  await page.waitForTimeout(1000);
  await shot(page, 'cancel-1-running');
  await clickButton(page, 'Cancel');
  const closed = await page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 10000, polling: 50 }).then(() => true, () => false);
  check('the progress dialog closes on Cancel', closed);
  await page.waitForTimeout(3000);
  const after = await text();
  check('the cancelled match leaves no notice, no failure and no device', !/Created .* on a new track|Sound Match failed/.test(after) && !/Match refer/.test(after));
  check('it returned no record', (await page.evaluate(() => window.__records.length)) === 0);
  // asked of the page, which called terminate: a worker inside a graph run can outlive the call for a while
  const ended = await page.evaluate(() => window.__smWorkers.filter(({ posted }) => posted.some(({ type }) => type === 'run')).map(({ terminated }) => terminated !== undefined));
  check('the studio ended the worker that ran it', ended.length === 1 && ended[0] === true, JSON.stringify(ended));
  await page.keyboard.press('Control+z'); await page.waitForTimeout(500);
  check('it left no undo step: undo changes nothing', await page.getByText('Load Plugin').first().isVisible() && (await text()).includes('Surge Synth Team'));
  // the feature is usable: the next match builds a new worker
  await startOptionsMatch(page, { steps: Steps });
  const result = await matchResult(page);
  check('the next match runs to its result', /^Created .* on a new track/.test(result), result.slice(0, 160));
  const workers = await page.evaluate(() => window.__smWorkers.filter(({ posted }) => posted.some(({ type }) => type === 'run')).length);
  check('on a new worker', workers === 2, `${workers} workers were sent a run`);
  check('with one record', (await page.evaluate(() => window.__records.length)) === 1);
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
};
await run().catch(guard(browser, title));
await finish(browser, title);
