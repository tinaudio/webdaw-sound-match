// The rows of the settings check, on a made-up manifest: no bundle, no browser. node --test matrix.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declaration, rows } from './matrix.mjs';

const declared = { ...declaration, combinations: { rows: [{ name: 'picked', values: { gain: 0.5 } }] }, steps: { matrix: 5, atDefault: ['default'] }, backends: { wasm: ['picked'] }, derived: { ends: { steps: [1] }, context: [{ inputs: '^fine_', with: { tune: 1 } }] } };
const manifest = { inputs: [
  { name: 'sound', kind: 'audio', sampleRate: 44100 }, { name: 'guide', kind: 'audio', sampleRate: 44100 }, { name: 'noise', kind: 'noise' },
  { name: 'steps', kind: 'value', default: 200 }, { name: 'gain', kind: 'value', default: 1 }, { name: 'tune', kind: 'value', default: 0 }, { name: 'fine_cents', kind: 'value', default: 0 },
] };
const controls = { steps: { control: 'int', min: 1, max: 20000 }, gain: { control: 'float', min: 0, max: 2 }, tune: { control: 'toggle' }, fine_cents: { control: 'float', min: -50, max: 50 } };
const named = (made, name) => made.find((row) => row.name === name);

test('every switch is flipped, every ranged value is at each end, every audio input gets the second sound', () => {
  const made = rows(manifest, controls, declared);
  assert.deepEqual(made.map(({ name }) => name), ['default', 'steps-1', 'gain-0', 'gain-2', 'tune-on', 'fine_cents-minus-50', 'fine_cents-50', 'sound-second', 'guide-second', 'picked', 'default@default-steps', 'picked@wasm']);
  assert.deepEqual(named(made, 'tune-on').values, { tune: 1, steps: 5 });
  assert.deepEqual(named(made, 'gain-2').values, { gain: 2, steps: 5 });
  assert.deepEqual(named(made, 'guide-second').sounds, { sound: 'first', guide: 'second' });
  assert.deepEqual(named(made, 'sound-second').sounds, { sound: 'second' });
});
test('a derived row carries the context its input needs to reach the graph', () => {
  assert.deepEqual(named(rows(manifest, controls, declared), 'fine_cents-50').values, { tune: 1, fine_cents: 50, steps: 5 });
});
test('rows run at the low step count; the named ones again with the Steps row untouched', () => {
  const made = rows(manifest, controls, declared);
  assert.equal(named(made, 'default').values.steps, 5);
  assert.equal(named(made, 'steps-1').values.steps, 1);
  assert.deepEqual(named(made, 'default@default-steps').values, {});
  assert.deepEqual([named(made, 'picked@wasm').backend, named(made, 'picked@wasm').values.steps, named(made, 'picked').backend], ['wasm', 5, 'webgpu']);
});
test('another input of the bundle gets rows without an edit', () => {
  const more = { inputs: [...manifest.inputs, { name: 'air', kind: 'value', default: 1 }, { name: 'third', kind: 'audio', sampleRate: 44100 }] };
  const made = rows(more, { ...controls, air: { control: 'toggle' } }, declared).map(({ name }) => name);
  assert.ok(made.includes('air-off') && made.includes('third-second'));
});
test('a combination that names an input the bundle does not declare is refused', () => {
  assert.throws(() => rows(manifest, controls, { ...declared, combinations: { rows: [{ name: 'stale', values: { gone: 1 } }] } }), /declares no value input gone/);
});
test('the committed declaration makes rows for the committed synth row', async () => {
  const { readFileSync } = await import('node:fs');
  const synth = JSON.parse(readFileSync(new URL('../../../packages/app/studio/public/sound-match/synths.json', import.meta.url), 'utf8')).find(({ clapId }) => clapId === declaration.synth);
  // the inputs of the published bundle's manifest that the declaration names
  const inputs = [{ name: 'content', kind: 'audio', sampleRate: 44100 }, { name: 'sketch', kind: 'audio', sampleRate: 44100 },
    ...Object.entries(synth.controls).filter(([name]) => name !== 'keep_mel').map(([name, { control }]) => ({ name, kind: 'value', default: control === 'toggle' ? 1 : 0.5 }))];
  assert.ok(rows({ inputs }, synth.controls).length > declaration.combinations.rows.length);
});

test('the guidance sweep: one row per sound and value, one value raised, the Steps row left alone', async () => {
  const { guidanceRows } = await import('./matrix.mjs');
  const bundle = { inputs: [{ name: 'a', kind: 'audio' }, { name: 'b', kind: 'audio' }, { name: 'steps', kind: 'value', default: 200 }, { name: 'pull', kind: 'value', default: 2 }] };
  const declared = { sounds: { first: 'one.wav', second: 'two.wav' }, guidance: { sounds: ['first', 'second'], values: { pull: [2, 20.5] } } };
  const made = guidanceRows(bundle, declared);
  assert.deepEqual(made.map(({ name }) => name), ['guidance-first-pull-2', 'guidance-first-pull-20p5', 'guidance-second-pull-2', 'guidance-second-pull-20p5']);
  assert.deepEqual(made[3], { name: 'guidance-second-pull-20p5', origin: 'guidance sweep', values: { pull: 20.5 }, sounds: { a: 'second' }, backend: 'webgpu', sweep: { sound: 'second', input: 'pull', value: 20.5 } });
  assert.deepEqual(guidanceRows(bundle, declared, { steps: 5, sounds: ['second'] }).map(({ name, values }) => [name, values]), [['guidance-second-pull-2', { pull: 2, steps: 5 }], ['guidance-second-pull-20p5', { pull: 20.5, steps: 5 }]]);
  assert.throws(() => guidanceRows(bundle, { ...declared, guidance: { sounds: ['first'], values: { absent: [1] } } }), /declares no value input absent/);
});
