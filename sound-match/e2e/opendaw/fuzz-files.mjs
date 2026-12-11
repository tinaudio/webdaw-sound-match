// The input files of the fuzzer (fuzz.mjs), made here and nowhere else: every file is a function of its name, so a
// report line that names a file names its bytes. Nothing is checked in; a file is written on first use.
//   node fuzz-files.mjs list                 the names
//   node fuzz-files.mjs make <dir> [name]    write one file, or all but the two largest
// WAV names: <signal>-<channels>ch-<rate>-<format>-<seconds>s.wav
//   signal   sweep | noise (full scale) | silence | square (clipped) | dc (a tone on a 0.5 offset) | nan | inf
//   format   pcm8 | pcm16 | pcm24 | float32 (nan and inf are float32 only)
// The others: a 4 s sweep as mp3, flac, ogg and m4a (ffmpeg, skipped when it is absent); text.wav (a text file);
// empty.wav (no byte); truncated.wav (a header that promises 4 s, 0.1 s of data); header-only.wav (20 bytes of a
// header); huge.wav (500 MB of 16-bit stereo).
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, renameSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const Signals = ['sweep', 'noise', 'silence', 'square', 'dc', 'nan', 'inf'];
export const Rates = [8000, 11025, 16000, 22050, 44100, 48000, 88200, 96000];
export const Formats = ['pcm8', 'pcm16', 'pcm24', 'float32'];
export const Seconds = [0.05, 4, 30, 600];
export const Compressed = ['sweep.mp3', 'sweep.flac', 'sweep.ogg', 'sweep.m4a'];
export const Broken = ['text.wav', 'empty.wav', 'truncated.wav', 'header-only.wav'];
export const Huge = 'huge.wav';
const HugeBytes = 500 * 1000 * 1000;

export const wavName = ({ signal, channels, rate, format, seconds }) => `${signal}-${channels}ch-${rate}-${format}-${seconds}s.wav`;
const parse = (name) => {
  const found = /^([a-z]+)-([12])ch-(\d+)-(pcm8|pcm16|pcm24|float32)-([\d.]+)s\.wav$/.exec(name);
  return found === null ? null : { signal: found[1], channels: Number(found[2]), rate: Number(found[3]), format: found[4], seconds: Number(found[5]) };
};
// mulberry32: the files' own generator, seeded by nothing but the signal
const random = (seed) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};
const header = ({ channels, rate, format, dataBytes }) => {
  const bytes = { pcm8: 1, pcm16: 2, pcm24: 3, float32: 4 }[format];
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE((36 + dataBytes) >>> 0, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(format === 'float32' ? 3 : 1, 20); head.writeUInt16LE(channels, 22); head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * bytes, 28); head.writeUInt16LE(channels * bytes, 32); head.writeUInt16LE(bytes * 8, 34);
  head.write('data', 36); head.writeUInt32LE(dataBytes >>> 0, 40);
  return head;
};
const sampleOf = (signal, rate, noise) => (frame, channel) => {
  const time = frame / rate;
  switch (signal) {
    case 'sweep': return 0.5 * Math.sin(2 * Math.PI * (110 * (channel + 1) * time + 220 * time * time)) * Math.min(1, time * 50);
    case 'noise': return noise() * 2 - 1;
    case 'silence': return 0;
    case 'square': return Math.sin(2 * Math.PI * 220 * time) >= 0 ? 1 : -1;
    case 'dc': return 0.5 + 0.3 * Math.sin(2 * Math.PI * 330 * time);
    case 'nan': return frame % 100 === 50 ? NaN : 0.3 * Math.sin(2 * Math.PI * 440 * time);
    case 'inf': return frame % 100 === 50 ? (frame % 200 === 50 ? Infinity : -Infinity) : 0.3 * Math.sin(2 * Math.PI * 440 * time);
    default: throw new Error(`no signal ${signal}`);
  }
};
const encode = (format, value, target, at) => {
  const clipped = Math.max(-1, Math.min(1, value));
  if (format === 'pcm8') target.writeUInt8(Math.round(clipped * 127 + 128), at);
  else if (format === 'pcm16') target.writeInt16LE(Math.round(clipped * 32767), at);
  else if (format === 'pcm24') target.writeIntLE(Math.round(clipped * 8388607), at, 3);
  else target.writeFloatLE(value, at);
};
// written in blocks: ten minutes at 96 kHz is 460 MB
const writeWav = (path, { signal, channels, rate, format, seconds }) => {
  const bytes = { pcm8: 1, pcm16: 2, pcm24: 3, float32: 4 }[format];
  const frames = Math.round(seconds * rate);
  const sample = sampleOf(signal, rate, random(1));
  const file = openSync(path, 'w');
  writeSync(file, header({ channels, rate, format, dataBytes: frames * channels * bytes }));
  const Block = 65536;
  for (let start = 0; start < frames; start += Block) {
    const count = Math.min(Block, frames - start);
    const block = Buffer.alloc(count * channels * bytes);
    for (let frame = 0; frame < count; frame++) for (let channel = 0; channel < channels; channel++) {
      encode(format, sample(start + frame, channel), block, (frame * channels + channel) * bytes);
    }
    writeSync(file, block);
  }
  closeSync(file);
};
const sweep = { signal: 'sweep', channels: 2, rate: 44100, format: 'pcm16', seconds: 4 };
const hasFfmpeg = () => spawnSync('ffmpeg', ['-version']).status === 0;

