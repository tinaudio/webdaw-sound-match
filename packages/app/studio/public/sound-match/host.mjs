// The v2 bundle contract (Part I) as pure functions.
// No model constant lives here: names, shapes, ids and ranges come from the manifest, the graphs and the plugin.
// Every violation throws a ContractError whose code is the contract's error code.

export class ContractError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}
const fail = (code, detail) => { throw new ContractError(code, detail); };

const FILE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SHA256 = /^[0-9a-f]{64}$/;
const VERSION = /^2\.(0|[1-9][0-9]*)$/;
const KINDS = ["audio", "noise", "value"];
// clap/ext/params.h
const CLAP_PARAM_IS_READONLY = 1 << 8;
// clap/events.h
export const CLAP_EVENT_NOTE_ON = 0;
export const CLAP_EVENT_NOTE_OFF = 1;
const PARAM_COLUMNS = { param_id: "int64", param_time: "float64", param_value: "float64" };
const NOTE_COLUMNS = {
  note_type: "int64", note_key: "int64", note_channel: "int64", note_port_index: "int64", note_id: "int64",
  note_time: "float64", note_velocity: "float64",
};

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

function fileEntry(entry, what) {
  if (!isObject(entry) || typeof entry.file !== "string" || typeof entry.sha256 !== "string" || !Number.isInteger(entry.bytes))
    fail("bundle/manifest", `${what} needs file, sha256 and bytes`);
  if (!FILE.test(entry.file)) fail("bundle/unavailable", `${what} names no file beside the manifest: ${entry.file}`);
  if (!SHA256.test(entry.sha256) || entry.bytes < 0) fail("bundle/digest", `${what} has no SHA-256 digest and length`);
}

// Section 1, the rules that need only the document
export function parseManifest(text) {
  let manifest;
  try { manifest = JSON.parse(text); } catch { fail("bundle/manifest", "manifest.json does not parse"); }
  if (!isObject(manifest)) fail("bundle/manifest", "manifest.json is not an object");
  const { schemaVersion, graphs, state, plugin, inputs } = manifest;
  if (typeof schemaVersion !== "string") fail("bundle/manifest", "schemaVersion is not a string");
  if (!VERSION.test(schemaVersion)) fail("bundle/version", `schemaVersion ${schemaVersion} is not 2.n`);
  if (!Array.isArray(graphs) || graphs.length < 1) fail("bundle/manifest", "graphs is not a non-empty array");
  graphs.forEach((graph, index) => {
    fileEntry(graph, `graphs[${index}]`);
    if (graph.device !== "cpu" && graph.device !== "any") fail("bundle/manifest", `graphs[${index}].device is not cpu or any`);
  });
  fileEntry(state, "state");
  if (!isObject(plugin) || typeof plugin.id !== "string" || !Array.isArray(plugin.versions) || plugin.versions.length < 1
    || !plugin.versions.every((version) => typeof version === "string"))
    fail("bundle/manifest", "plugin needs an id and a non-empty versions array");
  if (!Array.isArray(inputs)) fail("bundle/manifest", "inputs is not an array");
  const names = new Set();
  inputs.forEach((input, index) => {
    if (!isObject(input) || typeof input.name !== "string" || !NAME.test(input.name) || names.has(input.name))
      fail("bundle/manifest", `inputs[${index}].name is missing, malformed or repeated`);
    names.add(input.name);
    if (!KINDS.includes(input.kind)) fail("bundle/unsupported", `inputs[${index}].kind ${input.kind} is not known`);
    if (input.kind === "audio" && !(Number.isInteger(input.sampleRate) && input.sampleRate >= 1 && input.sampleRate <= 768000))
      fail("bundle/manifest", `inputs[${index}].sampleRate is not an integer from 1 to 768000`);
    if (input.kind === "value" && !(typeof input.default === "number" && Number.isFinite(input.default)))
      fail("bundle/manifest", `inputs[${index}].default is not a finite number`);
  });
  return manifest;
}

