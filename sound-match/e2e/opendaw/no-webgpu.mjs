// A browser without WebGPU runs the model on the CPU, where the one-click entry's step count takes minutes: the
// progress dialog must say so while the model runs, and a browser that has WebGPU must not be told it.
// usage: STUDIO_URL=http://127.0.0.1:<port> node e2e/opendaw/no-webgpu.mjs      (the built studio, served)
// The runs are cut to CiSteps: the check is about the text, not the minutes.
import { launch, openStart, loadSurgeUi, soundMatchButton, matchResult, check, finish, guard, shot, CiSteps, Backend } from './lib.mjs';
const title = 'no WebGPU';
const Hint = 'No WebGPU in this browser';
const { browser, page } = await launch({ gpu: false, runSteps: CiSteps });
// the one-click entry, and every text the progress dialog shows until the match ends
const quick = async (target) => {
  await soundMatchButton(target).first().click(); await target.waitForTimeout(600);
  const item = await target.getByText('Match an audio file', { exact: false }).first().boundingBox();
  await target.mouse.click(item.x + 20, item.y + 6);
  const seen = new Set();
  const watching = { on: true };
  const watcher = (async () => {
    while (watching.on) {
      for (const text of await target.evaluate(() => [...document.querySelectorAll('dialog')].filter((dialog) => dialog.open).map((dialog) => dialog.innerText)).catch(() => [])) seen.add(text.replace(/\d+\.\d s/g, 'N s').replace(/\s+/g, ' '));
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  })();
  const notice = await matchResult(target, 20 * 60 * 1000);
  watching.on = false;
  await watcher;
  return { notice, seen: [...seen] };
};
const run = async () => {
  await openStart(page);
  await loadSurgeUi(page);
  const cpu = await quick(page);
  await shot(page, 'no-webgpu-result');
  check('without WebGPU the match runs on WASM', /\(wasm, /.test(cpu.notice), cpu.notice.slice(0, 160));
  const running = cpu.seen.filter((text) => text.includes('Running the model'));
  check('while the model runs the dialog says this browser has no WebGPU and that it can take minutes', running.length > 0 && running.every((text) => text.includes(Hint) && text.includes('minutes')), running[0] ?? cpu.seen.join(' | ').slice(0, 300));
  check('no page error', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));
  if (Backend !== 'webgpu') return;
  // a second browser, launched with the GPU
  const with_ = await launch({ gpu: true, runSteps: CiSteps });
  await openStart(with_.page);
  await loadSurgeUi(with_.page);
  const gpu = await quick(with_.page);
  await with_.browser.close();
  check('with WebGPU the match runs on it', /\(webgpu, /.test(gpu.notice), gpu.notice.slice(0, 160));
  check('and nothing is said about a missing WebGPU', !gpu.seen.some((text) => text.includes(Hint)), gpu.seen.find((text) => text.includes(Hint)) ?? '');
};
await run().catch(guard(browser, title));
await finish(browser, title);
