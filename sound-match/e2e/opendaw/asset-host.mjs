// The Add Instrument list against a local fake of openDAW's asset host, which answers CORS as assets.opendaw.studio
// does: Access-Control-Allow-Origin is echoed for http://localhost:8080-8089 and https://opendaw.studio only. The built
// studio is served on one port inside the allowlist and one outside it. Chromium is pointed at the fake by host
// mapping, not page.route: a response Playwright fulfils gets CORS headers added, so nothing would be blocked.
// Needs openssl (the fake speaks HTTPS with a certificate made for the run).
//   node e2e/opendaw/asset-host.mjs            needs only the built studio (make studio)
//   STUDIO_DIST=<dir>                          another build to serve
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { check, finish, guard, here, shot } from './lib.mjs';

const dist = resolve(process.env.STUDIO_DIST ?? `${here}../../../packages/app/studio/dist`);
const title = 'asset host';
const AllowedOrigin = /^(http:\/\/localhost:808\d|https:\/\/opendaw\.studio)$/;
const SoundfontName = 'Fake Host Soundfont';
const PresetName = 'Fake Host Preset';
const BuiltIn = 'Vaporisateur';
const uuid = (digit) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;

// what the dialog asks the two openDAW hosts for, keyed by host and path
const Indexes = {
  'assets.opendaw.studio/soundfonts/index.json': { version: 1, folders: [{ name: 'Fake', soundfonts: [
    { uuid: uuid('1'), name: SoundfontName, size: 1024, url: 'fake.sf2', license: 'CC0' }] }] },
  'assets.opendaw.studio/samples/index.json': { version: 1, folders: [] },
  'assets.opendaw.studio/wclaps/index.json': { version: 1, folders: [] },
  'assets.opendaw.studio/community/wclaps/index.json': { version: 1, folders: [] },
  'assets.opendaw.studio/community/scripts/index.json': { version: 1, scripts: [] },
  'assets.opendaw.studio/community/dev/presets/index.json': { version: 1, presets: [] },
  'assets.opendaw.studio/community/presets/index.json': { version: 1, presets: [{
    uuid: uuid('2'), slug: 'fake-host-preset', name: PresetName, description: 'Served by the fake asset host',
    author: { name: 'e2e' }, tags: [], license: 'CC0', credits: '', kind: 'device', device: BuiltIn, folder: '',
    samples: [], soundfonts: [], downloadSize: 0, url: 'fake-host-preset.odp', size: 1, created: 0, modified: 0, source: '' }] },
};

const listen = (server, ports) => new Promise((resolve, reject) => {
  const next = ([port, ...rest]) => {
    if (port === undefined) return reject(new Error(`no free port among ${ports.join(', ')}`));
    server.once('error', (error) => (error.code === 'EADDRINUSE' ? next(rest) : reject(error)));
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  };
  next(ports);
});

// requests[origin][key]: how often each origin asked for each index
const requests = {};
const certificate = () => {
  const dir = mkdtempSync(join(tmpdir(), 'asset-host-'));
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=assets.opendaw.studio',
    '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { encoding: 'utf8' });
  if (made.status !== 0) throw new Error(`openssl could not make a certificate: ${made.error?.message ?? made.stderr}`);
  const pair = { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
  rmSync(dir, { recursive: true });
  return pair;
};
const assetHost = () => createSecureServer(certificate(), (request, response) => {
  const key = `${request.headers.host.replace(/:\d+$/, '')}${request.url.replace(/\?.*$/, '')}`;
  const origin = request.headers.origin ?? '';
  const headers = {
    vary: 'Origin',
    'access-control-allow-methods': 'GET, POST, OPTIONS, PUT, DELETE',
    'access-control-allow-headers': 'Authorization, Content-Type, X-Requested-With',
    'access-control-allow-credentials': 'true',
    ...(AllowedOrigin.test(origin) ? { 'access-control-allow-origin': origin } : {}),
  };
  // a blocked origin's request ends at its preflight, so that is counted too
  ((requests[origin] ??= {})[key] ??= []).push(Date.now());
  if (request.method === 'OPTIONS') return response.writeHead(200, headers).end();
  const body = Indexes[key];
  if (body === undefined) return response.writeHead(404, headers).end();
  response.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(body));
});

const Types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.wav': 'audio/wav' };
// the built studio with the cross-origin isolation headers vite preview sends
const studio = () => createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
  const file = join(dist, path === '/' ? 'index.html' : path);
  if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) return response.writeHead(404).end();
  response.writeHead(200, {
    'content-type': Types[extname(file)] ?? 'application/octet-stream',
    'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp',
    'cross-origin-resource-policy': 'cross-origin',
  }).end(readFileSync(file));
});

const indexRequests = (origin) => Object.values(requests[origin] ?? {}).reduce((sum, times) => sum + times.length, 0);

// the start project -> Add instrument
const openDialog = async (browser, origin) => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  page.corsErrors = 0;
  page.on('console', (message) => { if (/blocked by CORS policy/.test(message.text())) page.corsErrors++; });
  await page.goto(`${origin}/`, { waitUntil: 'load' });
  await page.waitForURL('**/create', { timeout: 120000 });
  // a first project opens upstream's tour prompt, a modal over the studio
  const later = page.getByText('Not now', { exact: true });
  if (await later.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
    const box = await later.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await later.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  }
  const add = await page.getByText('Add instrument', { exact: true }).first().boundingBox();
  const opened = Date.now();
  await page.mouse.click(add.x + add.width / 2, add.y + add.height / 2);
  await page.getByPlaceholder('Search names and tags').waitFor({ timeout: 15000 });
  return { page, opened };
};

