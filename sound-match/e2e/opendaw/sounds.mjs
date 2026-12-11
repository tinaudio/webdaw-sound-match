// The bundled sounds: a visitor without a file picks a reference and a control sound from the site's own sounds, hears them,
// sets the steering strength and matches. The built studio, WebGPU, the production worker, one page.
//   1 nothing fetched   the registry is read, no sound file is requested before one is chosen
//   2 listen            Sound Match > Listen to a bundled sound plays it: that one file is fetched, the speakers sound
//   3 menu              Sound Match > Match bundled sounds: a reference, then a control sound. No chooser opens, the two files
//                       are fetched, the worker is fed those two sounds, each in its role, and the result names both
//   4 dialog            every audio row offers the sounds, the ones that suit its role first; Play sounds; the steering
//                       row is captioned "Steering strength" with the advised range; a match from two bundled sounds
//                       at the advised top is not silent and differs from the same match at the bundle's default
//   5 upload            Choose… still takes a file of the user's, beside a bundled sound in the other row
// Fixed before any run:
//   - "fed that sound": the first SoundFrames samples of the input's tensor are within FeedBound of the file's own
//     samples (16-bit, so 1/32768 of rounding) and the rest of the clip is zero.
//   - "sounds": the speaker tap's RMS rises above HeardRms within two seconds of the click.
//   - "not silent": the studio's own verdict, a "Created ..." notice and not "Silent match".
//   - two steering strengths on the same sounds and seed must give different events (largest difference > 0).
// usage: STUDIO_URL=http://127.0.0.1:<port> node e2e/opendaw/sounds.mjs [--screenshots]
//   --screenshots: the menu and the dialog are also written to e2e/opendaw/screenshots, which is checked in
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { launch, openStart, loadSurgeUi, soundMatchButton, clickButton, check, finish, guard, shot, here, origin, Steps, Backend } from './lib.mjs';

const FeedBound = 1e-3;
const HeardRms = 1e-3;
const title = `bundled sounds (${Backend}, ${Steps} steps, ${origin})`;
const site = `${here}../../../packages/app/studio/public/sound-match/`;
const registry = JSON.parse(readFileSync(`${site}sounds.json`, 'utf8'));
const served = await (await fetch(`${origin}/sound-match/sounds.json`)).json();
if (JSON.stringify(served) !== JSON.stringify(registry)) throw new Error(`${origin} does not serve this checkout's sounds.json`);
for (const { file, sha256 } of registry) {
  if (createHash('sha256').update(readFileSync(`${site}${file}`)).digest('hex') !== sha256) throw new Error(`${file} is not the file sounds.json names`);
}
const byName = (name) => registry.find((sound) => sound.name === name);
// a sound's own samples: 16-bit mono after a 44-byte header, as make.py writes it
const samplesOf = ({ file }) => { const bytes = readFileSync(`${site}${file}`); return Array.from(new Int16Array(bytes.buffer, bytes.byteOffset + 44, (bytes.length - 44) / 2), (value) => value / 32768); };
const suited = (input) => [...registry.filter(({ suits }) => suits === input), ...registry.filter(({ suits }) => suits !== input)].map(({ name }) => name);

