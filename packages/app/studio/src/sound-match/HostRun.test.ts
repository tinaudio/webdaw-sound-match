import {describe, expect, it} from "vitest"
import {createReadStream, existsSync, readFileSync, statSync} from "node:fs"
import {createServer, Server} from "node:http"
import {join, normalize} from "node:path"
import {fileURLToPath, pathToFileURL} from "node:url"
import {isDefined, isNull, Nullable, Procedure} from "@opendaw/lib-std"
import {BridgeRender} from "./BridgeRender"

// The host run on a bundle that is not Surge's, under Node: every sound declared in sound-match/reed/samples.json
// goes through public/sound-match/host/worker.mjs, which runs the Reed bundle's graph under onnxruntime-web, checks
// the events and renders them with the Reed plugin through BridgeRender. The worker, the runtime and the bridge are
// the studio's; the synth and its bundle are made up. Each run is judged against the same arithmetic in JavaScript
// (sound-match/reed/judge.mjs).
//   npx vitest run --config vitest.config.ts src/sound-match/HostRun.test.ts

type Sample = { name: string, sound: { kind: string, hz?: number, gain?: number, seed?: number }, values?: Record<string, number> }
type Declaration = {
    synth: { clip: { sampleRate: number, frames: number } }, thresholds: Record<string, unknown>, samples: ReadonlyArray<Sample>
}
type Feed = { name: string, kind: "audio" | "noise" | "value", type: string, dims: ReadonlyArray<number>, sampleRate?: number, default?: number }
type HostRecord = {
    backend: string, outputs: Record<string, ReadonlyArray<number>>, events: BridgeRender.Events, state: Uint8Array,
    audio: [ReadonlyArray<number>, ReadonlyArray<number>], plugin: { clapId: string, version?: string },
    sampleRate: number, frames: number
}
type Reply =
    | { type: "progress", message: string }
    | { type: "ready", manifest: unknown, feeds: ReadonlyArray<Feed> }
    | { type: "complete", record: HostRecord }
    | { type: "error", code: Nullable<string>, message: string }
type Answer = Exclude<Reply, { type: "progress" }>
type WorkerModule = { install: (stage: typeof BridgeRender) => (message: { data: Record<string, unknown> }) => Promise<void> }
type Run = {
    fed: Float32Array, values: Record<string, number>, columns: Record<string, ReadonlyArray<number>>, events: BridgeRender.Events,
    state: Uint8Array, audio: [Float32Array, Float32Array], sampleRate: number, frames: number, backend: string,
    plugin: { clapId: string, version?: string }
}
type Verdict = { pass: boolean, checks: ReadonlyArray<{ name: string, value: unknown, threshold: string, pass: boolean }> }
type Judge = {
    sound: (sound: Sample["sound"], sampleRate: number, frames: number) => Float32Array
    judge: (sample: Sample, thresholds: Record<string, unknown>, run: Run, baseState: Uint8Array) => Verdict
}

const here = fileURLToPath(new URL(".", import.meta.url))
const site = join(here, "../../public/sound-match")
const reed = join(here, "../../../../../sound-match/reed")
const declaration: Declaration = JSON.parse(readFileSync(join(reed, "samples.json"), "utf8"))

// the bundle directory over loopback HTTP: the worker fetches its files, as it does in the studio
const serve = (directory: string): Promise<{ server: Server, root: string }> => new Promise(resolve => {
    const server = createServer((request, response) => {
        const path = join(directory, normalize(request.url ?? "/"))
        if (!path.startsWith(directory) || !existsSync(path) || !statSync(path).isFile()) {
            response.writeHead(404).end()
            return
        }
        response.writeHead(200, {"content-length": statSync(path).size, "content-type": "application/octet-stream"})
        createReadStream(path).pipe(response)
    })
    server.listen(0, "127.0.0.1", () => {
        const address = server.address()
        if (isNull(address) || typeof address === "string") {throw new Error("no port")}
        resolve({server, root: `http://127.0.0.1:${address.port}/`})
    })
})

describe("the host run on the Reed bundle and the Reed plugin, under Node", () => {
    it("runs every declared sound through the worker; each passes every threshold declared for it", async () => {
        const answers: Array<Answer> = []
        const waiting: Array<Procedure<Answer>> = []
        // the worker posts to its global scope: a Web Worker's postMessage, here a collector
        Object.defineProperty(globalThis, "postMessage", {
            configurable: true,
            value: (reply: Reply) => {
                if (reply.type === "progress") {return}
                const next = waiting.shift()
                if (isDefined(next)) {next(reply)} else {answers.push(reply)}
            }
        })
        const answer = (): Promise<Answer> => new Promise(resolve => {
            const ready = answers.shift()
            if (isDefined(ready)) {resolve(ready)} else {waiting.push(resolve)}
        })
        // what src/sound-match/worker.ts does in the studio: load the stage module by url, hand it the render stage
        const worker: WorkerModule = await import(/* @vite-ignore */ pathToFileURL(join(site, "host/worker.mjs")).href)
        const {sound, judge}: Judge = await import(/* @vite-ignore */ pathToFileURL(join(reed, "judge.mjs")).href)
        const handle = worker.install(BridgeRender)
        const {server, root} = await serve(join(reed, "bundle"))
        const module = new Uint8Array(readFileSync(join(reed, "reed.wasm")))
        const baseState = new Uint8Array(readFileSync(join(reed, "bundle/state.bin")))
        const {sampleRate, frames} = declaration.synth.clip
        await handle({data: {type: "load", root, threads: 1}})
        const loaded = await answer()
        if (loaded.type !== "ready") {throw new Error(`load answered ${JSON.stringify(loaded)}`)}
        const target = loaded.feeds.find(feed => feed.kind === "audio")
        if (!isDefined(target) || !isDefined(target.sampleRate)) {throw new Error("the bundle declares no audio input")}
        const failures: Array<string> = []
        for (const sample of declaration.samples) {
            const fed = sound(sample.sound, target.sampleRate, target.dims[2])
            const values = Object.fromEntries(loaded.feeds.filter(feed => feed.kind === "value")
                .map(feed => [feed.name, sample.values?.[feed.name] ?? feed.default ?? 0]))
            const feeds = Object.fromEntries(loaded.feeds.map(feed => [feed.name, feed.kind === "audio" ? [fed] : [values[feed.name]]]))
            await handle({data: {type: "run", root, feeds, module, sampleRate, frames, backend: "wasm"}})
            const reply = await answer()
            if (reply.type !== "complete") {
                failures.push(`${sample.name}: ${JSON.stringify(reply)}`)
                continue
            }
            const {record} = reply
            const run: Run = {
                fed, values, columns: record.outputs, events: record.events, state: record.state,
                audio: [Float32Array.from(record.audio[0]), Float32Array.from(record.audio[1])],
                sampleRate: record.sampleRate, frames: record.frames, backend: record.backend, plugin: record.plugin
            }
            const verdict = judge(sample, declaration.thresholds, run, baseState)
            verdict.checks.filter(check => !check.pass)
                .forEach(check => failures.push(`${sample.name}: ${check.name} is ${check.value}, declared ${check.threshold}`))
        }
        server.close()
        expect(failures).toEqual([])
    }, 300_000)
})
