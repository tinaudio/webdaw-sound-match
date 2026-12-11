// The WebGPU build's WASM kernels have no float64 and the event columns are float64: CPU runs use the plain WASM build.
import * as ortCpu from "../ort/ort.wasm.min.mjs";
import * as ortGpu from "../ort/ort.webgpu.min.mjs";
import { ContractError, audioData, checkEvents, checkFile, checkInputs, checkPlugin, parseManifest } from "../host.mjs";

// The v2 host run (contract Part I section 4): read the bundle, run its graphs
// in order, check the event columns the last one returns, hand them to the plugin. It knows no model.
// A run cannot be interrupted: the studio cancels by terminating this worker.

// ORT Web's own default. Up to 4 threads give the same bits; from 8 on the last bits differ.
// Without cross-origin isolation there is no SharedArrayBuffer and ORT runs one thread whatever this says.
const threads = (count) => { for (const ort of [ortCpu, ortGpu]) ort.env.wasm.numThreads = count; };
threads(Math.max(1, Math.min(4, Math.ceil((navigator.hardwareConcurrency ?? 1) / 2))));
for (const ort of [ortCpu, ortGpu]) ort.env.wasm.wasmPaths = new URL("../ort/", import.meta.url).href;
// ORT prints warnings as console.error, two "nodes were not assigned to the preferred execution providers" lines for
// every session: errors only, from the runtime and (ERROR_ONLY) from each session's own logger
for (const ort of [ortCpu, ortGpu]) ort.env.logLevel = "error";
const ERROR_ONLY = 3;
// The render stage (src/sound-match/BridgeRender.ts) is bundled with the app: the entry hands it over through `install`.
let renderer;
// the bundle this worker holds, by its directory's url: one at a time, so a second model costs its load time when it
// is chosen and no memory while it is not. Its files stay in the store below. A load that says `hold` keeps the
// bundles loaded before it: the studio never says it, the checks do, to measure what holding them all costs.
const bundles = new Map();
let bundle;
async function release() {
  for (const { graphs } of bundles.values()) {
    for (const graph of graphs) {
      for (const { runner } of Object.values(graph.sessions)) await runner.release().catch((error) => notice(`A session of ${graph.file} was not released (${reason(error)})`));
      graph.sessions = {};
      graph.bytes = undefined;
    }
  }
  bundles.clear();
  bundle = undefined;
}
const DEFAULT_ROOT = "../model/";
// the bridge exposes one note input port
const NOTE_PORTS = 1;
const TYPED = { float32: Float32Array, int64: BigInt64Array, float64: Float64Array };

const sha256 = async (bytes) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((v) => v.toString(16).padStart(2, "0")).join("");

// The bundle's files are kept in the origin private file system (OPFS), in sound-match/model under their manifest
// digests, so a new worker (a cancel ends this one) and a later page session read them from the browser instead of
// the network. The studio fills the same folder (SoundMatch.ts storeModel) without checking what it writes, and
// a write can be cut short, so a stored file is hashed again before every use: nothing is trusted for being there.
// A copy that differs is removed and the file downloaded; a failed read or write is said (`notice`) and the file
// comes from the network. Without OPFS (an insecure context) every load downloads.
const STORE = ["sound-match", "model"];
let notices = [];
const notice = (message) => {
  notices.push(message);
  console.warn(`[sound-match] ${message}`);
  postMessage({ type: "progress", phase: "init", message });
};
const reason = (error) => `${error?.name ?? "Error"}: ${error?.message ?? error}`;
async function folder(create) {
  let directory = await navigator.storage.getDirectory();
  for (const name of STORE) directory = await directory.getDirectoryHandle(name, { create });
  return directory;
}
const forget = async (entry) => (await folder(false)).removeEntry(entry.sha256).catch(() => {});
async function stored(entry) {
  let bytes;
  try {
    const handle = await (await folder(false)).getFileHandle(entry.sha256);
    postMessage({ type: "progress", phase: "init", message: `Reading ${entry.file} from this browser's storage…` });
    bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
  } catch (error) {
    // not stored yet
    if (error?.name !== "NotFoundError") notice(`The stored ${entry.file} cannot be read (${reason(error)}): downloading it`);
    return undefined;
  }
  try {
    await checkFile(entry, bytes, sha256);
    return bytes;
  } catch {
    notice(`The stored ${entry.file} does not match its digest: removed, downloading it`);
    await forget(entry);
    return undefined;
  }
}
async function keep(entry, bytes) {
  try {
    const handle = await (await folder(true)).getFileHandle(entry.sha256, { create: true });
    const access = await handle.createSyncAccessHandle();
    try {
      access.truncate(0);
      for (let at = 0; at < bytes.length;) {
        const written = access.write(bytes.subarray(at), { at });
        if (written === 0) throw new Error("the storage took no more bytes");
        at += written;
      }
      access.flush();
    } finally {
      access.close();
    }
  } catch (error) {
    notice(`${entry.file} was not stored in this browser (${reason(error)}): the next session downloads it again`);
    await forget(entry).catch(() => {});
  }
}