const { browser, context, page } = await launch({ runSteps: Steps });
const requests = [];
context.on('request', (request) => requests.push(new URL(request.url()).pathname));
const soundRequests = () => requests.filter((path) => path.startsWith('/sound-match/sounds/'));
// every result notice the page ever showed, in order
const notices = () => page.evaluate(() => window.__notices);
const watchNotices = () => page.evaluate(() => {
  window.__notices = [];
  setInterval(() => {
    for (const [text] of document.body.innerText.matchAll(/(Created [^\n]* on a new track[^\n]*|Sound Match failed[^\n]*|Silent match:[^\n]*|Match without a held note:[^\n]*)/g)) {
      if (!window.__notices.includes(text)) window.__notices.push(text);
    }
  }, 50);
});
const keep = async (name) => { await shot(page, name); if (process.argv.includes('--screenshots')) await page.screenshot({ path: `${here}screenshots/${name}.png` }); };
const openMenu = async () => { await soundMatchButton(page).last().click(); await page.waitForTimeout(600); };
const hover = async (locator) => { const box = await locator.boundingBox(); await page.mouse.move(box.x + 20, box.y + box.height / 2); await page.waitForTimeout(600); return box; };
const clickAt = async (locator) => { const box = await locator.boundingBox(); await page.mouse.click(box.x + 20, box.y + box.height / 2); };
const item = (text) => page.getByText(text, { exact: true }).last();
const closed = () => page.waitForFunction(() => ![...document.querySelectorAll('dialog')].some((dialog) => dialog.open), null, { timeout: 60000, polling: 100 }).catch(() => {});
// the loudest the speakers get in the two seconds after `start`
const loudestAfter = async (start) => {
  const before = await page.evaluate(() => (window.__tap ? window.__rms() : 0));
  await start();
  let loudest = 0;
  for (let poll = 0; poll < 20; poll++) { await page.waitForTimeout(100); loudest = Math.max(loudest, await page.evaluate(() => (window.__tap ? window.__rms() : 0))); }
  return { before, loudest };
};
// the match that `start` begins: its notice, what the worker was fed and the events it returned
const matchAfter = async (start) => {
  const before = { notices: (await notices()).length, records: await page.evaluate(() => window.__records.length) };
  await start();
  await page.waitForFunction((count) => window.__notices.length > count, before.notices, { timeout: 5 * 60 * 1000, polling: 100 }).catch(() => {});
  const made = await page.evaluate((index) => {
    const run = window.__runs.at(-1);
    const record = window.__records[index];
    const plain = (value) => (Array.isArray(value) && ArrayBuffer.isView(value[0]) ? value.map((channel) => Array.from(channel)) : Array.from(value, Number));
    return { feeds: run ? Object.fromEntries(Object.entries(run.feeds).map(([name, value]) => [name, plain(value)])) : null, outputs: record?.outputs ?? null, backend: record?.backend ?? null };
  }, before.records);
  await closed();
  return { ...made, notice: (await notices())[before.notices] ?? '' };
};
// how far an audio feed is from a bundled sound: over the sound's own length, and the largest sample after it
const fedDistance = (feed, sound) => {
  const own = samplesOf(sound);
  const channel = feed[0];
  return { over: own.reduce((most, value, index) => Math.max(most, Math.abs(value - channel[index])), 0), after: channel.slice(own.length).reduce((most, value) => Math.max(most, Math.abs(value)), 0), frames: own.length };
};
const fed = (label, feed, sound) => {
  const { over, after, frames } = fedDistance(feed, sound);
  check(`${label}: within ${FeedBound} of ${sound.file} over its ${frames} samples, zero after`, over <= FeedBound && after === 0, `largest difference ${over.toExponential(2)}, largest sample after ${after}`);
};
const difference = (a, b) => (a && b ? Object.entries(a).reduce((most, [name, column]) => (column.length !== b[name]?.length ? Infinity : column.reduce((seen, value, index) => Math.max(seen, Math.abs(value - b[name][index])), most)), 0) : NaN);

