// The committed Reed files against build.sh's record, the host's own rules and the bundle's digests. Run: node --test reed/reed.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkFile, parseManifest } from '../../packages/app/studio/public/sound-match/host.mjs';
import { ClapId, Parameters, Version, decodeState, encodeState, predict } from './reed.mjs';

const bundle = new URL('./bundle/', import.meta.url);
const read = (file) => new Uint8Array(readFileSync(new URL(file, bundle)));
const sha256 = async (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifest = parseManifest(readFileSync(new URL('manifest.json', bundle), 'utf8'));

test('every committed file is the one build.sh recorded: no binary drifted from its source', () => {
  const sources = JSON.parse(readFileSync(new URL('./sources.json', import.meta.url), 'utf8'));
  for (const [file, digest] of Object.entries(sources.sha256))
    assert.equal(createHash('sha256').update(readFileSync(new URL(file, import.meta.url))).digest('hex'), digest, file);
});

test('the manifest names Reed and every file matches its digest', async () => {
  assert.deepEqual(manifest.plugin, { id: ClapId, versions: [Version] });
  for (const entry of [...manifest.graphs, manifest.state]) await checkFile(entry, read(entry.file), sha256);
});

test('the state file is a Reed state inside every range, off every default', () => {
  const state = decodeState(read(manifest.state.file));
  assert.deepEqual([...state.keys()], Parameters.map(({ id }) => id));
  for (const { id, min, max, initial } of Parameters) {
    assert.ok(state.get(id) >= min && state.get(id) <= max, `id ${id}`);
    assert.notEqual(state.get(id), initial, `id ${id}`);
  }
  assert.deepEqual(encodeState(state), read(manifest.state.file));
});

test('the arithmetic follows the sound: a tone an octave up is twelve keys up, twice as loud is twice the level', () => {
  const tone = (hz, gain) => Float32Array.from({ length: 16000 }, (_, index) => gain * Math.sin(2 * Math.PI * hz * index / 16000));
  const [low, high, loud] = [predict(tone(220, 0.1)), predict(tone(440, 0.1)), predict(tone(220, 0.2))];
  assert.deepEqual([low.note_key[0], high.note_key[0], high.note_key[2]], [57, 69, 76]);
  assert.ok(Math.abs(loud.param_value[0] / low.param_value[0] - 2) < 1e-6);
  assert.equal(predict(tone(220, 0.1), { octave: 1 }).note_key[0], 69);
});