// A file beside the manifest. The server may redirect a large one to another origin, once or twice: the request is a
// CORS request without credentials, so the last answer needs access-control-allow-origin, and the body is read as a
// stream. `bytes` is the length the manifest gives, for a server that sends none. Never the HTTP cache: the manifest
// is read from the network every time, and a model file has its own store.
async function fetched(url, missing, bytes) {
  const name = url.pathname.split("/").at(-1);
  const controller = new AbortController();
  const idleTimeoutMs = 60000;
  const progressIntervalMs = 200;
  const bytesPerMiB = 1048576;
  let timer;
  const renew = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error(`Download stalled for ${idleTimeoutMs / 1000} seconds: ${name}. Retry on a stable connection.`)), idleTimeoutMs);
  };
  postMessage({ type: "progress", phase: "download", message: `Downloading ${name}…` });
  renew();
  try {
    const response = await fetch(url, { signal: controller.signal, mode: "cors", credentials: "omit", redirect: "follow", cache: "no-store" });
    // a dev server answers a missing file with its page
    if (response.status === 404 || (response.headers.get("content-type") ?? "").startsWith("text/html"))
      throw new ContractError(missing, `${name} is not beside the manifest`);
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
    const total = Number(response.headers.get("content-length")) || (bytes ?? 0);
    let received = 0, updated = -Infinity;
    const stream = response.body.pipeThrough(new TransformStream({
      transform(chunk, output) {
        received += chunk.byteLength;
        renew();
        if (performance.now() - updated >= progressIntervalMs || received === total) {
          updated = performance.now();
          postMessage({ type: "progress", phase: "download", fraction: total > 0 ? received / total : undefined, message: `Downloading ${name}: ${(received / bytesPerMiB).toFixed(1)} / ${total > 0 ? (total / bytesPerMiB).toFixed(1) : "unknown"} MiB` });
        }
        output.enqueue(chunk);
      },
    }));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    if (error instanceof ContractError) throw error;
    throw new Error(`Unable to download ${name}: ${error.message}`);
  } finally {
    clearTimeout(timer);
  }
}

const described = (metadata) => metadata.map(({ name, type, shape }) => ({ name, type, dims: shape }));

async function session(graph, provider) {
  const key = provider === "webgpu" && graph.device === "any" ? "webgpu" : "wasm";
  if (!graph.sessions[key]) {
    postMessage({ type: "progress", phase: "init", message: `Initializing ${graph.file} (${key})…` });
    const ort = key === "webgpu" ? ortGpu : ortCpu;
    try {
      graph.sessions[key] = { ort, runner: await ort.InferenceSession.create(graph.bytes, { executionProviders: [key], logSeverityLevel: ERROR_ONLY }) };
    } catch (error) {
      throw new ContractError("bundle/unsupported", `${graph.file} does not load on ${key}: ${error.message}`);
    }
  }
  return graph.sessions[key];
}

async function load(root) {
  const manifest = parseManifest(new TextDecoder().decode(await fetched(new URL("manifest.json", root), "bundle/manifest")));
  notices = [];
  const files = [];
  const read = async (entry) => {
    const kept = await stored(entry);
    files.push({ file: entry.file, bytes: entry.bytes, from: kept ? "storage" : "network" });
    if (kept) return kept;
    const bytes = await fetched(new URL(entry.file, root), "bundle/unavailable", entry.bytes);
    await checkFile(entry, bytes, sha256);
    await keep(entry, bytes);
    return bytes;
  };
  const graphs = [];
  for (const graph of manifest.graphs) graphs.push({ ...graph, bytes: await read(graph), sessions: {} });
  const state = await read(manifest.state);
  const shapes = [];
  for (const graph of graphs) {
    const { inputMetadata, outputMetadata } = (await session(graph, "wasm")).runner;
    shapes.push({ inputs: described(inputMetadata), outputs: described(outputMetadata) });
  }
  return { manifest, graphs, state, feeds: checkInputs(manifest, shapes), files, notices };
}

