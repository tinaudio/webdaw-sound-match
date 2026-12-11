// The Reed checks' sounds and their verdict on one run, shared by the host check (Node) and the studio check
// (browser). Every expectation is computed here from reed.mjs, never read back from the run under test.
import { Parameters, decodeState, predict, render } from './reed.mjs';

// the declared sound as mono samples at `sampleRate`
export const sound = ({ kind, hz = 0, gain = 0, seed = 1 }, sampleRate, frames) => {
  const state = { seed };
  const next = () => {
    state.seed = (Math.imul(state.seed, 1103515245) + 12345) >>> 0;
    return state.seed / 4294967296 * 2 - 1;
  };
  return Float32Array.from({ length: frames }, (_, index) => {
    const phase = hz * index / sampleRate;
    if (kind === 'sine') return gain * Math.sin(2 * Math.PI * phase);
    if (kind === 'saw') return gain * (2 * (phase - Math.floor(phase)) - 1);
    if (kind === 'noise') return gain * next();
    return 0;
  });
};

// 16-bit PCM, one Float32Array per channel: the file the studio check chooses in the dialog
export const wav = (channels, sampleRate) => {
  const frames = channels[0].length;
  const bytes = Buffer.alloc(44 + frames * channels.length * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + frames * channels.length * 2, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(channels.length, 22);
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * channels.length * 2, 28);
  bytes.writeUInt16LE(channels.length * 2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36);
  bytes.writeUInt32LE(frames * channels.length * 2, 40);
  for (let frame = 0; frame < frames; frame++)
    channels.forEach((channel, index) => bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channel[frame])) * 32767), 44 + (frame * channels.length + index) * 2));
  return bytes;
};

// contract Part I section 3
const frameOf = (seconds, up, sampleRate, frames) => Math.min((up ? Math.ceil : Math.floor)(seconds * sampleRate), frames - 1);
const eventsOf = (columns, sampleRate, frames) => ({
  parameters: columns.param_id.map((id, row) => ({ param_id: id, value: columns.param_value[row], time: frameOf(columns.param_time[row], false, sampleRate, frames) })),
  notes: columns.note_type.map((type, row) => ({
    type, time: frameOf(columns.note_time[row], type === 1, sampleRate, frames), key: columns.note_key[row], velocity: columns.note_velocity[row],
    channel: columns.note_channel[row], port_index: columns.note_port_index[row], note_id: columns.note_id[row],
  })),
});
const Integers = ['param_id', 'note_type', 'note_key', 'note_channel', 'note_port_index', 'note_id'];
const maxAbsDiff = (a, b) => (a.length !== b.length ? Infinity : a.reduce((most, value, index) => Math.max(most, Math.abs(value - b[index])), 0));
const rms = (samples) => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / Math.max(samples.length, 1));
// the fundamental of a steady tone: rising zero crossings, first to last
const fundamental = (samples, sampleRate) => {
  const rising = [];
  for (let index = 1; index < samples.length; index++)
    if (samples[index - 1] < 0 && samples[index] >= 0) rising.push(index - samples[index] / (samples[index] - samples[index - 1]));
  return rising.length < 2 ? NaN : (rising.length - 1) * sampleRate / (rising.at(-1) - rising[0]);
};

// `run`: what the host returned. fed = the mono tensor the graph got for `target`; values = the value inputs it got;
// columns = the last graph's outputs by name; events, state (Uint8Array), audio ([left, right]), sampleRate, frames.
// `baseState`: the bundle's state file.
export const judge = (sample, thresholds, run, baseState) => {
  const wanted = predict(run.fed, run.values);
  const wantedEvents = eventsOf(wanted, run.sampleRate, run.frames);
  const reference = render(decodeState(baseState), wantedEvents, run.sampleRate, run.frames);
  const floats = Object.keys(wanted).filter((name) => !Integers.includes(name));
  const held = decodeState(run.state);
  const metrics = {
    columns_max_abs_diff: Math.max(...floats.map((name) => maxAbsDiff(wanted[name], run.columns[name] ?? []))),
    integer_columns_equal: Integers.every((name) => JSON.stringify(wanted[name]) === JSON.stringify(run.columns[name])),
    events_follow_the_frame_rule: JSON.stringify(eventsOf(run.columns, run.sampleRate, run.frames)) === JSON.stringify(run.events),
    audio_max_abs_diff: Math.max(maxAbsDiff(reference.left, run.audio[0]), maxAbsDiff(reference.right, run.audio[1])),
    state_max_abs_diff: Math.max(...Parameters.map(({ id }) => Math.abs((held.get(id) ?? NaN) - reference.values.get(id)))),
    clip: `${run.sampleRate}/${run.frames}`,
    match_rms: rms(run.audio[0]),
    reference_rms: rms(reference.left),
  };
  if (sample.sound.kind === 'sine' || sample.sound.kind === 'saw') {
    const [on, off] = [run.events.notes[0]?.time ?? 0, run.events.notes[1]?.time ?? run.frames];
    // past the attack, inside the first note
    const heard = fundamental(run.audio[0].slice(on + 2400, off), run.sampleRate);
    const octave = run.values.octave ?? 0;
    metrics.match_hz = heard;
    metrics.pitch_error_cents = Math.abs(1200 * Math.log2(heard / (sample.sound.hz * 2 ** octave)));
    const level = Math.min(Math.max(2 * rms(run.fed), 0.05), 1);
    metrics.level_ratio_error = Math.abs((run.columns.param_value?.[0] ?? NaN) / level - 1);
  }
  const checks = Object.entries(thresholds).filter(([name]) => name in metrics).map(([name, rule]) => {
    const value = metrics[name];
    const pass = 'max' in rule ? Number.isFinite(value) && value <= rule.max : value === rule.equals;
    return { name, value, threshold: 'max' in rule ? `<= ${rule.max}` : `= ${rule.equals}`, pass };
  });
  return { metrics, checks, pass: checks.every(({ pass }) => pass) };
};
