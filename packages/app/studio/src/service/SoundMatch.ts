import {asInstanceOf, Exec, isDefined, isInstanceOf, isNotNull, Option, panic, Procedure, Provider, Strings, Terminable, Terminator, tryCatch, UUID} from "@opendaw/lib-std"
import {BoxEditing, EditingCheckpoint} from "@opendaw/lib-box"
import {WclapInstrumentBox} from "@opendaw/studio-boxes"
import {InstrumentFactories, ProjectQueries, WclapInstrumentBoxAdapter} from "@opendaw/studio-adapters"
import {Project, WclapBundles, WclapStorage} from "@opendaw/studio-core"

// Runs a v2 inference bundle against the bundled Surge XT WCLAP.
// The worker runs the bundle's graphs and renders the events they return with the plugin on the track.
// Nothing here names a model input.
export namespace SoundMatch {
    // the id surge-xt-webclap/port/dsp_main.cpp declares: this pinned 1.3.4 build, not any Surge XT
    export const ClapId = "com.tinaudio.surge-xt-134"
    export const PluginName = "Surge XT 1.3.4 (Sound Match)"

    // the bundle's output as the worker checked it: two lists of CLAP events, times in frames of the render
    export type ParameterEvent = { param_id: number, value: number, time: number }
    export type NoteEvent = {
        type: number, time: number, key: number, channel: number, port_index: number, note_id: number, velocity: number
    }
    export type Events = { parameters: ReadonlyArray<ParameterEvent>, notes: ReadonlyArray<NoteEvent> }
    // clap/events.h
    export const NoteOn = 0
    export const NoteOff = 1
    export type Backend = "auto" | "wasm" | "webgpu"
    // One row of the bundle's manifest `inputs`
    export type Input = { name: string, kind: "audio" | "noise" | "value", sampleRate?: number, default?: number }
    // The manifest row with the type and shape its graph input has
    export type Feed = Input & { type: "float32" | "int64", dims: ReadonlyArray<number> }
    export type Settings = {
        // the sound every audio input is fed unless `audio` names another for it
        sound: ArrayBuffer
        // an encoded file per audio input, by input name
        audio: Readonly<Record<string, ArrayBuffer>>
        // a value per value input, by input name; the others take the bundle's default
        values: Readonly<Record<string, number>>
        // the seed of every noise input
        seed: number
        backend: Backend
        // ORT's WASM thread count; a match that names another count than the loaded model's loads it again
        threads?: number
    }
    // a reference sound as read from its file: `note` says what of it the model will not hear
    export type Sound = { bytes: ArrayBuffer, seconds: number, note: string }
    // a failure the worker named by its contract code (public/sound-match/host.mjs)
    export class MatchError extends Error {
        constructor(readonly code: string, message: string) {super(message)}
    }
    export type Result = {
        // shown and tested, never written: the predictions reach the device inside `state`
        events: Events
        // the predicted patch as the plugin's own CLAP state, saved in the worker after it applied the two lists
        state: Int8Array
        sampleRate: number
        backend: string
        seconds: number
        audition: Audition
    }
    // What a match can be compared by ear with: the worker's render of the prediction and the clip the model heard
    // of the reference (none when the bundle takes no sound), both at `sampleRate`
    export type Audition = {
        match: ReadonlyArray<Float32Array>, reference: Option<ReadonlyArray<Float32Array>>, sampleRate: number
    }
    // `fraction` (0 to 1) is given where the end is known: a download, or a run whose settings have run before
    export type Progress = { message: string, fraction?: number }
    export type Applied = { device: WclapInstrumentBox, loadSeconds: number }
    // generous: a second instance compiles nothing and is ready in under a second
    export const ReadyTimeoutMs = 30_000
    // the bridge's status message when clap.state load returns false (wclap-bridge.ts #loadState)
    const RejectedState = "rejected its saved state"
    type FileEntry = { file: string, sha256: string, bytes: number }
    type Manifest = { inputs: ReadonlyArray<Input>, graphs: ReadonlyArray<FileEntry>, state: FileEntry }
    type Stage = { phase?: "download" | "init" | "run" | "render", message: string, fraction?: number }
    type Loaded = { manifest: Manifest, feeds: ReadonlyArray<Feed> }
    type Reply =
        | { type: "ready", manifest: Manifest, feeds: ReadonlyArray<Feed> }
        | ({ type: "progress" } & Stage)
        | { type: "error", code: string | null, message: string }
        | { type: "complete", record: MatchRecord }
    type MatchRecord = {
        backend: string, state: Uint8Array, sampleRate: number, events: Events, audio: ReadonlyArray<ReadonlyArray<number>>
    }
    type Helpers = {
        decodeAudio: (buffer: ArrayBuffer, sampleRate: number, frames: number) => Promise<Array<Float32Array>>
        gaussianNoise: (seed: number, length: number) => Float32Array
    }

