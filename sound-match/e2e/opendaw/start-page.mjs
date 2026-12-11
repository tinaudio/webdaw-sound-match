// The start page: a fresh browser lands on /create, in a project that holds one WebCLAP instrument. The plugin is
// not fetched before the first click, which downloads it with progress; a second boot of the profile has it loaded.
// usage: [STUDIO_URL=http://localhost:8080] node e2e/opendaw/start-page.mjs      (the built studio, served)
import { launch, newPage, openStart, loadSurgeUi, soundMatchButton, check, finish, guard, shot, origin, PluginName } from './lib.mjs';
const title = 'start page';
const { browser, context, page } = await launch();
const bundleRequests = (target) => { const seen = []; target.on('request', (request) => { if (request.url().endsWith('.wclap.tgz')) seen.push(request.url()); }); return seen; };
const run = async () => {
  const fetched = bundleRequests(page);
  await openStart(page);
  check('a fresh boot lands on /create', new URL(page.url()).pathname === '/create', page.url());
  const text = () => page.evaluate(() => document.body.innerText);
  check('the project holds one WebCLAP instrument with no plugin loaded', (await text()).includes('No plugin loaded') && (await text()).includes('Load Plugin'));
  check('the device offers the plugin in one click', await page.getByText(`Load ${PluginName}`, { exact: true }).isVisible());
  check('the Sound Match menu is hidden until the plugin is loaded', !(await soundMatchButton(page).isVisible()));
  await page.waitForTimeout(3000);
  check('nothing of the plugin bundle is fetched at boot', fetched.length === 0, fetched.join(' '));
  await shot(page, 'start-page-1-boot');
  // the start state is nothing to undo
  await page.keyboard.press('Control+z'); await page.waitForTimeout(500);
  check('undo does not remove the start device', await page.getByText('Load Plugin').first().isVisible());
  // the click downloads, with megabytes shown on the device while it runs
  const progress = page.waitForFunction(() => /\d+(\.\d+)? (of|\/) \d+(\.\d+)? MB|MB/.test(document.querySelector('.vendor')?.textContent ?? ''), null, { timeout: 60000, polling: 50 }).then(() => true, () => false);
  await loadSurgeUi(page);
  check('the click fetched the bundle once', fetched.length === 1, `${fetched.length} requests`);
  check('the download showed its progress on the device', await progress);
  check('the device shows the plugin, its vendor and the Sound Match menu', (await text()).includes(PluginName) && (await text()).includes('Surge Synth Team')
    && await soundMatchButton(page).isVisible());
  check('the one-click button is gone once a plugin is loaded', !(await page.getByText(`Load ${PluginName}`, { exact: true }).isVisible()));
  await shot(page, 'start-page-2-loaded');
  // the same browser profile again: the stored bundle is selected at boot, with no download and no click
  const again = await newPage(context);
  const refetched = bundleRequests(again);
  await again.goto(`${origin}/`, { waitUntil: 'load' });
  await again.waitForURL('**/create', { timeout: 120000 });
  await again.waitForFunction(() => document.body.innerText.includes('Surge Synth Team'), null, { timeout: 120000 }).catch(() => {});
  const second = await again.evaluate(() => document.body.innerText);
  check('a second boot of the same profile has the plugin loaded at once', second.includes('Surge Synth Team') && second.includes(PluginName));
  check('without fetching the bundle again', refetched.length === 0, `${refetched.length} requests`);
  await shot(again, 'start-page-3-second-boot');
  // a deep link keeps its own page
  const deep = await newPage(context);
  await deep.goto(`${origin}/imprint`, { waitUntil: 'load' });
  await deep.waitForTimeout(4000);
  check('a deep link is not replaced by the start project', new URL(deep.url()).pathname === '/imprint', deep.url());
  check('no page error', [page, again, deep].every((each) => each.errors.length === 0), [page, again, deep].flatMap((each) => each.errors).slice(0, 2).join(' | '));
};
await run().catch(guard(browser, title));
await finish(browser, title);
