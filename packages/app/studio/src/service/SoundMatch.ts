import {asInstanceOf, isDefined, isInstanceOf, isNotNull, Option, panic, Procedure, Provider, Strings, Terminable, Terminator, tryCatch, UUID} from "@opendaw/lib-std"
import {BoxEditing, EditingCheckpoint} from "@opendaw/lib-box"
import {WclapInstrumentBox} from "@opendaw/studio-boxes"
import {InstrumentFactories, ProjectQueries, WclapInstrumentBoxAdapter} from "@opendaw/studio-adapters"
import {Project, WclapBundles, WclapStorage} from "@opendaw/studio-core"

// Runs a v2 inference bundle (public/sound-match/model, contract: docs/design/onnx-inference.md in the design repository)
// against the bundled Surge XT WCLAP. The worker runs the bundle's graphs and renders the events they return with the
// plugin on the track, hosted by openDAW's bridge (src/sound-match/BridgeRender.ts). Nothing here names a model input.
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
    }
    export type Result = {
        // shown and tested, never written: the predictions reach the device inside `state`
        events: Events
        // the predicted patch as the plugin's own CLAP state, saved in the worker after it applied the two lists
        state: Int8Array
        sampleRate: number
        backend: string
        seconds: number
    }
    export type Applied = { device: WclapInstrumentBox, loadSeconds: number }
    // a first figure: a second instance compiles nothing, 0.3 s to 0.6 s were measured (e2e/opendaw/matched-device.mjs)
    export const ReadyTimeoutMs = 30_000
    // the bridge's status message when clap.state load returns false (wclap-bridge.ts #loadState)
    const RejectedState = "rejected its saved state"
    type Manifest = { inputs: ReadonlyArray<Input>, state: { file: string } }
    type Loaded = { manifest: Manifest, feeds: ReadonlyArray<Feed> }
    type Reply =
        | { type: "ready", manifest: Manifest, feeds: ReadonlyArray<Feed> }
        | { type: "progress", message: string }
        | { type: "error", message: string }
        | { type: "complete", record: { backend: string, state: Uint8Array, sampleRate: number, events: Events } }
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
    const session: { worker?: Worker, manifest?: Promise<Loaded>, queue: Promise<unknown>, pending: Set<Procedure<unknown>> } =
        {queue: Promise.resolve(), pending: new Set()}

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

    const PluginDigest = "plugin-ui/surge-xt-1.3.4.wclap.json"
    const field = (source: unknown, key: string): string => {
        const value: unknown = typeof source === "object" && isNotNull(source) ? Reflect.get(source, key) : undefined
        return typeof value === "string" ? value : panic(`${PluginDigest} has no ${key}`)
    }

    // What surge-xt-webclap/build.sh wrote next to the bundle. A missing file is a 404 or the dev server's SPA page.
    const pluginDigest = async (): Promise<{ file: string, sha256: string, clapId: string, version: string }> => {
        const response = await fetch(`${Root}/${PluginDigest}`)
        const missing = response.status === 404 || (response.headers.get("content-type") ?? "").startsWith("text/html")
        if (missing) {return panic("the Surge XT 1.3.4 bundle is not built (surge-xt-webclap/build.sh)")}
        if (!response.ok) {return panic(`HTTP ${response.status}: ${PluginDigest}`)}
        const digest: unknown = await response.json()
        return {
            file: field(digest, "file"), sha256: field(digest, "sha256"), clapId: field(digest, "clapId"),
            version: field(digest, "version")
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

    // The bundle is downloaded once per browser profile: its digest names the stored copy
    export const storePlugin = async (): Promise<string> => {
        const {file, sha256, clapId} = await pluginDigest()
        if (clapId !== ClapId) {return panic(`the bundle holds ${clapId}, not ${ClapId}: rebuild it (surge-xt-webclap/build.sh)`)}
        const known = storageUrl(sha256)
        if (await WclapStorage.exists(WclapStorage.idOf(known))) {return known}
        const archive = await fetchBytes(`plugin-ui/${file}`)
        if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", archive))) !== sha256) {return panic(`${file} does not match its digest`)}
        const url = await WclapStorage.store(archive)
        await WclapBundles.register(url, archive)
        return url
    }

    const manifest = async (): Promise<Manifest> => {
        const response = await fetch(`${Root}/model/manifest.json`)
        if (!response.ok) {return panic(`HTTP ${response.status}: model manifest`)}
        return response.json()
    }

    // The inputs the bundle declares, read from its manifest without loading the model
    export const bundleInputs = async (): Promise<ReadonlyArray<Input>> => (await manifest()).inputs

    // The bundle's state file: the plugin state a device starts from, which the plugin itself parses
    export const basePreset = async (): Promise<Int8Array> =>
        new Int8Array(await fetchBytes(`model/${(await manifest()).state.file}`))

    const helpers = async (): Promise<Helpers> => {
        const audio = await import(/* @vite-ignore */ `${Root}/host/audio.mjs`)
        const noise = await import(/* @vite-ignore */ `${Root}/noise.mjs`)
        return {decodeAudio: audio.decodeAudio, gaussianNoise: noise.gaussianNoise}
    }

    const exchange = <T>(worker: Worker, message: unknown, transfer: Array<Transferable>,
                         progress: Procedure<string>, done: (reply: Reply) => T | undefined): Promise<T> =>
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
                if (data.type === "progress") {return progress(data.message)}
                if (data.type === "error") {return died(new Error(data.message))}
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

    const load = (progress: Procedure<string>): { worker: Worker, manifest: Promise<Loaded> } => {
        const worker = session.worker ?? create()
        session.worker = worker
        if (!isDefined(session.manifest)) {
            const manifest = exchange(worker, {type: "load"}, [], progress,
                reply => reply.type === "ready" ? {manifest: reply.manifest, feeds: reply.feeds} : undefined)
            session.manifest = manifest
            manifest.catch(() => {if (session.manifest === manifest) {session.manifest = undefined}})
        }
        return {worker, manifest: session.manifest}
    }

    // NeuralDemux's session load: what cannot be stopped is left to finish, the caller stops waiting for it
    const aborted = (signal: AbortSignal): Promise<never> => new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {once: true}))

    const webgpu = async (): Promise<boolean> => {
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

    const product = (dims: ReadonlyArray<number>): number => dims.reduce((total, dim) => total * dim, 1)

    // `url` is the bundle of the device the match was started from: the worker renders with that plugin
    export const run = (settings: Settings, url: string, progress: Procedure<string>,
                        signal: AbortSignal): Promise<Result> => enqueue(async () => {
        signal.throwIfAborted()
        const {decodeAudio, gaussianNoise} = await helpers()
        const module = await moduleOf(url)
        const {worker, manifest: pending} = load(progress)
        // a graph run cannot be interrupted: a cancel ends the worker, the next match builds a new one
        const cancel = (): void => onWorkerDeath(worker, "cancelled")
        signal.addEventListener("abort", cancel)
        const work = async (): Promise<Result> => {
            const {feeds} = await Promise.race([pending, aborted(signal)])
            // one decode per sound, rate and length, however many inputs take it
            const files: Array<ArrayBuffer> = []
            const decoded = new Map<string, Promise<Array<Float32Array>>>()
            const audio = (file: ArrayBuffer, feed: Feed): Promise<Array<Float32Array>> => {
                const rate = feed.sampleRate ?? panic(`${feed.name} has no sample rate`)
                if (!files.includes(file)) {files.push(file)}
                const key = `${files.indexOf(file)}/${rate}/${feed.dims[2]}`
                const channels = decoded.get(key) ?? decodeAudio(file, rate, feed.dims[2])
                decoded.set(key, channels)
                return channels
            }
            const given: Record<string, unknown> = {}
            for (const feed of feeds) {
                given[feed.name] = feed.kind === "audio" ? await audio(settings.audio[feed.name] ?? settings.sound, feed)
                    : feed.kind === "noise" ? gaussianNoise(settings.seed, product(feed.dims))
                        : [settings.values[feed.name] ?? feed.default]
            }
            const started = performance.now()
            const attempt = (backend: string) => {
                signal.throwIfAborted()
                return exchange(worker, {type: "run", feeds: given, module, sampleRate: SampleRate, frames: Frames, backend},
                    [], progress, reply => reply.type === "complete" ? reply.record : undefined)
            }
            const automatic = async () => await webgpu()
                ? attempt("webgpu").catch(reason => {
                    // not repeated on WASM after a cancel, nor on a worker that died
                    if (signal.aborted || session.worker !== worker) {throw reason}
                    progress(`WebGPU failed (${reason}), running on WASM`)
                    return attempt("wasm")
                })
                : attempt("wasm")
            const record = await (settings.backend === "auto" ? automatic() : attempt(settings.backend))
            signal.throwIfAborted()
            return {
                events: record.events, state: new Int8Array(record.state), sampleRate: record.sampleRate,
                backend: record.backend, seconds: (performance.now() - started) / 1000
            }
        }
        return work().catch(reason => {throw signal.aborted ? signal.reason : reason})
            .finally(() => signal.removeEventListener("abort", cancel))
    })

    // why a match from this device cannot be applied, checked before the run and again before the device is created
    export const blocked = (source: WclapInstrumentBoxAdapter): Option<string> => {
        if (!source.box.isAttached()) {return Option.wrap("the device was removed")}
        if (source.box.clapId.getValue() !== ClapId) {return Option.wrap(`the device no longer holds ${PluginName}`)}
        if (source.box.url.getValue().length === 0) {return Option.wrap("the device has no plugin bundle")}
        return Option.None
    }

    const labelOf = (project: Project, name: string): string => Strings.getUniqueName(
        ProjectQueries.existingInstrumentNames(project.rootBox), `Match ${name.replace(/\.[^.]+$/, "")}`)

    // A match is a new device on a new track after the source's, holding the predicted patch as plugin state. The
    // plugin loads it and reports every value, from which the engine's host creates the parameter boxes. One undo step,
    // committed once the plugin is ready and rolled back when it fails, is cancelled or takes too long.
    export const apply = (project: Project, source: WclapInstrumentBoxAdapter, result: Result, name: string,
                          signal: AbortSignal): Promise<Applied> => {
        const reason = blocked(source)
        if (reason.nonEmpty()) {return Promise.reject(new Error(reason.unwrap("reason")))}
        if (signal.aborted) {return Promise.reject(signal.reason)}
        const {editing, api, engine, captureDevices} = project
        const url = source.box.url.getValue()
        const sourceUnit = source.audioUnitBoxAdapter().box
        const started = performance.now()
        const checkpoint: EditingCheckpoint = isInstanceOf(editing, BoxEditing) ? editing.checkpoint() : {
            rollback: () => editing.revertPending(),
            discard: () => editing.revertPending(),
            commit: () => editing.mark()
        }
        const created = tryCatch(() => editing.modify(() => {
            const {audioUnitBox, instrumentBox} = api.createInstrumentAt(InstrumentFactories.Wclap, api.insertionAfter(Option.wrap(sourceUnit)))
            const device = asInstanceOf(instrumentBox, WclapInstrumentBox)
            device.url.setValue(url)
            device.clapId.setValue(ClapId)
            device.label.setValue(labelOf(project, name))
            device.pluginState.setValue(result.state)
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