    // host policy: the clip the prediction is rendered to
    export const SampleRate = 44100
    export const Frames = 176400
    const Root = `${location.origin}/sound-match`
    const ModuleFile = "module.wasm"
    // synth.tinaudio.com's default
    export const DefaultSeed = 17

    // The public demo's run: one sound for every audio input, the bundle's defaults, seed 17
    export const demoSettings = (sound: ArrayBuffer): Settings =>
        ({sound, audio: {}, values: {}, seed: DefaultSeed, backend: "auto"})
    // ORT Web's own default, the count public/sound-match/host/worker.mjs starts with
    export const DefaultThreads = Math.max(1, Math.min(4, Math.ceil((navigator.hardwareConcurrency ?? 1) / 2)))
    export const MaxThreads = 16
    // decodeAudioData holds the file and its decoded samples at once
    export const MaxSoundBytes = 512 * 1024 * 1024
    // a download outlives the match that started it: whoever asks while it runs joins it and hears its progress
    type Download<T> = { result: Promise<T>, listeners: Set<Procedure<Progress>> }
    const session: {
        worker?: Worker, manifest?: Promise<Loaded>, threads?: number, plugin?: Download<string>, model?: Download<void>,
        queue: Promise<unknown>, pending: Set<Procedure<unknown>>
    } = {queue: Promise.resolve(), pending: new Set()}

    // EngineHost.onWorkerDeath: the worker is gone, every waiting call is rejected, the next match builds a new one
    const onWorkerDeath = (worker: Worker, reason: string): void => {
        if (session.worker !== worker) {return}
        worker.terminate()
        session.worker = undefined
        session.manifest = undefined
        const pending = Array.from(session.pending)
        session.pending.clear()
        pending.forEach(reject => reject(new Error(reason)))
    }

    // EngineHost.enqueue: one match at a time, the next starts when this one has settled either way
    const enqueue = <T>(work: Provider<Promise<T>>): Promise<T> => {
        const result = session.queue.then(work)
        session.queue = result.catch(() => {})
        return result
    }

    const fetchBytes = async (path: string): Promise<ArrayBuffer> => {
        const response = await fetch(`${Root}/${path}`)
        if (!response.ok) {throw new Error(`HTTP ${response.status}: ${path}`)}
        return response.arrayBuffer()
    }

    const megabytes = (bytes: number): string => `${Math.round(bytes / (1024 * 1024))} MB`

