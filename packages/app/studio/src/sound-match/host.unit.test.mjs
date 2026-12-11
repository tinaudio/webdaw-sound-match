// Unit tests of the v2 host rules (public/sound-match/host.mjs) against a made-up bundle: every error code of
// contract Part I that needs no runtime and no plugin. Run: node --test packages/app/studio/src/sound-match/host.unit.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import {
  ContractError, audioData, checkEvents, checkFile, checkInputs, checkPlugin, frame, parseManifest,
} from '../../public/sound-match/host.mjs';

const hex = 'a'.repeat(64);
const manifest = () => ({
  schemaVersion: '2.0',
  graphs: [{ file: 'model.onnx', sha256: hex, bytes: 1, device: 'any' }, { file: 'events.onnx', sha256: hex, bytes: 1, device: 'cpu' }],
  state: { file: 'state.bin', sha256: hex, bytes: 1 },
  plugin: { id: 'com.example.synth', versions: ['1.0', '1.1'] },
  inputs: [{ name: 'reference', kind: 'audio', sampleRate: 16000 }, { name: 'z', kind: 'noise' }, { name: 'quality', kind: 'value', default: 50 }],
});
const code = (run, expected) => assert.throws(run, (error) => error instanceof ContractError && error.code === expected, expected);
const parse = (change) => { const document = manifest(); change(document); return () => parseManifest(JSON.stringify(document)); };

test('a manifest with the five keys parses, and unknown keys are ignored', () => {
  const document = { ...manifest(), extra: { anything: 1 } };
  document.inputs[0].unit = 'ignored';
  assert.equal(parseManifest(JSON.stringify(document)).graphs.length, 2);
});

test('each manifest rule has its error code', () => {
  code(() => parseManifest('{'), 'bundle/manifest');
  code(() => parseManifest('[]'), 'bundle/manifest');
  code(parse((m) => { delete m.schemaVersion; }), 'bundle/manifest');
  code(parse((m) => { m.schemaVersion = '3.0'; }), 'bundle/version');
  code(parse((m) => { m.schemaVersion = '2.01'; }), 'bundle/version');
  code(parse((m) => { m.graphs = []; }), 'bundle/manifest');
  code(parse((m) => { m.graphs[0].file = '../model.onnx'; }), 'bundle/unavailable');
  code(parse((m) => { m.state.file = '.hidden'; }), 'bundle/unavailable');
  code(parse((m) => { m.graphs[1].sha256 = hex.toUpperCase(); }), 'bundle/digest');
  code(parse((m) => { m.graphs[1].bytes = 1.5; }), 'bundle/manifest');
  code(parse((m) => { m.graphs[0].device = 'gpu'; }), 'bundle/manifest');
  code(parse((m) => { delete m.state; }), 'bundle/manifest');
  code(parse((m) => { m.plugin.versions = []; }), 'bundle/manifest');
  code(parse((m) => { m.plugin.id = 7; }), 'bundle/manifest');
  code(parse((m) => { m.inputs[1].name = 'reference'; }), 'bundle/manifest');
  code(parse((m) => { m.inputs[1].name = '9z'; }), 'bundle/manifest');
  code(parse((m) => { m.inputs[1].kind = 'image'; }), 'bundle/unsupported');
  code(parse((m) => { delete m.inputs[0].sampleRate; }), 'bundle/manifest');
  code(parse((m) => { m.inputs[0].sampleRate = 768001; }), 'bundle/manifest');
  code(parse((m) => { delete m.inputs[2].default; }), 'bundle/manifest');
});

test('a file must have the length and the digest the manifest states', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const digest = async (data) => createHash('sha256').update(data).digest('hex');
  const entry = { file: 'x.onnx', sha256: await digest(bytes), bytes: 3 };
  await checkFile(entry, bytes, digest);
  await assert.rejects(checkFile({ ...entry, bytes: 4 }, bytes, digest), { code: 'bundle/digest' });
  await assert.rejects(checkFile(entry, new Uint8Array([1, 2, 4]), digest), { code: 'bundle/digest' });
});

const graphs = () => [
  {
    inputs: [{ name: 'reference', type: 'float32', dims: [1, 2, 64000] }, { name: 'z', type: 'float32', dims: [1, 8] }, { name: 'quality', type: 'int64', dims: [1] }],
    outputs: [{ name: 'latent', type: 'float32' }, { name: 'unused', type: 'float32' }],
  },
  { inputs: [{ name: 'latent', type: 'float32', dims: [1, 8] }], outputs: [] },
];
const inputs = (change) => { const shapes = graphs(); const document = manifest(); change(shapes, document); return () => checkInputs(document, shapes); };

test('the feeds carry each input with the type and shape read from the graph', () => {
  const feeds = checkInputs(manifest(), graphs());
  assert.deepEqual(feeds.map(({ name, kind, type, dims }) => [name, kind, type, dims]), [
    ['reference', 'audio', 'float32', [1, 2, 64000]], ['z', 'noise', 'float32', [1, 8]], ['quality', 'value', 'int64', [1]],
  ]);
});

test('each input and binding rule is bundle/input', () => {
  code(inputs((g) => { g[0].inputs.pop(); }), 'bundle/input');
  code(inputs((g) => { g[0].inputs[1].name = 'other'; }), 'bundle/input');
  code(inputs((g) => { g[0].inputs[0].dims = [1, 2, 'samples']; }), 'bundle/input');
  code(inputs((g) => { g[0].inputs[0].dims = [2, 2, 64000]; }), 'bundle/input');
  code(inputs((g) => { g[0].inputs[0].type = 'float64'; }), 'bundle/input');
  code(inputs((g) => { g[0].inputs[1].dims = []; }), 'bundle/input');
  code(inputs((g) => { g[0].inputs[2].dims = [2]; }), 'bundle/input');
  code(inputs((g) => { g[0].inputs[2].type = 'int32'; }), 'bundle/input');
  code(inputs((g, m) => { m.inputs[2].default = 0.5; }), 'bundle/input');
  code(inputs((g) => { g[1].inputs[0].name = 'missing'; }), 'bundle/input');
  code(inputs((g) => { g[1].inputs[0].type = 'float64'; }), 'bundle/input');
  assert.doesNotThrow(inputs((g) => { g[0].inputs[2].dims = []; g[0].inputs[2].type = 'float32'; }));
});

