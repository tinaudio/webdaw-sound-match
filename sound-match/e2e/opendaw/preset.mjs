// Sound Match > Download preset (.fxp): the device's current plugin state as the file desktop Surge XT opens.
// The built studio, one page, real matches through the UI.
//   1 start device   the entry is there and a click downloads one file named after the device, a valid .fxp
//   2 matched device its file is named after the match and differs from the start device's
//   3 another match  a match of another sound downloads other bytes
// Fixed before any run. "A valid .fxp": the 60-byte header reads CcnK, 0, FPCh, 1, cjs3, 1, 1, the device's name
// (cut to 27 characters, zero-terminated), and the length of what follows; what follows begins with sub3.
// --out <directory> also keeps the matched device's file and what the match predicted (events, the studio's render),
// which preset.py holds to desktop Surge (SurgePy).
// The page has no File System Access API here, so the studio's save falls back to a browser download.
// usage: STUDIO_URL=http://127.0.0.1:<port> node e2e/opendaw/preset.mjs [--out <directory>] [--screenshots]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launch, openStart, loadSurgeUi, soundMatchButton, startOptionsMatch, matchResult, check, finish, guard, shot, here, origin, Steps, Backend, PluginName } from './lib.mjs';

const args = process.argv.slice(2);
const outDirectory = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
const title = `preset download (${Backend}, ${Steps} steps, ${origin})`;
const Entry = 'Download preset (.fxp)';
const { browser, context, page } = await launch();
await context.addInitScript(() => { Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }); });
const safe = (label) => label.normalize('NFKD').replace(/[^A-Za-z0-9._ -]+/g, ' ').replace(/\s+/g, ' ').trim();
const openMenu = async () => { await soundMatchButton(page).last().click(); await page.waitForTimeout(600); };
const closed = () => page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 60000, polling: 100 }).catch(() => {});
// the file one click on the entry downloads, and how many downloads that click started
const download = async () => {
  const started = [];
  const count = (each) => started.push(each);
  page.on('download', count);
  await openMenu();
  const entry = page.getByText(Entry, { exact: true });
  const shown = await entry.isVisible().catch(() => false);
  if (!shown) { page.off('download', count); await page.keyboard.press('Escape'); return { shown, files: 0 }; }
  const box = await entry.boundingBox();
  const waiting = page.waitForEvent('download', { timeout: 20000 }).catch(() => null);
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  const file = await waiting;
  await page.waitForTimeout(1500);
  page.off('download', count);
  if (file === null) return { shown, files: 0 };
  return { shown, files: started.length, name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
};
const header = (bytes) => ({
  magic: bytes.toString('latin1', 0, 4), byteSize: bytes.readInt32BE(4), kind: bytes.toString('latin1', 8, 12), version: bytes.readInt32BE(12),
  fxId: bytes.toString('latin1', 16, 20), fxVersion: bytes.readInt32BE(20), programs: bytes.readInt32BE(24),
  name: bytes.toString('latin1', 28, 56).replace(/\0+$/, ''), nameEnd: bytes[55], chunk: bytes.readInt32BE(56), state: bytes.toString('latin1', 60, 64),
});
const valid = (label, got, device) => {
  check(`${label}: one file, named ${safe(device)}.fxp`, got.files === 1 && got.name === `${safe(device)}.fxp`, `${got.files} files, ${got.name}`);
  if (!got.bytes) return;
  const read = header(got.bytes);
  check(`${label}: a valid .fxp header and a state that begins with sub3`, JSON.stringify(read) === JSON.stringify({ magic: 'CcnK', byteSize: 0, kind: 'FPCh', version: 1, fxId: 'cjs3', fxVersion: 1, programs: 1,
    name: safe(device).slice(0, 27), nameEnd: 0, chunk: got.bytes.length - 60, state: 'sub3' }), JSON.stringify(read));
};
const deviceOf = (notice) => notice.match(/^Created the preset (.*?) on a new track/)?.[1] ?? '';

const run = async () => {
  await openStart(page);
  await loadSurgeUi(page);
  await page.waitForTimeout(1500);

  // 1
  await openMenu();
  check(`1 start device: the Sound Match menu has "${Entry}"`, await page.getByText(Entry, { exact: true }).isVisible().catch(() => false));
  await shot(page, 'preset-menu');
  if (args.includes('--screenshots')) await page.screenshot({ path: `${here}screenshots/preset-menu.png` });
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  const start = await download();
  valid('1 start device', start, PluginName);

  // 2
  await startOptionsMatch(page, { steps: Steps });
  const first = await matchResult(page);
  await closed();
  await page.waitForTimeout(1500);
  check('2 matched device: the match created a device', first.startsWith('Created '), first.slice(0, 160));
  const matched = await download();
  valid('2 matched device', matched, deviceOf(first));
  check('2 matched device: its file is not the start device\'s', Boolean(matched.bytes && start.bytes) && !matched.bytes.equals(start.bytes), `${matched.bytes?.length} and ${start.bytes?.length} bytes`);
  if (outDirectory && matched.bytes) {
    mkdirSync(outDirectory, { recursive: true });
    const record = await page.evaluate(() => { const { events, audio, sampleRate, frames, backend } = window.__records.at(-1); return { events, audio, sampleRate, frames, backend }; });
    writeFileSync(`${outDirectory}/match.fxp`, matched.bytes);
    writeFileSync(`${outDirectory}/match.json`, JSON.stringify({ file: matched.name, steps: Steps, origin, ...record }));
    console.log(`kept: ${outDirectory}/match.fxp (${matched.bytes.length} bytes) and match.json`);
  }

  // 3
  await startOptionsMatch(page, { steps: Steps }, 'second.wav');
  const second = await matchResult(page);
  await closed();
  await page.waitForTimeout(1500);
  check('3 another match: the match of another sound created a device', second.startsWith('Created ') && deviceOf(second) !== deviceOf(first), second.slice(0, 160));
  const other = await download();
  valid('3 another match', other, deviceOf(second));
  check('3 another match: its bytes are not the first match\'s', Boolean(other.bytes && matched.bytes) && !other.bytes.equals(matched.bytes), `${other.bytes?.length} and ${matched.bytes?.length} bytes`);
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
};
await run().catch(guard(browser, title));
await finish(browser, title);
