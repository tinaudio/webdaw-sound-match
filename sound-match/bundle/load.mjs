#!/usr/bin/env node
// The published bundle through the v2 host under Node: the worker's `load` (fetch, length and digest of every file,
// a session per graph, the input checks of contract section 2) must answer `ready` with the pinned manifest.
// One thread: with more, ORT Web fetches its own files from file: urls, which Node's fetch refuses. No plugin and
// no graph run: that is `run`, which needs the render stage.
//   node load.mjs [<bundle directory>]   default: fetch.mjs's
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fetchBundle, pin, verify } from "./fetch.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const directory = process.argv[2] ?? fetchBundle();
verify(directory);

const server = createServer((request, response) => {
  const file = join(directory, decodeURIComponent(new URL(request.url, "http://localhost").pathname).replace(/^\/+/, ""));
  if (!file.startsWith(directory) || !existsSync(file) || !statSync(file).isFile()) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(file).size });
  createReadStream(file).pipe(response);
}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));

const reply = new Promise((resolve) => {
  globalThis.postMessage = (message) => {
    if (message.type === "progress") { if (!/: \d/.test(message.message)) console.error(message.message); } else resolve(message);
  };
});
const worker = await import(pathToFileURL(join(here, "../../packages/app/studio/public/sound-match/host/worker.mjs")).href);
const started = performance.now();
// no render stage: `load` does not reach it
await worker.install(undefined)({ data: { type: "load", root: `http://127.0.0.1:${server.address().port}/`, threads: 1 } });
const message = await reply;
server.close();
if (message.type !== "ready") {
  console.error(`load failed: ${message.code ?? ""} ${message.message}`);
  process.exit(1);
}
const loaded = createHash("sha256").update(JSON.stringify(message.manifest)).digest("hex");
const expected = createHash("sha256").update(JSON.stringify(JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8")))).digest("hex");
if (loaded !== expected) {
  console.error("the host's manifest is not the bundle's");
  process.exit(1);
}
console.log(JSON.stringify({
  ready: true, tag: pin.tag, manifestSha256: pin.manifestSha256, seconds: Math.round((performance.now() - started) / 100) / 10,
  graphs: message.manifest.graphs.map((graph) => graph.file), feeds: message.feeds.map((feed) => `${feed.name}:${feed.type}[${feed.dims}]`),
}, null, 1));
process.exit(0);
