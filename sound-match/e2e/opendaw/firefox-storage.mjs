// Firefox, when it will not keep the site's storage: the studio asks for it in a dialog that tells the visitor which
// site to add to Firefox's exceptions. It must name the site being visited, not another one.
// usage: STUDIO_URL=http://127.0.0.1:<port> node e2e/opendaw/firefox-storage.mjs      (needs Playwright's Firefox)
import { firefox } from 'playwright';
import { check, finish, guard, origin } from './lib.mjs';
const title = 'Firefox storage prompt';
// Firefox's own switches for its permission prompt in a test: asked, and answered no
const browser = await firefox.launch({ headless: true, firefoxUserPrefs: { 'dom.storageManager.prompt.testing': true, 'dom.storageManager.prompt.testing.allow': false } });
const run = async () => {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(`${origin}/`, { waitUntil: 'load' });
  const dialog = page.locator('dialog[open]', { hasText: 'Storage Access' });
  const shown = await dialog.waitFor({ timeout: 60000 }).then(() => true, () => false);
  check('Firefox without storage permission is asked for it', shown);
  if (!shown) return;
  const text = (await dialog.innerText()).replace(/\s+/g, ' ');
  const host = new URL(origin).host;
  check(`the dialog names this site (${host})`, text.includes(`add ${host} to the list`), text.slice(0, 300));
  check('and no other site', host.includes('opendaw.studio') || !text.includes('opendaw.studio'), text.match(/add [^ ]+ to the list/)?.[0] ?? '');
};
await run().catch(guard(browser, title));
await finish(browser, title);