const names = (page) => page.locator('dialog .rows .entry .name').allTextContents();
const notice = (page) => page.evaluate(() => {
  const element = document.querySelector('dialog span.notice');
  return { text: element?.textContent ?? '', names: element?.title ?? '', unavailable: element?.classList.contains('unavailable') ?? false };
});
const listed = (page, name, timeout) => page.locator('dialog .rows .entry .name', { hasText: name }).first().waitFor({ timeout }).then(() => true, () => false);

let browser;
try {
  if (!existsSync(join(dist, 'index.html'))) throw new Error(`no built studio in ${dist} (make studio)`);
  const assetPort = await listen(assetHost(), [0]);
  // 8080 is where the UI checks expect a studio, so it is tried last; 8090 is the first port outside the allowlist
  const allowedPort = await listen(studio(), [8089, 8088, 8087, 8086, 8085, 8084, 8083, 8082, 8081, 8080]);
  const blockedPort = await listen(studio(), [8090, 8091, 8092, 8093, 8094]);
  browser = await chromium.launch({ headless: process.env.HEADED !== '1', args: ['--ignore-certificate-errors',
    `--host-resolver-rules=MAP assets.opendaw.studio 127.0.0.1:${assetPort}, MAP api.opendaw.studio 127.0.0.1:${assetPort}`] });

  // (a) a port the asset host answers: the list fills from the host
  {
    const origin = `http://localhost:${allowedPort}`;
    const { page } = await openDialog(browser, origin);
    const filled = await listed(page, SoundfontName, 30000) && await listed(page, PresetName, 30000);
    const rows = await names(page);
    check(`port ${allowedPort} (allowed): the list fills with what the asset host publishes`, filled && rows.includes(BuiltIn),
      `${rows.length} rows, soundfont ${rows.includes(SoundfontName)}, preset ${rows.includes(PresetName)}, built-in ${rows.includes(BuiltIn)}`);
    await page.waitForFunction(() => (document.querySelector('dialog span.notice')?.textContent ?? '') === '', null, { timeout: 30000 }).catch(() => {});
    const state = await notice(page);
    check(`port ${allowedPort} (allowed): no notice once the catalogues are in`, state.text === '' && !state.unavailable && page.corsErrors === 0,
      `notice "${state.text}", ${page.corsErrors} CORS errors`);
    await shot(page, 'asset-host-allowed');
    await page.context().close();
  }

  // (b) a port it does not answer: built-in devices at once, a notice, and the requests stop
  {
    const origin = `http://localhost:${blockedPort}`;
    const { page, opened } = await openDialog(browser, origin);
    const builtIn = await listed(page, BuiltIn, 3000);
    const after = Date.now() - opened;
    const spinner = await page.locator('dialog .rows .loading').count();
    check(`port ${blockedPort} (blocked): the built-in devices are listed without waiting for the asset host`, builtIn && spinner === 0,
      `"${BuiltIn}" ${builtIn ? 'listed' : 'not listed'} ${after} ms after the click, ${spinner} spinner`);
    const settled = await page.waitForFunction(() => {
      const element = document.querySelector('dialog span.notice');
      return element?.classList.contains('unavailable') && /soundfonts/.test(element.title) && /presets/.test(element.title);
    }, null, { timeout: 30000 }).then(() => true, () => false);
    const state = await notice(page);
    const rows = await names(page);
    check(`port ${blockedPort} (blocked): a notice names the catalogues that did not answer, the list stays usable`,
      settled && /built-in devices/.test(state.text) && rows.includes(BuiltIn) && !rows.includes(SoundfontName) && !rows.includes(PresetName) && page.corsErrors > 0,
      `notice "${state.text}" (${state.names}), ${rows.length} rows, ${page.corsErrors} CORS errors in the console`);
    // soundfonts/index.json is also asked for by project loading, which keeps asking with a doubling wait
    const Background = 'assets.opendaw.studio/soundfonts/index.json';
    const count = (key) => requests[origin]?.[key]?.length ?? 0;
    const dialogRequests = () => Object.keys(requests[origin] ?? {}).filter((key) => key !== Background).reduce((sum, key) => sum + count(key), 0);
    await page.waitForTimeout(8000);
    const before = { dialog: dialogRequests(), background: count(Background) };
    await page.waitForTimeout(8000);
    const counts = Object.fromEntries(Object.entries(requests[origin] ?? {}).map(([key, times]) => [key.replace('assets.opendaw.studio/', ''), times.length]));
    check(`port ${blockedPort} (blocked): the list's index requests stop after a few attempts`,
      dialogRequests() === before.dialog && Object.keys(requests[origin]).every((key) => key === Background || count(key) <= 6), JSON.stringify(counts));
    check(`port ${blockedPort} (blocked): project loading's soundfont index is asked ever more rarely, not every second`,
      count(Background) - before.background <= 1, `${count(Background) - before.background} request(s) in 8 s, ${count(Background)} in all`);
    await shot(page, 'asset-host-blocked');
    await page.context().close();
  }
  await finish(browser, title);
} catch (error) {
  await guard(browser, title)(error);
}