// Section 1, the digest row. `digest` is async (bytes) => lowercase hex SHA-256
export async function checkFile(entry, bytes, digest) {
  if (bytes.length !== entry.bytes || (await digest(bytes)) !== entry.sha256) fail("bundle/digest", `${entry.file} differs from its digest`);
}

const staticDims = (dims) => Array.isArray(dims) && dims.every((dim) => Number.isInteger(dim) && dim >= 1);
const product = (dims) => dims.reduce((total, dim) => total * dim, 1);

// Section 2. `graphs[k]` = { inputs: [{name, type, dims}], outputs: [{name, type}] } as the runtime reports them.
// Returns one feed description per declared input: the manifest row with the graph's type and dims.
export function checkInputs(manifest, graphs) {
  const declared = new Map(manifest.inputs.map((input) => [input.name, input]));
  const first = graphs[0].inputs;
  if (first.length !== declared.size || !first.every(({ name }) => declared.has(name)))
    fail("bundle/input", "the first graph's inputs are not the manifest's inputs");
  const feeds = first.map(({ name, type, dims }) => {
    const input = declared.get(name);
    const bad = (why) => fail("bundle/input", `${name} (${input.kind}) ${why}`);
    if (!staticDims(dims)) bad("has a dimension that is not static and at least 1");
    if (input.kind === "audio" && !(type === "float32" && dims.length === 3 && dims[0] === 1)) bad("is not float32 [1, C, N]");
    if (input.kind === "noise" && !(type === "float32" && dims.length >= 1)) bad("is not float32 of rank 1 or more");
    if (input.kind === "value") {
      if (!(type === "float32" || type === "int64") || product(dims) !== 1) bad("is not one float32 or int64 element");
      if (type === "int64" && !Number.isInteger(input.default)) bad("is int64 with a default that is not an integer");
    }
    return { ...input, type, dims };
  });
  for (let k = 1; k < graphs.length; k++) {
    const outputs = new Map(graphs[k - 1].outputs.map(({ name, type }) => [name, type]));
    for (const { name, type } of graphs[k].inputs)
      if (outputs.get(name) !== type) fail("bundle/input", `graph ${k} input ${name} is not an output of graph ${k - 1} of its type`);
  }
  return feeds;
}

// Section 2, audio: `channels` holds the user's audio already at the input's sample rate, or [] for silence
export function audioData(channels, [, count, length]) {
  let source = channels;
  if (source.length === 0) source = [new Float32Array(0)];
  if (source.length !== count) {
    if (source.length === 1) source = Array.from({ length: count }, () => source[0]);
    else if (count === 1) {
      const frames = Math.min(...source.map((channel) => channel.length));
      const mean = new Float32Array(frames);
      for (const channel of source) for (let i = 0; i < frames; i++) mean[i] += channel[i] / source.length;
      source = [mean];
    } else fail("input/channels", `audio has ${source.length} channels, the input takes ${count}`);
  }
  const data = new Float32Array(count * length);
  source.forEach((channel, index) => data.set(channel.subarray(0, length), index * length));
  return data;
}

// Section 3: seconds to a frame of the host's render, in double arithmetic
export const frame = (seconds, up, sampleRate, frames) =>
  Math.min((up ? Math.ceil : Math.floor)(seconds * sampleRate), frames - 1);