const numbers = (data) => (data instanceof BigInt64Array ? Array.from(data, Number) : Array.from(data));
// a tensor outside either runtime: each graph run wraps it for the build that runs it
const plain = (tensor) => ({ type: tensor.type, dims: [...tensor.dims], data: tensor.data });

async function run(input, { manifest, graphs, state, feeds }) {
  // renderSeed: only the checks send one (BridgeRender's `seed`); the studio sends none and the plugin reads the real clock
  const { module, sampleRate, frames, backend, renderSeed } = input;
  const startedAt = new Date().toISOString();
  const plugin = checkPlugin(manifest, await renderer.describe(module));
  const info = await renderer.reportAfterState({ module, clapId: plugin.clapId, state, sampleRate }).catch((error) => {
    throw renderer.rejectedState(error) ? new ContractError("state/failed", error.message) : error;
  });
  let env = {};
  for (const { name, kind, type, dims } of feeds) {
    const given = input.feeds[name];
    const data = kind === "audio" ? audioData(given, dims) : TYPED[type].from(given, type === "int64" ? BigInt : undefined);
    env[name] = { type, dims, data };
  }
  const started = performance.now();
  let last = env;
  for (const graph of graphs) {
    const { ort, runner } = await session(graph, backend);
    postMessage({ type: "progress", phase: "run", message: `Running ${graph.file}` });
    last = Object.fromEntries(runner.inputNames.map((name) => [name, env[name]]));
    try {
      const feeds = Object.fromEntries(Object.entries(last).map(([name, { type, dims, data }]) => [name, new ort.Tensor(type, data, dims)]));
      env = Object.fromEntries(Object.entries(await runner.run(feeds)).map(([name, tensor]) => [name, plain(tensor)]));
    } catch (error) {
      throw new ContractError("run/failed", `${graph.file}: ${error.message}`);
    }
  }
  const inferenceMs = performance.now() - started;
  const outputs = Object.fromEntries(Object.entries(env).map(([name, { type, dims, data }]) => [name, { type, dims, data: numbers(data) }]));
  const events = checkEvents(outputs, info, NOTE_PORTS, sampleRate, frames);
  postMessage({ type: "progress", phase: "render", message: "Rendering the prediction" });
  const audio = await renderer.render({ module, clapId: plugin.clapId, baseState: state, events, sampleRate, frames, seed: renderSeed });
  return {
    startedAt,
    backend,
    renderSeed: renderSeed ?? null,
    inferenceMs,
    // what the last graph was fed, for parity checks: the host itself reads none of it
    lastInputs: Object.fromEntries(Object.entries(last).map(([name, tensor]) => [name, numbers(tensor.data)])),
    outputs: Object.fromEntries(Object.entries(outputs).map(([name, { data }]) => [name, data])),
    events,
    state: audio.state,
    audio: [Array.from(audio.left), Array.from(audio.right)],
    plugin,
    pluginParameters: audio.params.length,
    sampleRate,
    frames,
    runId: crypto.randomUUID(),
    completedAt: new Date().toISOString(),
  };
}

// The entry installs the render stage and gets the message handler back
export const install = (stage) => {
  renderer = stage;
  return onMessage;
};

const onMessage = async ({ data }) => {
  try {
    if (data.type === "load") {
      // before the first session: ORT sizes its thread pool once
      if (data.threads !== undefined) {
        if (!Number.isInteger(data.threads) || data.threads < 1) throw new Error("invalid thread count");
        threads(data.threads);
      }
      const root = new URL(data.root ?? DEFAULT_ROOT, import.meta.url);
      if (!data.hold) await release();
      bundle = bundles.get(root.href) ?? await load(root);
      bundles.set(root.href, bundle);
      // files: where each bundle file came from; notices: what the store could not do
      postMessage({ type: "ready", manifest: bundle.manifest, feeds: bundle.feeds, files: bundle.files, notices: bundle.notices });
    } else if (data.type === "run" && bundle) {
      // a run that names no bundle takes the last one loaded
      const named = data.root === undefined ? bundle : bundles.get(new URL(data.root, import.meta.url).href);
      if (!named) throw new Error(`no bundle is loaded from ${data.root}`);
      postMessage({ type: "complete", record: await run(data, named) });
    } else {
      throw new Error("model is not ready");
    }
  } catch (error) {
    postMessage({ type: "error", code: error instanceof ContractError ? error.code : null, message: error.message });
  }
};
