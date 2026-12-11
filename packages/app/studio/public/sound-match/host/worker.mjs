// Two builds of onnxruntime-web 1.29.0. The WebGPU build's WASM kernels have no float64 (no Cast to or from it, no
// arithmetic), and the event columns are float64, so every CPU run uses the plain WASM build, which has every type.
import * as ortCpu from "../ort/ort.wasm.min.mjs";
import * as ortGpu from "../ort/ort.webgpu.min.mjs";
import { ContractError, audioData, checkEvents, checkFile, checkInputs, checkPlugin, parseManifest } from "../host.mjs";

// The v2 host run (design: docs/design/onnx-inference.md in the design repository, Part I section 4): read the bundle, run
// its graphs in order, check the event columns the last one returns, hand them to the plugin. It knows no model.
// A run cannot be interrupted: the studio cancels by terminating this worker.

// ORT Web's own default. Measured in Chromium 153: 1, 2 and 4 threads give the same bits; from 8 on the last bits differ.
// Without cross-origin isolation there is no SharedArrayBuffer and ORT runs one thread whatever this says.
const threads = (count) => { for (const ort of [ortCpu, ortGpu]) ort.env.wasm.numThreads = count; };
threads(Math.max(1, Math.min(4, Math.ceil((navigator.hardwareConcurrency ?? 1) / 2))));
for (const ort of [ortCpu, ortGpu]) ort.env.wasm.wasmPaths = new URL("../ort/", import.meta.url).href;
// The render stage (src/sound-match/BridgeRender.ts): the plugin hosted by openDAW's bridge. It is TypeScript bundled
// with the app, so the worker's entry (src/sound-match/worker.ts) hands it over through `install`.
let renderer;
let bundle;
// the bridge exposes one note input port
const NOTE_PORTS = 1;
const TYPED = { float32: Float32Array, int64: BigInt64Array, float64: Float64Array };

const sha256 = async (bytes) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((v) => v.toString(16).padStart(2, "0")).join("");

async function fetched(url, missing) {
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
  postMessage({ type: "progress", message: `Downloading ${name}…` });
  renew();
  try {
    const response = await fetch(url, { signal: controller.signal });
    // a dev server answers a missing file with its page
    if (response.status === 404 || (response.headers.get("content-type") ?? "").startsWith("text/html"))
      throw new ContractError(missing, `${name} is not beside the manifest`);
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
    const total = Number(response.headers.get("content-length"));
    let received = 0, updated = -Infinity;
    const stream = response.body.pipeThrough(new TransformStream({
      transform(chunk, output) {
        received += chunk.byteLength;
        renew();
        if (performance.now() - updated >= progressIntervalMs || received === total) {
          updated = performance.now();
          postMessage({ type: "progress", message: `Downloading ${name}: ${(received / bytesPerMiB).toFixed(1)} / ${total > 0 ? (total / bytesPerMiB).toFixed(1) : "unknown"} MiB` });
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
    postMessage({ type: "progress", message: `Initializing ${graph.file} (${key})…` });
    const ort = key === "webgpu" ? ortGpu : ortCpu;
    try {
      graph.sessions[key] = { ort, runner: await ort.InferenceSession.create(graph.bytes, { executionProviders: [key] }) };
    } catch (error) {
      throw new ContractError("bundle/unsupported", `${graph.file} does not load on ${key}: ${error.message}`);
    }
  }
  return graph.sessions[key];
}

async function load(root) {
  const manifest = parseManifest(new TextDecoder().decode(await fetched(new URL("manifest.json", root), "bundle/manifest")));
  const read = async (entry) => {
    const bytes = await fetched(new URL(entry.file, root), "bundle/unavailable");
    await checkFile(entry, bytes, sha256);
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
  return { manifest, graphs, state, feeds: checkInputs(manifest, shapes) };
}

const numbers = (data) => (data instanceof BigInt64Array ? Array.from(data, Number) : Array.from(data));
// a tensor outside either runtime: each graph run wraps it for the build that runs it
const plain = (tensor) => ({ type: tensor.type, dims: [...tensor.dims], data: tensor.data });

async function run(input) {
  const { manifest, graphs, state, feeds } = bundle;
  const { module, sampleRate, frames, backend } = input;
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
    postMessage({ type: "progress", message: `Running ${graph.file}` });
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
  postMessage({ type: "progress", message: "Rendering the prediction" });
  const audio = await renderer.render({ module, clapId: plugin.clapId, baseState: state, events, sampleRate, frames });
  return {
    startedAt,
    backend,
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
      bundle = await load(new URL(data.root ?? "../model/", import.meta.url));
      postMessage({ type: "ready", manifest: bundle.manifest, feeds: bundle.feeds });
    } else if (data.type === "run" && bundle) {
      postMessage({ type: "complete", record: await run(data) });
    } else {
      throw new Error("model is not ready");
    }
  } catch (error) {
    postMessage({ type: "error", code: error instanceof ContractError ? error.code : null, message: error.message });
  }
};