const run = async () => {
  await openStart(page);
  await watchNotices();
  await loadSurgeUi(page);
  await page.waitForTimeout(1000);

  // 1
  check('1 nothing fetched: the registry was read and no sound file requested', requests.includes('/sound-match/sounds.json') && soundRequests().length === 0, soundRequests().join(' '));
  await openMenu();
  const Entry = 'Match bundled sounds: reference, then control sound';
  check(`1 the menu has "${Entry}" and "Listen to a bundled sound"`, await item(Entry).isVisible().catch(() => false) && await item('Listen to a bundled sound').isVisible().catch(() => false));
  check('1 the upload entries are still there', await page.getByText('Match an audio file...', { exact: true }).isVisible().catch(() => false)
    && await page.getByText('Match a reference and a control sound...', { exact: true }).isVisible().catch(() => false) && await page.getByText('Match with options...', { exact: true }).isVisible().catch(() => false));

  // 2
  await hover(item('Listen to a bundled sound'));
  const listed = await Promise.all(registry.map(({ name }) => item(name).isVisible().catch(() => false)));
  check(`2 listen: the submenu lists the ${registry.length} sounds of the registry`, listed.every(Boolean), registry.filter((_, index) => !listed[index]).map(({ name }) => name).join(' '));
  const bell = await loudestAfter(() => clickAt(item('Bell')));
  check('2 listen: only bell.wav was fetched', JSON.stringify(soundRequests()) === JSON.stringify(['/sound-match/sounds/bell.wav']), soundRequests().join(' '));
  check(`2 listen: the speakers sound (RMS above ${HeardRms})`, bell.loudest > HeardRms && bell.before < bell.loudest / 10, `RMS ${bell.before.toExponential(1)} before, ${bell.loudest.toFixed(4)} loudest`);
  await page.waitForTimeout(3000);

  // 3
  const [reference, control] = [byName('Bright saw'), byName('Rising line')];
  const pickerCalls = await page.evaluate(() => window.__pickerCalls.length);
  const fetchedBefore = soundRequests().length;
  await openMenu();
  await hover(item(Entry));
  const firstLevel = await page.getByText(/^Reference: /).allTextContents();
  check('3 menu: the first level lists every sound as a reference, the ones that suit it first', JSON.stringify(firstLevel) === JSON.stringify(suited('content').map((name) => `Reference: ${name}`)), firstLevel.join(' | '));
  await hover(item(`Reference: ${reference.name}`));
  const secondLevel = await page.getByText(/^Control sound: /).allTextContents();
  check('3 menu: the second level lists every sound as a control sound, the ones that suit it first', JSON.stringify(secondLevel) === JSON.stringify(suited('sketch').map((name) => `Control sound: ${name}`)), secondLevel.join(' | '));
  await keep('sounds-menu');
  const menu = await matchAfter(() => clickAt(item(`Control sound: ${control.name}`)));
  check('3 menu: the match created a device and names both sounds by role', menu.notice.startsWith('Created ') && menu.notice.includes(`with ${reference.name} as reference, ${control.name} as control sound`), menu.notice.slice(0, 220));
  check('3 menu: no chooser opened', (await page.evaluate(() => window.__pickerCalls.length)) === pickerCalls);
  check('3 menu: the two files were fetched, nothing else', JSON.stringify(soundRequests().slice(fetchedBefore).sort()) === JSON.stringify([`/sound-match/${reference.file}`, `/sound-match/${control.file}`].sort()), soundRequests().slice(fetchedBefore).join(' '));
  check(`3 menu: the model ran on ${Backend}`, menu.backend === Backend, String(menu.backend));
  if (menu.feeds) { fed('3 menu: the content input was fed the reference', menu.feeds.content, reference); fed('3 menu: the sketch input was fed the control sound', menu.feeds.sketch, control); }
  await keep('sounds-result');

  // 4
  await openMenu();
  await clickAt(page.getByText('Match with options...', { exact: true }));
  await page.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
  for (const input of ['content', 'sketch']) {
    const offered = await page.locator(`dialog [data-sounds="${input}"] label span`).allTextContents();
    check(`4 dialog: the ${input} row offers every sound, the ones that suit it first`, JSON.stringify(offered) === JSON.stringify(suited(input)), offered.join(' | '));
  }
  const steering = await page.evaluate(() => { const row = document.querySelector('dialog [data-input="sketch_cfg"]'); return { label: row?.querySelector('label')?.textContent, range: row?.querySelector('.range')?.textContent, value: row?.querySelector('[contenteditable]')?.textContent }; });
  const advised = JSON.parse(readFileSync(`${site}synths.json`, 'utf8'))[0].controls.sketch_cfg.advised;
  check('4 dialog: the sketch guidance row reads "Steering strength" with the advised range', steering.label === 'Steering strength' && steering.range === `0 to ${advised}`, JSON.stringify(steering));
  const [pluck, swell] = [byName('Pluck'), byName('Swell')];
  const shown = (input) => page.evaluate((input) => document.querySelector(`dialog [data-input="${input}"] .file`)?.textContent ?? null, input);
  const pick = async (input, sound) => {
    await clickAt(page.locator(`dialog [data-sounds="${input}"]`).getByText(sound.name, { exact: true }));
    await page.waitForFunction(([input, name]) => document.querySelector(`dialog [data-input="${input}"] .file`)?.textContent === name, [input, sound.name], { timeout: 10000 }).catch(() => {});
  };
  await pick('content', pluck);
  await pick('sketch', swell);
  check('4 dialog: a click on a sound puts it in its row', (await shown('content')) === pluck.name && (await shown('sketch')) === swell.name, `${await shown('content')} | ${await shown('sketch')}`);
  await page.waitForTimeout(3000);
  const played = await loudestAfter(() => clickAt(page.locator('dialog [data-input="sketch"] .play')));
  check(`4 dialog: Play in a row sounds (RMS above ${HeardRms})`, played.loudest > HeardRms && played.before < played.loudest / 10, `RMS ${played.before.toExponential(1)} before, ${played.loudest.toFixed(4)} loudest`);
  await page.mouse.move(5, 5); await page.waitForTimeout(800);
  await keep('sounds-dialog');
  const setValue = async (input, value) => { await page.locator(`dialog [data-input="${input}"] [contenteditable]`).click(); await page.keyboard.press('Control+a'); await page.keyboard.type(String(value)); await page.keyboard.press('Tab'); };
  await setValue('steps', Steps);
  const usual = await matchAfter(() => clickButton(page, 'Match'));
  check('4 dialog: two bundled sounds at the bundle\'s default strength: a device, both sounds named', usual.notice.startsWith('Created ') && usual.notice.includes(`with ${pluck.name} as reference, ${swell.name} as control sound`), usual.notice.slice(0, 220));
  if (usual.feeds) { fed('4 dialog: the content input was fed the reference', usual.feeds.content, pluck); fed('4 dialog: the sketch input was fed the control sound', usual.feeds.sketch, swell); }
  await openMenu();
  await clickAt(page.getByText('Match with options...', { exact: true }));
  await page.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
  check('4 dialog: the next dialog still holds the two bundled sounds', (await shown('content')) === pluck.name && (await shown('sketch')) === swell.name, `${await shown('content')} | ${await shown('sketch')}`);
  await setValue('sketch_cfg', advised);
  const strong = await matchAfter(() => clickButton(page, 'Match'));
  check(`4 dialog: at steering strength ${advised} the match is not silent`, strong.notice.startsWith('Created '), strong.notice.slice(0, 220));
  check(`4 dialog: the worker was fed sketch_cfg ${advised} (and ${usual.feeds?.sketch_cfg} before)`, strong.feeds?.sketch_cfg?.[0] === advised, JSON.stringify(strong.feeds?.sketch_cfg));
  check('4 dialog: the two strengths give different events (largest difference over every event column > 0)', difference(usual.outputs, strong.outputs) > 0, String(difference(usual.outputs, strong.outputs)));

  // 5
  await openMenu();
  await clickAt(page.getByText('Match with options...', { exact: true }));
  await page.locator('dialog [data-input]').first().waitFor({ timeout: 30000 });
  await page.evaluate(() => { window.__pickerQueue.push('reference.wav'); });
  await clickAt(page.locator('dialog [data-input="content"]').getByText('Choose…'));
  await page.waitForFunction(() => document.querySelector('dialog [data-input="content"] .file')?.textContent === 'reference.wav', null, { timeout: 10000 }).catch(() => {});
  check('5 upload: Choose… puts the user\'s file in the row, the other row keeps its bundled sound', (await shown('content')) === 'reference.wav' && (await shown('sketch')) === swell.name, `${await shown('content')} | ${await shown('sketch')}`);
  await setValue('sketch_cfg', 2);
  const mixed = await matchAfter(() => clickButton(page, 'Match'));
  check('5 upload: a match of the user\'s file and a bundled sound names both', mixed.notice.startsWith('Created ') && mixed.notice.includes(`with reference.wav as reference, ${swell.name} as control sound`), mixed.notice.slice(0, 220));
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
};
await run().catch(guard(browser, title));
await finish(browser, title);
