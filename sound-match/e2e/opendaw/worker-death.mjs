// A worker that dies: the match ends with a failure notice instead of a dialog that never closes, nothing is
// created, the studio keeps running, and the next match builds a new worker and runs to its result.
// usage: [STUDIO_URL=http://localhost:8080] node e2e/opendaw/worker-death.mjs      (the built studio, served)
import { launch, openStart, loadSurgeUi, startOptionsMatch, matchResult, soundMatchWorker, check, finish, guard, shot, Steps, LongSteps } from './lib.mjs';
const title = 'worker death';
const { browser, page } = await launch();
const text = () => page.evaluate(() => document.body.innerText);
const run = async () => {
  await openStart(page);
  await loadSurgeUi(page);
  await startOptionsMatch(page, { steps: LongSteps });
  await page.waitForFunction(() => window.__runs.length === 1, null, { timeout: 30 * 60 * 1000, polling: 100 });
  const victim = await soundMatchWorker(page);
  check('the match runs in a Sound Match worker', victim !== null);
  await page.waitForTimeout(1000);
  // inside the worker itself: an exception no handler catches
  await victim.evaluate(() => { setTimeout(() => { throw new Error('killed by e2e/opendaw/worker-death.mjs'); }, 0); });
  const failure = await matchResult(page, 120000).catch(() => '');
  await shot(page, 'worker-death-1-failed');
  check('the match ends with a failure notice', /^Sound Match failed/.test(failure), failure.slice(0, 200));
  const after = await text();
  check('nothing was created', !/Created .* on a new track/.test(after) && !/Match refer/.test(after) && (await page.evaluate(() => window.__records.length)) === 0);
  const dialogs = await page.evaluate(() => [...document.querySelectorAll('dialog')].filter((dialog) => dialog.open).map((dialog) => dialog.innerText.slice(0, 80)));
  check('no dialog is left open and the studio keeps running', dialogs.length === 0 && await page.getByText('Load Plugin').first().isVisible(), JSON.stringify(dialogs));
  await page.waitForFunction(() => !/Sound Match failed/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {});
  await startOptionsMatch(page, { steps: Steps });
  const result = await matchResult(page);
  check('the next match builds a new worker and runs to its result', /^Created .* on a new track/.test(result), result.slice(0, 160));
  check('with one record', (await page.evaluate(() => window.__records.length)) === 1);
  check('no page error: the worker\'s error was handled', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
};
await run().catch(guard(browser, title));
await finish(browser, title);