test('audio is fitted to the channel count, cut or zero-filled, never scaled', () => {
  const mono = Float32Array.of(1, 2, 3);
  assert.deepEqual([...audioData([mono], [1, 2, 4])], [1, 2, 3, 0, 1, 2, 3, 0]);
  assert.deepEqual([...audioData([Float32Array.of(2, 4), Float32Array.of(4, 8)], [1, 1, 3])], [3, 6, 0]);
  assert.deepEqual([...audioData([mono, mono], [1, 2, 2])], [1, 2, 1, 2]);
  assert.deepEqual([...audioData([], [1, 2, 2])], [0, 0, 0, 0]);
  code(() => audioData([mono, mono, mono], [1, 2, 2]), 'input/channels');
});

test('frame floors, ceils for a note off, and stops at the last frame', () => {
  assert.equal(frame(0.10001, false, 44100, 176400), 4410);
  assert.equal(frame(0.10001, true, 44100, 176400), 4411);
  assert.equal(frame(4, true, 44100, 176400), 176399);
  assert.equal(frame(0, false, 44100, 176400), 0);
});

const info = [{ id: 2742684410, min: 0, max: 1, flags: 0 }, { id: 825615485, min: -1, max: 1, flags: 0 }, { id: 5, min: 0, max: 1, flags: 1 << 8 }];
const column = (type, data) => ({ type, dims: [data.length], data });
const outputs = () => ({
  param_id: column('int64', [2742684410, 825615485]),
  param_time: column('float64', [0, 0]),
  param_value: column('float64', [0.25, 1]),
  note_type: column('int64', [0, 1]),
  note_key: column('int64', [60, 60]),
  note_channel: column('int64', [0, 0]),
  note_port_index: column('int64', [0, 0]),
  note_id: column('int64', [-1, -1]),
  note_time: column('float64', [0.10001, 2]),
  note_velocity: column('float64', [0.787, 0]),
  extra: column('float32', [1, 2, 3]),
});
const events = (change) => { const columns = outputs(); change(columns); return () => checkEvents(columns, info, 1, 44100, 176400); };

test('checked events become two lists with frames, other outputs ignored', () => {
  assert.deepEqual(checkEvents(outputs(), info, 1, 44100, 176400), {
    parameters: [{ param_id: 2742684410, value: 0.25, time: 0 }, { param_id: 825615485, value: 1, time: 0 }],
    notes: [
      { type: 0, time: 4410, key: 60, velocity: 0.787, channel: 0, port_index: 0, note_id: -1 },
      { type: 1, time: 88200, key: 60, velocity: 0, channel: 0, port_index: 0, note_id: -1 },
    ],
  });
});

test('each event rule has its error code', () => {
  code(events((c) => { delete c.note_id; }), 'events/shape');
  code(events((c) => { c.param_id = column('float64', [1, 2]); }), 'events/shape');
  code(events((c) => { c.param_value.dims = [1, 2]; }), 'events/shape');
  code(events((c) => { c.param_time = column('float64', [0]); }), 'events/shape');
  code(events((c) => { c.note_key = column('int64', [60]); }), 'events/shape');
  code(events((c) => { c.param_id.data[0] = 1; }), 'events/id');
  code(events((c) => { c.param_id.data[0] = 5; }), 'events/id');
  code(events((c) => { c.param_value.data[1] = 1.5; }), 'events/range');
  code(events((c) => { c.param_value.data[1] = NaN; }), 'events/range');
  code(events((c) => { c.param_time.data[0] = -1; }), 'events/range');
  code(events((c) => { c.note_time.data[0] = Infinity; }), 'events/range');
  code(events((c) => { c.param_time.data[0] = 1; }), 'events/order');
  code(events((c) => { c.note_time.data[1] = 0.05; }), 'events/order');
  code(events((c) => { c.note_type.data[1] = 2; }), 'events/type');
  code(events((c) => { c.note_key.data = [128, 128]; }), 'events/range');
  code(events((c) => { c.note_channel.data = [16, 16]; }), 'events/range');
  code(events((c) => { c.note_id.data = [-2, -2]; }), 'events/range');
  code(events((c) => { c.note_port_index.data = [1, 1]; }), 'events/range');
  code(events((c) => { c.note_velocity.data[0] = 1.01; }), 'events/range');
  code(events((c) => { c.note_key.data[1] = 61; }), 'events/pair');
  code(events((c) => { c.note_type.data[0] = 1; }), 'events/pair');
  // a note left open is legal
  assert.doesNotThrow(events((c) => { c.note_type.data[1] = 0; }));
});

test('the plugin must be the one the bundle names, in a version it lists', () => {
  const document = manifest();
  assert.equal(checkPlugin(document, [{ clapId: 'other', version: '9' }, { clapId: 'com.example.synth', version: '1.1' }]).version, '1.1');
  code(() => checkPlugin(document, [{ clapId: 'other', version: '1.0' }]), 'bundle/plugin');
  code(() => checkPlugin(document, [{ clapId: 'com.example.synth', version: '2.0' }]), 'bundle/plugin');
});