// The path of the file of that name in `directory`, written if it is not there. Null for a compressed file when
// ffmpeg is absent or cannot write that format.
export const fileOf = (directory, name) => {
  mkdirSync(directory, { recursive: true });
  const path = `${directory}/${name}`;
  if (existsSync(path) && (name === 'empty.wav' || statSync(path).size > 0)) return path;
  const partial = `${path}.partial`;
  const described = parse(name);
  if (described !== null) writeWav(partial, described);
  else if (Compressed.includes(name)) {
    if (!hasFfmpeg()) return null;
    const source = fileOf(directory, wavName(sweep));
    const made = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', source, '-f', { mp3: 'mp3', flac: 'flac', ogg: 'ogg', m4a: 'ipod' }[name.split('.')[1]], partial]);
    if (made.status !== 0) return null;
  } else if (name === 'text.wav') writeFileSync(partial, 'This is not a sound.\n'.repeat(200));
  else if (name === 'empty.wav') writeFileSync(partial, '');
  else if (name === 'truncated.wav') writeFileSync(partial, Buffer.concat([header({ channels: 2, rate: 44100, format: 'pcm16', dataBytes: 4 * 44100 * 4 }), Buffer.alloc(17640, 64)]));
  else if (name === 'header-only.wav') writeFileSync(partial, header({ channels: 2, rate: 44100, format: 'pcm16', dataBytes: 705600 }).subarray(0, 20));
  else if (name === Huge) {
    const file = openSync(partial, 'w');
    const dataBytes = HugeBytes - 44;
    writeSync(file, header({ channels: 2, rate: 44100, format: 'pcm16', dataBytes }));
    const block = Buffer.alloc(1 << 20);
    for (let at = 0; at < block.length; at += 2) block.writeInt16LE(Math.round(12000 * Math.sin((at / 4) * 0.03)), at);
    for (let left = dataBytes; left > 0; left -= block.length) writeSync(file, block.subarray(0, Math.min(block.length, left)));
    closeSync(file);
  } else throw new Error(`no file ${name}`);
  renameSync(partial, path);
  return path;
};

// Every name the fuzzer draws from. `weight` is how often: the long and the large ones are rare, they cost minutes.
export const catalogue = () => {
  const names = [];
  for (const signal of Signals) for (const channels of [1, 2]) for (const rate of Rates) for (const format of Formats) for (const seconds of Seconds) {
    if ((signal === 'nan' || signal === 'inf') && format !== 'float32') continue;
    const megabytes = (seconds * rate * channels * { pcm8: 1, pcm16: 2, pcm24: 3, float32: 4 }[format]) / 1e6;
    names.push({ name: wavName({ signal, channels, rate, format, seconds }), weight: megabytes > 100 ? 0.02 : megabytes > 10 ? 0.2 : 1 });
  }
  const wavWeight = names.reduce((sum, { weight }) => sum + weight, 0);
  // a tenth of the draws each for the compressed and the broken files, one in fifty for the 500 MB file
  for (const name of Compressed) names.push({ name, weight: (wavWeight * 0.1) / Compressed.length });
  for (const name of Broken) names.push({ name, weight: (wavWeight * 0.1) / Broken.length });
  names.push({ name: Huge, weight: wavWeight * 0.02 });
  return names;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, directory, only] = process.argv.slice(2);
  if (command === 'list') for (const { name, weight } of catalogue()) console.log(`${weight.toFixed(3)}\t${name}`);
  else if (command === 'make' && directory !== undefined) {
    for (const { name, weight } of catalogue()) {
      if (only !== undefined ? name !== only : weight < 0.1 || name === Huge) continue;
      console.log(fileOf(directory, name) ?? `${name}: not made`);
    }
  } else { console.error('usage: node fuzz-files.mjs list | make <dir> [name]'); process.exit(2); }
}
