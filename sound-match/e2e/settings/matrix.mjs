// The rows of the settings check, from settings.json, the bundle's manifest and the synth's controls (synths.json).
// A row: { name, origin, values: what differs from the bundle's defaults, sounds: audio input -> key of `sounds`,
// backend: the dialog's Backend choice }.
// Derived rows come from the manifest alone, so a bundle with another input gets rows without an edit:
//   <switch>-<the other state>     every switch flipped
//   <value>-<end>                  every ranged value at each end of its range (settings.json may name other ends)
//   <audio input>-second           every audio input given the second sound, the first input given the first
// The first audio input always gets a sound: the dialog asks for one.
//   node matrix.mjs <manifest.json> <synths.json>    prints the rows
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const declaration = JSON.parse(readFileSync(new URL('settings.json', import.meta.url), 'utf8'));

const label = (value) => String(value).replace('-', 'minus-').replace('.', 'p');

export function rows(manifest, controls, declared = declaration) {
  const values = manifest.inputs.filter(({ kind }) => kind === 'value');
  const audio = manifest.inputs.filter(({ kind }) => kind === 'audio').map(({ name }) => name);
  const base = audio.length > 0 ? { [audio[0]]: 'first' } : {};
  const context = (name) => Object.assign({}, ...declared.derived.context.filter(({ inputs }) => new RegExp(inputs).test(name)).map((entry) => entry.with));
  const derived = [{ name: 'default', origin: 'derived', values: {}, sounds: base }];
  for (const { name, default: initial } of values) {
    const { control, min, max } = controls[name] ?? {};
    if (control === 'toggle') derived.push({ name: `${name}-${initial === 0 ? 'on' : 'off'}`, origin: 'derived', values: { ...context(name), [name]: initial === 0 ? 1 : 0 }, sounds: base });
    else for (const end of declared.derived.ends[name] ?? [min, max]) {
      if (end === undefined || end === initial) continue;
      derived.push({ name: `${name}-${label(end)}`, origin: 'derived', values: { ...context(name), [name]: end }, sounds: base });
    }
  }
  for (const input of audio) derived.push({ name: `${input}-second`, origin: 'derived', values: {}, sounds: { ...base, [input]: 'second' } });
  const picked = declared.combinations.rows.map(({ name, values: changed, sounds }) => ({ name, origin: 'combination', values: changed, sounds: sounds ?? base }));
  const all = [...derived, ...picked];
  const names = new Set(all.map(({ name }) => name));
  if (names.size !== all.length) throw new Error('two rows have one name');
  for (const { name, values: changed, sounds } of all) {
    for (const input of Object.keys(changed)) if (!values.some((row) => row.name === input)) throw new Error(`${name}: the bundle declares no value input ${input}`);
    for (const [input, sound] of Object.entries(sounds)) {
      if (!audio.includes(input)) throw new Error(`${name}: the bundle declares no audio input ${input}`);
      if (declared.sounds[sound] === undefined) throw new Error(`${name}: no sound ${sound}`);
    }
  }
  const missing = [...declared.steps.atDefault, ...declared.backends.wasm].filter((name) => !names.has(name));
  if (missing.length > 0) throw new Error(`steps.atDefault or backends.wasm names no row: ${missing.join(', ')}`);
  // every row at the matrix's step count; the named ones again with the Steps row untouched
  const steps = values.find(({ name }) => name === 'steps');
  const low = (row) => (steps === undefined || row.values.steps !== undefined ? row : { ...row, values: { ...row.values, steps: declared.steps.matrix } });
  return [...all.map(low), ...all.filter(({ name }) => declared.steps.atDefault.includes(name)).map((row) => ({ ...row, name: `${row.name}@default-steps`, origin: `${row.origin}, default steps` })),
    ...all.filter(({ name }) => declared.backends.wasm.includes(name)).map((row) => ({ ...low(row), name: `${row.name}@wasm`, origin: `${row.origin}, WASM`, backend: 'wasm' }))]
    .map((row) => ({ backend: 'webgpu', ...row }));
}

// The guidance sweep (settings.json `guidance`): one value raised, one sound; the Steps row left alone unless `steps`
// names a count, and only the sounds of `sounds` when it is given
export function guidanceRows(manifest, declared = declaration, { steps = null, sounds = null } = {}) {
  const values = manifest.inputs.filter(({ kind }) => kind === 'value').map(({ name }) => name);
  const first = manifest.inputs.find(({ kind }) => kind === 'audio')?.name;
  return declared.guidance.sounds.filter((sound) => sounds === null || sounds.includes(sound)).flatMap((sound) => Object.entries(declared.guidance.values).flatMap(([input, swept]) => {
    if (!values.includes(input)) throw new Error(`guidance: the bundle declares no value input ${input}`);
    if (declared.sounds[sound] === undefined) throw new Error(`guidance: no sound ${sound}`);
    return swept.map((value) => ({ name: `guidance-${sound}-${input}-${label(value)}`, origin: 'guidance sweep', values: { [input]: value, ...(steps === null ? {} : { steps }) }, sounds: { [first]: sound }, backend: 'webgpu', sweep: { sound, input, value } }));
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const synth = JSON.parse(readFileSync(process.argv[3], 'utf8')).find(({ clapId }) => clapId === declaration.synth);
  for (const row of rows(manifest, synth.controls)) console.log(JSON.stringify(row));
}