// Section 3. `outputs` = the last graph's outputs by name: { type, dims, data } with int64 data as numbers.
// `info` = the plugin's parameters: [{id, min, max, flags}]. `notePorts` = its note input port count.
// Checks every row, then returns the two event lists with their frames; nothing is emitted before this returns.
export function checkEvents(outputs, info, notePorts, sampleRate, frames) {
  const column = (name, type) => {
    const output = outputs[name];
    if (!output || output.type !== type || output.dims.length !== 1) fail("events/shape", `${name} is not a rank-1 ${type} output`);
    return output.data;
  };
  const table = (columns, what) => {
    const read = Object.fromEntries(Object.entries(columns).map(([name, type]) => [name, column(name, type)]));
    const lengths = new Set(Object.values(read).map((data) => data.length));
    if (lengths.size !== 1) fail("events/shape", `the ${what} columns differ in length`);
    return [read, [...lengths][0]];
  };
  const [param, paramCount] = table(PARAM_COLUMNS, "param");
  const [note, noteCount] = table(NOTE_COLUMNS, "note");
  const time = (seconds, what) => {
    if (!(Number.isFinite(seconds) && seconds >= 0)) fail("events/range", `${what} is not a finite time from 0`);
  };
  const byId = new Map(info.map((entry) => [entry.id, entry]));
  const parameters = [];
  for (let i = 0; i < paramCount; i++) {
    const entry = byId.get(param.param_id[i]);
    if (!entry || (entry.flags & CLAP_PARAM_IS_READONLY) !== 0) fail("events/id", `param_id[${i}] ${param.param_id[i]} is not a writable parameter of the plugin`);
    const value = param.param_value[i];
    if (!(Number.isFinite(value) && value >= entry.min && value <= entry.max))
      fail("events/range", `param_value[${i}] ${value} is outside [${entry.min}, ${entry.max}]`);
    time(param.param_time[i], `param_time[${i}]`);
    const at = frame(param.param_time[i], false, sampleRate, frames);
    if (i > 0 && at < parameters[i - 1].time) fail("events/order", `param_time[${i}] is before row ${i - 1}`);
    parameters.push({ param_id: param.param_id[i], value, time: at });
  }
  const notes = [];
  const open = new Map();
  for (let j = 0; j < noteCount; j++) {
    const type = note.note_type[j];
    if (type !== CLAP_EVENT_NOTE_ON && type !== CLAP_EVENT_NOTE_OFF) fail("events/type", `note_type[${j}] is ${type}`);
    const [key, channel, id, port, velocity] = [note.note_key[j], note.note_channel[j], note.note_id[j], note.note_port_index[j], note.note_velocity[j]];
    if (!(key >= 0 && key <= 127 && channel >= 0 && channel <= 15 && id >= -1 && id <= 2147483647))
      fail("events/range", `note row ${j} has key ${key}, channel ${channel}, id ${id}`);
    if (!(port >= 0 && port < notePorts && port <= 32767)) fail("events/range", `note_port_index[${j}] ${port} is not a note port of the plugin`);
    if (!(Number.isFinite(velocity) && velocity >= 0 && velocity <= 1)) fail("events/range", `note_velocity[${j}] is ${velocity}`);
    time(note.note_time[j], `note_time[${j}]`);
    const at = frame(note.note_time[j], type === CLAP_EVENT_NOTE_OFF, sampleRate, frames);
    if (j > 0 && at < notes[j - 1].time) fail("events/order", `note_time[${j}] is before row ${j - 1}`);
    const sounding = `${port}/${channel}/${key}/${id}`;
    if (type === CLAP_EVENT_NOTE_ON) open.set(sounding, (open.get(sounding) ?? 0) + 1);
    else if (!open.get(sounding)) fail("events/pair", `note off in row ${j} has no note on before it`);
    else open.set(sounding, open.get(sounding) - 1);
    notes.push({ type, time: at, key, velocity, channel, port_index: port, note_id: id });
  }
  return { parameters, notes };
}

// Section 1, the plugin rows: `descriptors` = what the plugin's factory offers, [{clapId, version}]
export function checkPlugin(manifest, descriptors) {
  const found = descriptors.find(({ clapId }) => clapId === manifest.plugin.id);
  if (!found) fail("bundle/plugin", `the plugin is not ${manifest.plugin.id}`);
  if (!manifest.plugin.versions.includes(found.version))
    fail("bundle/plugin", `the plugin is version ${found.version}, the bundle takes ${manifest.plugin.versions.join(", ")}`);
  return found;
}
