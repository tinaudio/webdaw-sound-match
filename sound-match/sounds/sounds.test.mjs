// The bundled sounds are the files their registry names: run with `node --test`. That make.py still writes these
// very files is `make.py --check`, which needs numpy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const site = new URL('../../packages/app/studio/public/sound-match/', import.meta.url).pathname;
const rows = JSON.parse(readFileSync(`${site}sounds.json`, 'utf8'));
// the audio inputs Roles.ts has a caption for
const inputs = new Set(['content', 'sketch']);

test('every row names a file with its digest and length, a caption, how it was made and the input it suits', () => {
  for (const row of rows) {
    const bytes = readFileSync(`${site}${row.file}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256, row.file);
    assert.equal(bytes.length, row.bytes, row.file);
    assert.ok(row.name.length > 0 && row.made.length > 0, row.file);
    assert.ok(inputs.has(row.suits), `${row.file} suits ${row.suits}`);
  }
});

test('names and files are unique, and no sound file is without a row', () => {
  assert.equal(new Set(rows.map(({ name }) => name)).size, rows.length);
  assert.deepEqual(readdirSync(`${site}sounds`).sort(), rows.map(({ file }) => file.replace('sounds/', '')).sort());
});

test('every sound is a mono 16-bit WAV at 44.1 kHz of a few seconds', () => {
  for (const { file } of rows) {
    const bytes = readFileSync(`${site}${file}`);
    assert.equal(bytes.toString('latin1', 0, 4) + bytes.toString('latin1', 8, 12), 'RIFFWAVE', file);
    assert.deepEqual([bytes.readUInt16LE(22), bytes.readUInt32LE(24), bytes.readUInt16LE(34)], [1, 44100, 16], file);
    const seconds = (bytes.length - 44) / 2 / 44100;
    assert.ok(seconds >= 2 && seconds <= 4, `${file} lasts ${seconds} s`);
  }
});
