// The listening-examples page on a deployed origin, as a visitor gets it: headless Chromium, a fresh profile, nothing
// stubbed.
//   STUDIO_URL=https://<host> node sound-match/deploy/examples.mjs [--out <result.json>]
// Asserts: /examples redirects to /examples/, which is the page and not the studio; the page is cross-origin
// isolated; every player is a sound its manifest names; every image loads; every player gets a duration and
// plays; starting one player stops the one playing;
// no console error, no failed request (a request a player drops itself and asks again is not one), no request to
// another origin. Prints what the page downloads before any
// click and after one play.
// Fixed before any run: "plays" is the player's own clock passing PlayedSeconds within PlayTimeout of play().
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { check as record, origin } from '../e2e/opendaw/lib.mjs';

const PlayedSeconds = 0.2;
const PlayTimeout = 20000;
const args = process.argv.slice(2);
const resultPath = args.includes('--out') ? args[args.indexOf('--out') + 1] : `${new URL('.', import.meta.url).pathname}out/examples.json`;
mkdirSync(dirname(resultPath), { recursive: true });
let failed = false;
const check = (...given) => { const pass = record(...given); if (!pass) failed = true; return pass; };

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
const page = await context.newPage();
const consoleErrors = [];
const failedRequests = [];
const elsewhere = [];
const requests = [];
page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300)); });
page.on('pageerror', (error) => consoleErrors.push(`page error: ${error.message.slice(0, 300)}`));
// a player drops its first request when it goes on by byte range: counted apart, and a failure only if that file
// was never answered
const dropped = [];
const answered = new Set();
page.on('requestfailed', (request) => {
  const text = request.failure()?.errorText ?? '';
  if (text === 'net::ERR_ABORTED' && request.resourceType() === 'media') dropped.push(request.url());
  else failedRequests.push(`${request.url().slice(0, 200)} ${text}`);
});
page.on('response', (response) => { if (response.status() >= 400) failedRequests.push(`${response.url().slice(0, 200)} ${response.status()}`); else answered.add(response.url()); });
page.on('request', (request) => {
  const url = request.url();
  if (url.startsWith('data:')) return;
  if (new URL(url).origin !== new URL(origin).origin) elsewhere.push(url.slice(0, 200));
  requests.push(request);
});
const downloaded = async () => {
  const sizes = await Promise.all(requests.map(async (request) => (await request.sizes().catch(() => null))?.responseBodySize ?? 0));
  return { requests: sizes.length, bytes: sizes.reduce((sum, bytes) => sum + bytes, 0) };
};
const result = { origin };
try {
  const bare = await fetch(`${origin}/examples`, { redirect: 'manual' });
  check('/examples redirects to /examples/', [301, 302, 307, 308].includes(bare.status) && new URL(bare.headers.get('location') ?? '', origin).pathname === '/examples/',
    `${bare.status} ${bare.headers.get('location')}`);
  await page.goto(`${origin}/examples/`, { waitUntil: 'load' });
  const title = await page.title();
  const players = await page.locator('audio').count();
  // the page's title changes with its content; the studio's does not, and the studio has no player
  check('/examples/ is the listening-examples page, not the studio', !/openDAW/i.test(title) && players > 0 && new URL(page.url()).pathname === '/examples/', `"${title}", ${players} players`);
  check('the page is cross-origin isolated', await page.evaluate(() => crossOriginIsolated));
  // the counts are the page's own: its players are sounds its manifest names (a build may show fewer than it holds)
  const named = new Set((await (await fetch(`${origin}/examples/data/manifest.json`)).text()).match(/"[^"]+\.wav"/g) ?? []);
  const sources = await page.evaluate(() => [...document.querySelectorAll('audio')].map((audio) => audio.getAttribute('src') ?? audio.querySelector('source')?.getAttribute('src') ?? ''));
  check('every player is a sound the page\'s manifest names, none twice', sources.length > 0 && new Set(sources).size === sources.length && sources.every((source) => named.has(`"${source}"`)), `${sources.length} players, ${named.size} sounds in the manifest`);
  // images below the fold load as they are scrolled to
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((resolve) => setTimeout(resolve, 60)); } window.scrollTo(0, 0); });
  await page.waitForLoadState('networkidle').catch(() => {});
  const images = await page.evaluate(async () => Promise.all([...document.images].map(async (image) => {
    if (!image.complete) await new Promise((resolve) => { image.onload = resolve; image.onerror = resolve; setTimeout(resolve, 15000); image.loading = 'eager'; });
    return image.naturalWidth > 0;
  })));
  check('every image loads', images.every(Boolean), `${images.filter(Boolean).length} of ${images.length}`);
  result.beforeAnyClick = await downloaded();
  // one play, as a visitor's first click
  const first = await page.evaluate(async ([seconds, timeout]) => {
    const audio = document.querySelector('audio');
    await audio.play();
    const end = Date.now() + timeout;
    while (audio.currentTime < seconds && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50));
    return { time: audio.currentTime, duration: audio.duration, source: audio.currentSrc };
  }, [PlayedSeconds, PlayTimeout]);
  check('the first player plays', first.time >= PlayedSeconds && Number.isFinite(first.duration) && first.duration > 0, `${first.time.toFixed(2)} s of ${first.duration.toFixed(2)} s`);
  await page.waitForTimeout(500);
  result.afterOnePlay = await downloaded();
  const second = await page.evaluate(async ([seconds, timeout]) => {
    const [one, two] = document.querySelectorAll('audio');
    await two.play();
    const end = Date.now() + timeout;
    while (two.currentTime < seconds && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 50));
    return { onePaused: one.paused, oneTime: one.currentTime, twoTime: two.currentTime };
  }, [PlayedSeconds, PlayTimeout]);
  check('starting another player stops the one playing and rewinds it', second.onePaused && second.oneTime === 0 && second.twoTime >= PlayedSeconds, JSON.stringify(second));
  const played = await page.evaluate(async ([seconds, timeout]) => {
    const rows = [];
    for (const audio of document.querySelectorAll('audio')) {
      let error = null;
      await audio.play().catch((reason) => { error = String(reason); });
      const end = Date.now() + timeout;
      while (error === null && audio.currentTime < seconds && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 30));
      rows.push({ source: audio.currentSrc.split('/examples/')[1] ?? audio.currentSrc, duration: audio.duration, time: audio.currentTime, error });
      audio.pause();
    }
    return rows;
  }, [PlayedSeconds, PlayTimeout]);
  const good = played.filter(({ duration, time, error }) => error === null && Number.isFinite(duration) && duration > 0 && time >= PlayedSeconds);
  check('every player gets a duration and plays', good.length === played.length && played.length === players,
    `${good.length} of ${played.length}${good.length === played.length ? '' : `; first that did not: ${JSON.stringify(played.find((row) => !good.includes(row)))}`}`);
  result.players = played.length;
  result.durations = [...new Set(played.map(({ duration }) => Number(duration.toFixed(2))))];
  await page.waitForTimeout(500);
  result.afterEveryPlay = await downloaded();
  const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((anchor) => [anchor.textContent.trim().replace(/\s+/g, ' ').slice(0, 40), anchor.getAttribute('href')]));
  result.links = links;
  check('"Live Demo" leads to the studio at the site root and "Code" to the public repository',
    links.some(([text, href]) => /Live Demo/.test(text) && href === '../') && links.some(([text, href]) => /Code/.test(text) && href === 'https://github.com/tinaudio/steerable-synth-setter'),
    links.filter(([text]) => /Live Demo|Code/.test(text)).map(([text, href]) => `${text}: ${href}`).join(' | '));
  check('no console error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  for (const url of dropped) if (!answered.has(url)) failedRequests.push(`${url.slice(0, 200)} dropped and never answered`);
  check('no failed request', failedRequests.length === 0, failedRequests.length > 0 ? failedRequests.slice(0, 3).join(' | ') : `${dropped.length} requests dropped by a player and answered again`);
  check('no request to another origin', elsewhere.length === 0, elsewhere.slice(0, 3).join(' | '));
} catch (error) {
  check('the check ran to the end', false, String(error?.stack ?? error).slice(0, 600));
}
result.consoleErrors = consoleErrors;
result.failedRequests = failedRequests;
result.otherOrigin = elsewhere;
writeFileSync(resultPath, `${JSON.stringify(result, null, 1)}\n`);
console.log(`before any click: ${result.beforeAnyClick?.requests} requests, ${result.beforeAnyClick?.bytes} bytes; after one play: ${result.afterOnePlay?.requests} requests, ${result.afterOnePlay?.bytes} bytes; `
  + `after every player: ${result.afterEveryPlay?.requests} requests, ${result.afterEveryPlay?.bytes} bytes`);
await browser.close();
process.exit(failed ? 1 : 0);
