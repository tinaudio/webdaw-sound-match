// Reed in JavaScript: what reed.c and bundle.py compute, written a second time so a check can say what the graph must
// return for a sound and what the plugin must render for a list of events. Nothing here runs in the studio.

export const ClapId = 'test.sound-match.reed';
export const Version = '0.2.0';
export const Parameters = [
  { id: 11, name: 'Level', min: 0, max: 1, initial: 0.5 },
  { id: 12, name: 'Detune Cents', min: -50, max: 50, initial: 0 },
  { id: 20, name: 'Harmonic', min: 1, max: 8, initial: 2 },
  { id: 21, name: 'Brightness', min: 0, max: 1, initial: 0.25 },
  { id: 30, name: 'Attack Ms', min: 1, max: 500, initial: 10 },
  { id: 31, name: 'Release Ms', min: 1, max: 2000, initial: 200 },
  { id: 40, name: 'Pan', min: -1, max: 1, initial: 0 },
];
const Voices = 8;

// reed.c state_save: "REED", u32 version, u32 count, rows of u32 id and f64 value
export const encodeState = (values) => {
  const rows = [...values];
  const bytes = new Uint8Array(12 + rows.length * 12);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('REED'));
  view.setUint32(4, 1, true);
  view.setUint32(8, rows.length, true);
  rows.forEach(([id, value], index) => {
    view.setUint32(12 + index * 12, id, true);
    view.setFloat64(16 + index * 12, value, true);
  });
  return bytes;
};
export const decodeState = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'REED' || view.getUint32(4, true) !== 1) throw new Error('not a Reed state');
  return new Map(Array.from({ length: view.getUint32(8, true) }, (_, index) =>
    [view.getUint32(12 + index * 12, true), view.getFloat64(16 + index * 12, true)]));
};

// ONNX Round: halves go to the even neighbour
const round = (value) => {
  const floor = Math.floor(value);
  return value - floor === 0.5 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(value);
};
const clip = (value, min, max) => Math.min(Math.max(value, min), max);

// bundle.py's graph: `target` is the mono 16 kHz second the input takes, as float32
export const predict = (target, { tilt = 0, octave = 0 } = {}) => {
  const sums = { power: 0, size: 0, slope: 0, flips: 0 };
  for (let index = 0; index < target.length; index++) {
    sums.power += target[index] * target[index];
    sums.size += Math.abs(target[index]);
    if (index === 0) continue;
    sums.slope += Math.abs(target[index] - target[index - 1]);
    sums.flips += Math.abs(Math.sign(target[index]) - Math.sign(target[index - 1]));
  }
  const level = clip(2 * Math.sqrt(sums.power / target.length), 0.05, 1);
  const hz = Math.max(sums.flips / 4, 20);
  const key = clip(clip(round(Math.log(hz / 440) / Math.log(2) * 12 + 69), 24, 96) + 12 * octave, 0, 127);
  const above = clip(key + 7, 0, 127);
  const relative = (sums.slope / (target.length - 1)) / (sums.size / target.length + 1e-9);
  const brightness = clip(relative / 2 + Math.fround(tilt), 0, 1);
  const harmonic = clip(round(brightness * 4 + 1), 1, 8);
  return {
    param_id: [11, 21, 20, 30, 31, 40, 40], param_time: [0, 0, 0, 0, 0, 0, 0.7],
    param_value: [level, brightness, harmonic, 20, 300, 0.5, -0.5],
    note_type: [0, 1, 0, 1], note_key: [key, key, above, above], note_channel: [0, 0, 2, 2],
    note_port_index: [0, 0, 0, 0], note_id: [-1, -1, 5, 5], note_time: [0.1, 0.6, 0.8, 1.25], note_velocity: [0.8, 0, 0.5, 0],
  };
};

// reed.c render: `state` = id -> value the instance starts from, `events` = the host's two lists, times in frames
export const render = (state, events, sampleRate, frames) => {
  const values = new Map(Parameters.map(({ id, initial }) => [id, state.get(id) ?? initial]));
  const voices = Array.from({ length: Voices }, () => ({ active: false, gate: false, key: 0, channel: 0, phase: 0, level: 0, velocity: 0 }));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const parameters = [...events.parameters].sort((a, b) => a.time - b.time);
  const notes = [...events.notes].sort((a, b) => a.time - b.time);
  const cursor = { parameter: 0, note: 0 };
  for (let frame = 0; frame < frames; frame++) {
    while (cursor.parameter < parameters.length && parameters[cursor.parameter].time <= frame) {
      const { param_id, value } = parameters[cursor.parameter++];
      values.set(param_id, value);
    }
    while (cursor.note < notes.length && notes[cursor.note].time <= frame) {
      const { type, key, channel, velocity } = notes[cursor.note++];
      if (type === 0) {
        Object.assign(voices.find((voice) => !voice.active) ?? voices[0], { active: true, gate: true, key, channel, phase: 0, level: 0, velocity });
      } else {
        voices.filter((voice) => voice.active && voice.key === key && voice.channel === channel).forEach((voice) => { voice.gate = false; });
      }
    }
    const attack = 1 / (values.get(30) * 0.001 * sampleRate);
    const release = 1 / (values.get(31) * 0.001 * sampleRate);
    const harmonic = Math.floor(values.get(20) + 0.5);
    const pan = values.get(40);
    let sum = 0;
    for (const voice of voices) {
      if (!voice.active) continue;
      if (voice.gate) voice.level = Math.min(voice.level + attack, 1);
      else {
        voice.level -= release;
        if (voice.level <= 0) { voice.active = false; continue; }
      }
      sum += (Math.sin(2 * Math.PI * voice.phase) + values.get(21) * Math.sin(2 * Math.PI * voice.phase * harmonic)) * voice.level * voice.velocity;
      voice.phase += 440 * 2 ** ((voice.key - 69 + values.get(12) / 100) / 12) / sampleRate;
      if (voice.phase >= 1) voice.phase -= 1;
    }
    const mono = sum * values.get(11) * 0.25;
    left[frame] = mono * (pan > 0 ? 1 - pan : 1);
    right[frame] = mono * (pan < 0 ? 1 + pan : 1);
  }
  return { left, right, values };
};
