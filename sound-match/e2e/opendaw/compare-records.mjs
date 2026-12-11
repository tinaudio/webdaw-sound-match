// Two plugin builds on one match: the records v2-match.mjs --out wrote for the same sound, model and settings.
// usage: node e2e/opendaw/compare-records.mjs <baseline> <baseline again> <candidate>
// The bounds, set before any run. The prediction must be the baseline's; the plugin starts its oscillators at random
// phases, so the clips are compared by the checks' metric (lib.mjs) against how far the baseline is from itself:
//   every event column within Tolerance of the baseline's, the integer columns equal
//   third-octave profile distance candidate to baseline <= baseline to baseline again + ProfileSlackDb
//   RMS level of the candidate within LevelSlackDb of the baseline's
import { readFileSync } from 'node:fs';
import { bandProfile, profileDistance } from './lib.mjs';

const Tolerance = 1e-5;
const ProfileSlackDb = 0.5;
const LevelSlackDb = 0.5;
const [baseline, again, candidate] = process.argv.slice(2, 5).map((path) => JSON.parse(readFileSync(path, 'utf8')));
const mono = ({ audio }) => Float32Array.from(audio[0], (value, index) => (value + audio[1][index]) / 2);
const rms = (samples) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
const profile = (record) => bandProfile(mono(record), record.sampleRate);
const columns = (a, b) => Object.entries(a.outputs).reduce((most, [name, column]) =>
  column.reduce((seen, value, index) => Math.max(seen, Math.abs(value - (b.outputs[name]?.[index] ?? NaN))), most), 0);
const integers = (a, b) => Object.entries(a.outputs).filter(([, column]) => column.every(Number.isInteger))
  .every(([name, column]) => JSON.stringify(column) === JSON.stringify(b.outputs[name]));
const sampleDifference = (a, b) => a.audio.reduce((most, channel, at) => channel.reduce((seen, value, index) => Math.max(seen, Math.abs(value - b.audio[at][index])), most), 0);
const levelDb = (a, b) => 20 * Math.log10(rms(mono(a)) / rms(mono(b)));
const figures = {
  plugin: { baseline: baseline.plugin, candidate: candidate.plugin },
  eventColumnDifference: { baselineAgain: columns(baseline, again), candidate: columns(baseline, candidate) },
  integerColumnsEqual: integers(baseline, candidate),
  profileDistanceDb: { baselineAgain: profileDistance(profile(baseline), profile(again)), candidate: profileDistance(profile(baseline), profile(candidate)) },
  levelDifferenceDb: { baselineAgain: levelDb(again, baseline), candidate: levelDb(candidate, baseline) },
  largestSampleDifference: { baselineAgain: sampleDifference(baseline, again), candidate: sampleDifference(baseline, candidate) },
  stateEqual: JSON.stringify(baseline.state) === JSON.stringify(candidate.state),
  frames: { baseline: baseline.frames, candidate: candidate.frames },
};
console.log(JSON.stringify(figures, null, 1));
const failed = [
  ['the plugin id and version are the baseline\'s', JSON.stringify(baseline.plugin) === JSON.stringify(candidate.plugin)],
  [`the event columns are within ${Tolerance} of the baseline's, integer columns equal`, figures.eventColumnDifference.candidate <= Tolerance && figures.integerColumnsEqual],
  ['the saved state is the baseline\'s', figures.stateEqual],
  [`the clip's profile is no further from the baseline than the baseline from itself, plus ${ProfileSlackDb} dB`, figures.profileDistanceDb.candidate <= figures.profileDistanceDb.baselineAgain + ProfileSlackDb],
  [`the clip's level is within ${LevelSlackDb} dB of the baseline's`, Math.abs(figures.levelDifferenceDb.candidate) <= LevelSlackDb],
].filter(([name, pass]) => { console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`); return !pass; });
process.exit(failed.length === 0 ? 0 : 1);