    // fetchBytes for a large file: `size` is used where the server sends no length
    const download = async (path: string, size: number, progress: Procedure<Progress>): Promise<ArrayBuffer> => {
        const name = path.substring(path.lastIndexOf("/") + 1)
        const response = await fetch(`${Root}/${path}`)
        const page = (response.headers.get("content-type") ?? "").startsWith("text/html")
        if (!response.ok || page || !isNotNull(response.body)) {throw new Error(`HTTP ${response.status}: ${path}`)}
        const total = Number(response.headers.get("content-length") ?? 0) || size
        const state = {received: 0, reported: -Infinity}
        const counted = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
            transform: (chunk, output) => {
                state.received += chunk.byteLength
                if (performance.now() - state.reported >= 100 || state.received === total) {
                    state.reported = performance.now()
                    progress({
                        message: `Downloading ${name}: ${megabytes(state.received)}${total > 0 ? ` of ${megabytes(total)}` : ""}`,
                        fraction: total > 0 ? Math.min(state.received / total, 1) : undefined
                    })
                }
                output.enqueue(chunk)
            }
        }))
        return new Response(counted).arrayBuffer()
    }

    const shared = <T>(running: Download<T> | undefined, progress: Procedure<Progress>, clear: Exec,
                       start: (report: Procedure<Progress>) => Promise<T>): Download<T> => {
        if (isDefined(running)) {
            running.listeners.add(progress)
            return running
        }
        const listeners = new Set([progress])
        return {listeners, result: start(update => listeners.forEach(listener => listener(update))).finally(clear)}
    }

    const PluginDigest = "plugin-ui/surge-xt-1.3.4.wclap.json"
    const field = (source: unknown, key: string): string => {
        const value: unknown = typeof source === "object" && isNotNull(source) ? Reflect.get(source, key) : undefined
        return typeof value === "string" ? value : panic(`${PluginDigest} has no ${key}`)
    }

    // What surge-xt-webclap/build.sh wrote next to the bundle. A missing file is a 404 or the dev server's SPA page.
    const pluginDigest = async (): Promise<{ file: string, sha256: string, bytes: number, clapId: string, version: string }> => {
        const response = await fetch(`${Root}/${PluginDigest}`)
        const missing = response.status === 404 || (response.headers.get("content-type") ?? "").startsWith("text/html")
        if (missing) {return panic("the Surge XT 1.3.4 bundle is not built (surge-xt-webclap/build.sh)")}
        if (!response.ok) {return panic(`HTTP ${response.status}: ${PluginDigest}`)}
        const digest: unknown = await response.json()
        return {
            file: field(digest, "file"), sha256: field(digest, "sha256"), clapId: field(digest, "clapId"),
            version: field(digest, "version"), bytes: Number(Reflect.get(Object(digest), "bytes") ?? 0) || 0
        }
    }

    const hex = (bytes: Uint8Array): string => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")

    // WclapStorage's url of an archive (UUID.sha256): its SHA-256's first 16 bytes with the UUID version and variant bits
    const storageUrl = (sha256: string): string => {
        const bytes = Uint8Array.from({length: 16}, (_, index) => parseInt(sha256.substring(index * 2, index * 2 + 2), 16))
        bytes[6] = (bytes[6] & 0x0f) | 0x40
        bytes[8] = (bytes[8] & 0x3f) | 0x80
        return WclapStorage.urlOf(UUID.toString(bytes))
    }

    const downloadPlugin = async (progress: Procedure<Progress>): Promise<string> => {
        const {file, sha256, bytes, clapId} = await pluginDigest()
        if (clapId !== ClapId) {return panic(`the bundle holds ${clapId}, not ${ClapId}: rebuild it (surge-xt-webclap/build.sh)`)}
        const known = storageUrl(sha256)
        if (await WclapStorage.exists(WclapStorage.idOf(known))) {return known}
        const archive = await download(`plugin-ui/${file}`, bytes, progress)
        if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", archive))) !== sha256) {return panic(`${file} does not match its digest`)}
        const url = await WclapStorage.store(archive)
        await WclapBundles.register(url, archive)
        return url
    }

    // The bundle is downloaded once per browser profile: its digest names the stored copy. Callers while one download
    // runs share it.
    export const storePlugin = (progress: Procedure<Progress>): Promise<string> => {
        session.plugin = shared(session.plugin, progress, () => {session.plugin = undefined}, downloadPlugin)
        return session.plugin.result
    }

    const manifest = async (): Promise<Manifest> => {
        const response = await fetch(`${Root}/model/manifest.json`)
        if (!response.ok) {return panic(`HTTP ${response.status}: model manifest`)}
        return response.json()
    }

    // public/sound-match/host/worker.mjs reads the model's files from this cache, by their manifest digests
    const ModelCache = "sound-match-model"
    const downloadModel = async (progress: Procedure<Progress>): Promise<void> => {
        const {graphs, state} = await manifest()
        const files = [...graphs, state]
        const cache = await caches.open(ModelCache)
        const urlOf = ({sha256}: FileEntry): string => `${Root}/cache/${sha256}`
        for (const entry of files) {
            if (isDefined(await cache.match(urlOf(entry)))) {continue}
            // unchecked here: the worker checks every file against its digest and drops a copy that differs
            await cache.put(urlOf(entry), new Response(await download(`model/${entry.file}`, entry.bytes, progress)))
        }
        const current = new Set(files.map(urlOf))
        for (const {url} of await cache.keys()) {if (!current.has(url)) {await cache.delete(url)}}
    }

    // The model's files, downloaded once per browser profile into the cache the worker loads from. It runs outside
    // the worker, so a cancelled match (which ends the worker) neither stops a download nor loses a finished one.
    // Whatever fails here is left to the worker, which downloads for itself and names the failure by the contract.
    const storeModel = (progress: Procedure<Progress>): Promise<void> => {
        if (!("caches" in globalThis)) {return Promise.resolve()}
        session.model = shared(session.model, progress, () => {session.model = undefined}, downloadModel)
        return session.model.result.catch(() => {})
    }

    // The inputs the bundle declares, read from its manifest without loading the model
    export const bundleInputs = async (): Promise<ReadonlyArray<Input>> => (await manifest()).inputs

    // The bundle's state file: the plugin state a device starts from, which the plugin itself parses
    export const basePreset = async (): Promise<Int8Array> =>
        new Int8Array(await fetchBytes(`model/${(await manifest()).state.file}`))

    // The bundle this browser stored before, with the base preset: what a device needs to hold the plugin without a download
    const storedPlugin = async (): Promise<Option<{ url: string, preset: Int8Array }>> => {
        const url = storageUrl((await pluginDigest()).sha256)
        if (!await WclapStorage.exists(WclapStorage.idOf(url))) {return Option.None}
        return Option.wrap({url, preset: await basePreset()})
    }

    type StartHost = { newProject: Provider<Promise<void>>, projectProfileService: { getValue: Provider<Option<{ project: Project }>> } }

    // The start page: a new project that holds one WebCLAP instrument. The 263 MB plugin is never fetched here. A
    // browser that stored it before gets it selected at once; any other gets the device's Load button.
    export const startProject = async (host: StartHost): Promise<void> => {
        const stored = await storedPlugin().catch(() => Option.None)
        await host.newProject()
        const profile = host.projectProfileService.getValue()
        if (profile.isEmpty()) {return}
        const {editing, api} = profile.unwrap("profile").project
        editing.modify(() => {
            const device = asInstanceOf(api.createInstrument(InstrumentFactories.Wclap).instrumentBox, WclapInstrumentBox)
            stored.ifSome(({url, preset}) => {
                device.url.setValue(url)
                device.clapId.setValue(ClapId)
                device.pluginState.setValue(preset)
                device.label.setValue(PluginName)
            })
        }, false)
        // the start state is nothing to undo and nothing to save
        if (isInstanceOf(editing, BoxEditing)) {editing.clear()}
    }

    const helpers = async (): Promise<Helpers> => {
        const audio = await import(/* @vite-ignore */ `${Root}/host/audio.mjs`)
        const noise = await import(/* @vite-ignore */ `${Root}/noise.mjs`)
        return {decodeAudio: audio.decodeAudio, gaussianNoise: noise.gaussianNoise}
    }

    const exchange = <T>(worker: Worker, message: unknown, transfer: Array<Transferable>,
                         progress: Procedure<Stage>, done: (reply: Reply) => T | undefined): Promise<T> =>
        new Promise<T>((resolve, reject) => {
            const settle = (): void => {
                worker.removeEventListener("message", listener)
                session.pending.delete(died)
            }
            const died = (error: unknown): void => {
                settle()
                reject(error)
            }
            const listener = ({data}: MessageEvent<Reply>): void => {
                if (data.type === "progress") {return progress(data)}
                if (data.type === "error") {
                    return died(typeof data.code === "string" ? new MatchError(data.code, data.message) : new Error(data.message))
                }
                const result = done(data)
                if (!isDefined(result)) {return}
                settle()
                resolve(result)
            }
            session.pending.add(died)
            worker.addEventListener("message", listener)
            worker.postMessage(message, transfer)
        })

    const create = (): Worker => {
        // bundled with the app: its render stage imports openDAW's bridge
        const worker = new Worker(new URL("../sound-match/worker.ts", import.meta.url), {type: "module"})
        worker.addEventListener("error", (event: ErrorEvent) => {
            // handled here: unprevented, it reaches the studio's ErrorHandler, whose fatal dialog stops the app
            event.preventDefault()
            onWorkerDeath(worker, `Inference worker crashed: ${event.message}`)
        })
        worker.addEventListener("messageerror", () => onWorkerDeath(worker, "Inference worker sent an undeserialisable message"))
        return worker
    }

    const load = (progress: Procedure<Stage>, threads: number): { worker: Worker, manifest: Promise<Loaded> } => {
        // ORT sizes its thread pool once per worker
        if (isDefined(session.worker) && session.threads !== threads) {onWorkerDeath(session.worker, "thread count changed")}
        const worker = session.worker ?? create()
        session.worker = worker
        session.threads = threads
        if (!isDefined(session.manifest)) {
            const manifest = exchange(worker, {type: "load", threads}, [], progress,
                reply => reply.type === "ready" ? {manifest: reply.manifest, feeds: reply.feeds} : undefined)
            session.manifest = manifest
            // a failed load can leave ORT's runtime half-built in the worker: the next match starts a new one
            manifest.catch(reason => onWorkerDeath(worker, String(reason)))
        }
        return {worker, manifest: session.manifest}
    }

    // NeuralDemux's session load: what cannot be stopped is left to finish, the caller stops waiting for it
    const aborted = (signal: AbortSignal): Promise<never> => new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {once: true}))

    export const hasWebGpu = async (): Promise<boolean> => {
        const gpu: unknown = Reflect.get(navigator, "gpu")
        if (typeof gpu !== "object" || gpu === null) {return false}
        const request: unknown = Reflect.get(gpu, "requestAdapter")
        if (typeof request !== "function") {return false}
        return isDefined(await request.call(gpu).catch(() => undefined))
    }

    // The module of the bundle the device runs. The digest file describes the bundle built here, so a device on
    // another stored bundle is refused; the worker checks the module's descriptor against the model bundle.
    const moduleOf = async (url: string): Promise<Uint8Array> => {
        const {sha256, clapId} = await pluginDigest()
        if (clapId !== ClapId) {return panic(`the bundle holds ${clapId}, not ${ClapId}: rebuild it (surge-xt-webclap/build.sh)`)}
        if (storageUrl(sha256) !== url) {
            return panic(`the device does not run the built ${PluginName} bundle: load the plugin again`)
        }
        const file = WclapBundles.file(await WclapBundles.fetch(url), ModuleFile)
        return isDefined(file) ? file.bytes : panic(`the plugin bundle has no ${ModuleFile}`)
    }

    const sounds = new WeakMap<File, Promise<Sound>>()
    const decodeSound = async (file: File): Promise<Sound> => {
        if (file.size === 0) {return panic(`${file.name} is empty.`)}
        if (file.size > MaxSoundBytes) {
            return panic(`${file.name} is ${megabytes(file.size)}: the largest sound that can be matched is ${megabytes(MaxSoundBytes)}.`)
        }
        const bytes = await file.arrayBuffer().catch(() => panic(`Could not read ${file.name}.`))
        // decodeAudioData detaches what it is given
        const decoded = await new OfflineAudioContext(1, 1, SampleRate).decodeAudioData(bytes.slice(0))
            .catch(() => panic(`${file.name} is not a sound this browser can decode.`))
        const seconds = decoded.duration
        const heard = Frames / SampleRate
        const note = seconds > heard + 0.05 ? `only the first ${heard} s of ${seconds.toFixed(0)} s are matched` : ""
        return {bytes, seconds, note}
    }

    // A reference file checked before a match starts: read, within the size cap and decodable. Rejects with a
    // sentence naming the file.
    export const readSound = (file: File): Promise<Sound> => {
        const known = sounds.get(file) ?? decodeSound(file)
        sounds.set(file, known)
        return known
    }

    const Sentences: Readonly<Record<string, string>> = {
        "bundle/unavailable": "A file of the model is missing on the server",
        "bundle/manifest": "The model's manifest cannot be read",
        "bundle/digest": "A file of the model does not match its manifest",
        "bundle/version": "The model was exported for another version of this studio",
        "bundle/input": "The model declares an input this studio cannot feed",
        "bundle/plugin": "The model was exported for another build of the plugin than the one on this track",
        "input/channels": "The sound's channels do not fit the model",
        "run/failed": "The model failed while running",
        "state/failed": "The plugin refused the model's starting patch"
    }

    // What went wrong, as a sentence: a contract code becomes what it means, with the worker's detail after it
    export const explain = (reason: unknown): string => {
        if (!(reason instanceof MatchError)) {return reason instanceof Error ? reason.message : String(reason)}
        const detail = reason.message.replace(`${reason.code}: `, "").split("\n")[0].split(". ERR:")[0]
        if (reason.code === "bundle/unsupported") {
            return detail.includes("on webgpu")
                ? "The model could not start on WebGPU in this browser. Choose Auto or WASM."
                : `The model could not start in this browser (${detail}).`
        }
        if (reason.code.startsWith("events/")) {return `The model returned events the plugin cannot play (${detail}).`}
        const sentence = Sentences[reason.code]
        return isDefined(sentence) ? `${sentence} (${detail}).` : detail
    }

    const product = (dims: ReadonlyArray<number>): number => dims.reduce((total, dim) => total * dim, 1)

    // how long the graphs ran, by backend and values: the only measure of a run, whose loop is inside the graph
    const lastRuns = new Map<string, number>()
    const ClockMs = 100

    // The worker's stages for the dialog. A graph run reports nothing until it ends, so the seconds it has taken are
    // counted here, against the last run with the same settings when there was one.
    const clocked = (key: string, progress: Procedure<Progress>): { report: Procedure<Stage>, stop: Exec } => {
        const expected = lastRuns.get(key)
        const state: { started: number, timer?: ReturnType<typeof setInterval> } = {started: 0}
        const tick = (): void => {
            const elapsed = (performance.now() - state.started) / 1000
            progress(isDefined(expected)
                ? {
                    message: `Running the model: ${elapsed.toFixed(1)} s of about ${expected.toFixed(1)} s`,
                    fraction: Math.min(elapsed / expected, 0.99)
                }
                : {message: `Running the model: ${elapsed.toFixed(1)} s`})
        }
        const stop = (): void => {
            clearInterval(state.timer)
            state.timer = undefined
        }
        const report = ({phase, message, fraction}: Stage): void => {
            if (phase === "run") {
                if (isDefined(state.timer)) {return}
                state.started = performance.now()
                state.timer = setInterval(tick, ClockMs)
                return tick()
            }
            if (isDefined(state.timer)) {
                stop()
                if (phase === "render") {lastRuns.set(key, (performance.now() - state.started) / 1000)}
            }
            progress({message, fraction})
        }
        return {report, stop}
    }

    // `url` is the bundle of the device the match was started from: the worker renders with that plugin
    export const run = (settings: Settings, url: string, progress: Procedure<Progress>,
                        signal: AbortSignal): Promise<Result> => enqueue(async () => {
        signal.throwIfAborted()
        const {decodeAudio, gaussianNoise} = await helpers()
        const module = await moduleOf(url)
        await Promise.race([storeModel(progress), aborted(signal)])
        const {worker, manifest: pending} = load(progress, settings.threads ?? DefaultThreads)
        // a graph run cannot be interrupted: a cancel ends the worker, the next match builds a new one
        const cancel = (): void => onWorkerDeath(worker, "cancelled")
        signal.addEventListener("abort", cancel)
        const work = async (): Promise<Result> => {
            const {feeds} = await Promise.race([pending, aborted(signal)])
            // one decode per sound, rate and length, however many inputs take it
            const files: Array<ArrayBuffer> = []
            const decoded = new Map<string, Promise<Array<Float32Array>>>()
            const clip = (file: ArrayBuffer, rate: number, frames: number): Promise<Array<Float32Array>> => {
                if (!files.includes(file)) {files.push(file)}
                const key = `${files.indexOf(file)}/${rate}/${frames}`
                const channels = decoded.get(key) ?? decodeAudio(file, rate, frames)
                decoded.set(key, channels)
                return channels
            }
            const audio = (file: ArrayBuffer, feed: Feed): Promise<Array<Float32Array>> =>
                clip(file, feed.sampleRate ?? panic(`${feed.name} has no sample rate`), feed.dims[2])
            const given: Record<string, unknown> = {}
            for (const feed of feeds) {
                given[feed.name] = feed.kind === "audio" ? await audio(settings.audio[feed.name] ?? settings.sound, feed)
                    : feed.kind === "noise" ? gaussianNoise(settings.seed, product(feed.dims))
                        : [settings.values[feed.name] ?? feed.default]
            }
            const started = performance.now()
            const values = JSON.stringify(feeds.filter(feed => feed.kind === "value").map(feed => given[feed.name]))
            const attempt = (backend: string): Promise<MatchRecord> => {
                signal.throwIfAborted()
                const clock = clocked(`${backend}/${values}`, progress)
                return exchange(worker, {type: "run", feeds: given, module, sampleRate: SampleRate, frames: Frames, backend},
                    [], clock.report, reply => reply.type === "complete" ? reply.record : undefined).finally(clock.stop)
            }
            const automatic = async () => await hasWebGpu()
                ? attempt("webgpu").catch(reason => {
                    // not repeated on WASM after a cancel, nor on a worker that died
                    if (signal.aborted || session.worker !== worker) {throw reason}
                    progress({message: `WebGPU failed (${reason}), running on WASM`})
                    return attempt("wasm")
                })
                : attempt("wasm")
            const record = await (settings.backend === "auto" ? automatic() : attempt(settings.backend))
            signal.throwIfAborted()
            const reference = settings.sound.byteLength === 0
                ? Option.None : Option.wrap(await clip(settings.sound, record.sampleRate, Frames))
            return {
                events: record.events, state: new Int8Array(record.state), sampleRate: record.sampleRate,
                backend: record.backend, seconds: (performance.now() - started) / 1000,
                audition: {match: record.audio.map(channel => Float32Array.from(channel)), reference, sampleRate: record.sampleRate}
            }
        }
        return work().catch(reason => {
            // a backend that did not start stays broken in its worker
            if (reason instanceof MatchError && reason.code === "bundle/unsupported") {onWorkerDeath(worker, reason.message)}
            throw signal.aborted ? signal.reason : reason
        })
            .finally(() => signal.removeEventListener("abort", cancel))
    })

    // why a match from this device cannot be applied, checked before the run and again before the device is created
    export const blocked = (source: WclapInstrumentBoxAdapter): Option<string> => {
        if (!source.box.isAttached()) {return Option.wrap("the device was removed")}
        if (source.box.clapId.getValue() !== ClapId) {return Option.wrap(`the device no longer holds ${PluginName}`)}
        if (source.box.url.getValue().length === 0) {return Option.wrap("the device has no plugin bundle")}
        return Option.None
    }

    // the track header shows some twenty characters: the stem is cut so the number that tells two matches apart stays
    const LabelStemChars = 12
    // By device uuid, so a match that is undone and redone keeps its sounds; they live as long as the page
    const auditions = new Map<string, Audition>()
    const MaxAuditions = 32
    const playing: { source?: AudioBufferSourceNode } = {}

    // The sounds of the match that created this device, None for any other device
    export const auditionOf = (uuid: string): Option<Audition> => Option.wrap(auditions.get(uuid))

    // One clip at a time, straight to the output: the mixer and the transport are not involved
    export const play = (context: AudioContext, channels: ReadonlyArray<Float32Array>, sampleRate: number): void => {
        playing.source?.stop()
        const buffer = context.createBuffer(channels.length, channels[0].length, sampleRate)
        channels.forEach((channel, index) => buffer.getChannelData(index).set(channel))
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(context.destination)
        source.start()
        playing.source = source
    }

    const labelOf = (project: Project, name: string): string => {
        const stem = name.replace(/\.[^.]+$/, "").trim()
        const short = stem.length > LabelStemChars ? `${stem.substring(0, LabelStemChars - 1).trimEnd()}…` : stem
        return Strings.getUniqueName(ProjectQueries.existingInstrumentNames(project.rootBox), `Match ${short}`)
    }

    // A match is a new device on a new track after the source's, holding the predicted patch as plugin state. The
    // plugin loads it and reports every value, from which the engine's host creates the parameter boxes. One undo step,
    // committed once the plugin is ready and rolled back when it fails, is cancelled or takes too long.
    export const apply = (project: Project, source: WclapInstrumentBoxAdapter, result: Result, name: string,
                          signal: AbortSignal): Promise<Applied> => {
        const reason = blocked(source)
        if (reason.nonEmpty()) {return Promise.reject(new Error(reason.unwrap("reason")))}
        if (signal.aborted) {return Promise.reject(signal.reason)}
        const {editing, api, engine, captureDevices, tempoMap} = project
        const pulses = (frame: number): number => Math.round(tempoMap.secondsToPPQN(frame / result.sampleRate))
        const url = source.box.url.getValue()
        const sourceUnit = source.audioUnitBoxAdapter().box
        const started = performance.now()
        const checkpoint: EditingCheckpoint = isInstanceOf(editing, BoxEditing) ? editing.checkpoint() : {
            rollback: () => editing.revertPending(),
            discard: () => editing.revertPending(),
            commit: () => editing.mark()
        }
        const created = tryCatch(() => editing.modify(() => {
            const {audioUnitBox, instrumentBox, trackBox} = api.createInstrumentAt(InstrumentFactories.Wclap, api.insertionAfter(Option.wrap(sourceUnit)))
            const device = asInstanceOf(instrumentBox, WclapInstrumentBox)
            device.url.setValue(url)
            device.clapId.setValue(ClapId)
            device.label.setValue(labelOf(project, name))
            device.pluginState.setValue(result.state)
            // the note the model plays the patch with, where the transport plays it from the start
            const region = api.createNoteRegion({trackBox, position: 0, duration: pulses(Frames), name: device.label.getValue()})
            const {notes} = result.events
            notes.filter(note => note.type === NoteOn).forEach(on => {
                const off = notes.find(note => note.type === NoteOff && note.key === on.key && note.time >= on.time)
                const start = pulses(on.time)
                api.createNoteEvent({
                    owner: region, position: start, duration: Math.max(1, pulses(off?.time ?? Frames) - start),
                    pitch: on.key, velocity: on.velocity
                })
            })
            return {audioUnitBox, device}
        }, false))
        if (created.status === "failure" || created.value.isEmpty()) {
            checkpoint.rollback()
            return Promise.reject(created.status === "failure" ? created.error : new Error("the device was not created"))
        }
        const {audioUnitBox, device} = created.value.unwrap("created")
        const {promise, resolve, reject} = Promise.withResolvers<Applied>()
        const terminator = new Terminator()
        const state = {ready: false}
        const stop = (reason: unknown): void => {
            terminator.terminate()
            checkpoint.rollback()
            reject(reason)
        }
        const fail = (message: string): void => stop(new Error(message))
        const finish = (): void => {
            if (!state.ready || device.parameters.pointerHub.isEmpty()) {return}
            terminator.terminate()
            checkpoint.commit()
            captureDevices.get(audioUnitBox.address.uuid)
                .ifSome(capture => {if (!capture.armed.getValue()) {captureDevices.setArm(capture, true)}})
            if (auditions.size >= MaxAuditions) {auditions.delete(auditions.keys().next().value ?? "")}
            auditions.set(UUID.toString(device.address.uuid), result.audition)
            resolve({device, loadSeconds: (performance.now() - started) / 1000})
        }
        const cancel = (): void => stop(signal.reason)
        const timeout = setTimeout(() => fail(`the matched device was not ready after ${ReadyTimeoutMs / 1000} s`), ReadyTimeoutMs)
        // the parameter list is posted before the status, the interval covers the two arriving the other way round
        const poll = setInterval(finish, 50)
        signal.addEventListener("abort", cancel)
        terminator.ownAll(
            Terminable.create(() => clearTimeout(timeout)),
            Terminable.create(() => clearInterval(poll)),
            Terminable.create(() => signal.removeEventListener("abort", cancel)),
            engine.subscribeWclapStatus(UUID.toString(device.address.uuid), status => {
                if (status.state === "failed") {return fail(`the matched device failed to load: ${status.message}`)}
                if (status.message.endsWith(RejectedState)) {return fail(status.message)}
                state.ready = status.state === "ready"
                finish()
            }))
        return promise
    }
}
