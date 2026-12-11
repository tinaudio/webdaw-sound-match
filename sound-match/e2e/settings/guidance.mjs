// The table of the guidance sweep, from the rows dialog.mjs --guidance wrote: per sound and guidance input, the
// note's times, the clip's level and what the studio told the user at each value. Exit 1 if a row did not complete.
// usage: node guidance.mjs --out <dir> --table <file.md>
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { declaration, guidanceRows } from './matrix.mjs';

const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const out = `${option('--out')}/`;
const root = new URL('../../../', import.meta.url).pathname;
const publicDir = `${root}packages/app/studio/public/sound-match/`;
const synth = JSON.parse(readFileSync(`${publicDir}synths.json`, 'utf8')).find(({ clapId }) => clapId === declaration.synth);
const manifest = JSON.parse(readFileSync(`${publicDir}${synth.model}manifest.json`, 'utf8'));
// one run per step count, as guidance.sh left them: the default first, then by count
const runs = readdirSync(out).filter((name) => name.startsWith('steps-')).sort((a, b) => (a === 'steps-default' ? -1 : b === 'steps-default' ? 1 : Number(b.slice(6)) - Number(a.slice(6))));
const read = (run, { name }) => (existsSync(`${out}${run}/rows/${name}/metrics.json`) ? JSON.parse(readFileSync(`${out}${run}/rows/${name}/metrics.json`, 'utf8')) : { completed: false });
const rows = runs.flatMap((run) => guidanceRows(manifest).map((row) => ({ ...row, run, ...read(run, row) })));
// a sound that no run of a step count took is not in that count's part
const ran = ({ run, sweep }) => rows.some((row) => row.run === run && row.sweep.sound === sweep.sound && row.completed);
const missing = rows.filter((row) => !row.completed && ran(row));
const first = rows.find(({ completed }) => completed) ?? {};
const fixed = (value, digits) => (value === undefined ? '' : Number(value).toFixed(digits));
const said = (notice = '') => notice.split(/[ :]/).slice(0, notice.startsWith('Created') ? 1 : 2).join(' ');
const lines = [
  '# Guidance range: where the match collapses',
  '',
  `Written by \`sound-match/e2e/settings/guidance.sh\` at ${execFileSync('git', ['-C', root, 'rev-parse', 'HEAD']).toString().trim()}${execFileSync('git', ['-C', root, 'status', '--porcelain', '--untracked-files=no']).toString().trim() === '' ? '' : ' (with uncommitted changes)'}.`,
  `The dialog of the built studio, headless Chromium ${first.chromium ?? ''}, backend ${first.backend ?? ''}, bundle ${first.source ?? ''}, plugin ${String(first.pluginSha256 ?? '').slice(0, 8)}, seed 17 (the dialog's default), render clock pinned at seed 0. Steps: the dialog's default first, then the other counts that were run.`,
  'One guidance value is raised; every other row of the dialog is at its default; the sound is the only file chosen, so it is both the content and the sketch.',
  `Length is note off minus note on. Silent is a clip peak under ${declaration.bounds.silentPeak}. "Largest" is the largest absolute value of the 92 numbers the model returned; the note's times are two of them, clipped to the clip when decoded.`,
  'One run per row: the prediction is fixed by the seed, and no spread over seeds or sounds beyond these two was measured.',
  '',
];
const summary = ['| Steps | Sound | Input | Last value that is not silent before the first silent one | First silent value | Silent values | First value with under half the length at the lowest value |', '| --- | --- | --- | --- | --- | --- | --- |'];
const parts = [];
for (const run of runs) for (const sound of declaration.guidance.sounds) for (const input of Object.keys(declaration.guidance.values)) {
  const mine = rows.filter((row) => row.run === run && row.sweep.sound === sound && row.sweep.input === input);
  if (!mine.some(({ completed }) => completed)) continue;
  const reference = mine.find(({ completed }) => completed);
  parts.push(`## ${reference.steps} steps, ${input}, ${declaration.sounds[sound]}`, '', `| ${input} | Note on, s | Note off, s | Length, s | Key | Peak | RMS | Largest | Silent | The studio says |`, '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const { sweep, completed, note, peak, rms, silent, stateLargest, notice } of mine) {
    parts.push(completed
      ? `| ${sweep.value} | ${fixed(note.onSeconds[0], 3)} | ${fixed(note.offSeconds[0], 3)} | ${fixed(note.offSeconds[0] - note.onSeconds[0], 3)} | ${note.key[0]} | ${peak.toExponential(2)} | ${rms.toExponential(2)} | ${fixed(stateLargest, 2)} | ${silent ? '**silent**' : ''} | ${said(notice)} |`
      : `| ${sweep.value} | did not complete | | | | | | | | |`);
  }
  const done = mine.filter(({ completed }) => completed);
  const length = ({ note }) => note.offSeconds[0] - note.onSeconds[0];
  const halved = done.find((row) => length(row) < length(reference) / 2);
  const quiet = done.find(({ silent }) => silent);
  parts.push('');
  summary.push(`| ${reference.steps} | ${declaration.sounds[sound].split('/').at(-1)} | ${input} | ${quiet === undefined ? 'none is silent' : done[done.indexOf(quiet) - 1]?.sweep.value ?? 'none'} | ${quiet?.sweep.value ?? 'none'} | ${done.filter(({ silent }) => silent).map(({ sweep }) => sweep.value).join(', ') || 'none'} | ${halved?.sweep.value ?? 'none'} |`);
}
lines.push('## Summary', '', ...summary, '', ...parts);
if (missing.length > 0) lines.push(`Did not complete: ${missing.map(({ name }) => name).join(', ')}.`, '');
writeFileSync(option('--table'), `${lines.join('\n')}`);
console.log(`${rows.filter(({ completed }) => completed).length} rows, ${missing.length} did not complete; table: ${option('--table')}`);
process.exit(missing.length === 0 ? 0 : 1);
