// The browser's own file chooser, driven as a user drives it: it is a window of the X display the headed browser
// runs on, found by its title and sent keys through XTest (xkeys.py). Needs a window manager on that display, which
// gives the chooser the keyboard: picker.sh starts both.
import { execFileSync } from 'node:child_process';

const here = new URL('.', import.meta.url).pathname;
const keys = (...args) => execFileSync('python3', [`${here}xkeys.py`, ...args]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Chromium's chooser on GTK: "Select a file this site can read" for the File System Access API, "Open File" for an input
const Title = /^\s*0x[0-9a-f]+ "(Select [^"]*this site can read|Open Files?)": \("/m;
// xwininfo fails when a window closes while it lists the tree: asked again
const windows = () => {
  for (let attempt = 0; ; attempt++) {
    try { return execFileSync('xwininfo', ['-root', '-tree'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (error) { if (attempt === 20) throw error; }
  }
};
export const chooserShown = () => Title.test(windows());
const until = async (want, timeout) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (chooserShown() === want) return true;
  return chooserShown() === want;
};
// whether a chooser came up within the timeout
export const chooserOpens = (timeout = 5000) => until(true, timeout);
// type the path into the chooser and press Open
export const choose = async (path) => {
  await sleep(500);
  keys('type', path);
  await sleep(700);
  keys('key', 'Alt+o');
  if (!(await until(false, 5000))) throw new Error(`the chooser did not close on ${path}`);
};
export const dismiss = async () => {
  await sleep(500);
  keys('key', 'Escape');
  if (!(await until(false, 5000))) throw new Error('the chooser did not close on Escape');
};
