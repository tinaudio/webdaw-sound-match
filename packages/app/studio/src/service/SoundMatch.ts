import {Arrays, asInstanceOf, Errors, Exec, isDefined, isInstanceOf, isNotNull, Option, Optional, panic, Procedure, Provider, Strings, Terminable, Terminator, tryCatch, UUID} from "@opendaw/lib-std"
import {BoxEditing, EditingCheckpoint} from "@opendaw/lib-box"
import {Files} from "@opendaw/lib-dom"
import {WclapInstrumentBox} from "@opendaw/studio-boxes"
import {InstrumentFactories, MetaData, ProjectQueries, WclapInstrumentBoxAdapter} from "@opendaw/studio-adapters"
import {Project, WclapBundles, WclapStorage, Workers} from "@opendaw/studio-core"
import {PresetFile} from "@/sound-match/PresetFile"

// Runs a v2 inference bundle against the plugin it names.
// The worker runs the bundle's graphs and renders the events they return with the plugin on the track.
// Nothing here names a synth, a plugin, a model or a model input: they are the rows of public/sound-match/synths.json.
export namespace SoundMatch {
    // One row of synths.json, a plugin with one model; `plugin` and `model` are paths beside it
    export type Synth = {
        // the device's label, its Load button and its menu entry: rows of one name are one entry
        name: string
        // clap_plugin_descriptor.id: a device that holds it is offered Sound Match with every row of this id
        clapId: string
        // what a device and its project keep of the chosen model; unique among the rows of one clapId
        modelId: string
        // the model's caption in the selector
        modelName: string
        // the digest file the plugin's build wrote beside its bundle
        plugin: string
        // the directory of the v2 bundle
        model: string
        // the clip a prediction is rendered to: host policy under the contract, chosen per synth
        clip: Clip
        // how the dialog shows the bundle's value inputs, by input name: captions and ranges are host policy too
        controls: Readonly<Record<string, Presentation>>
        // the file the plugin's desktop build opens as a preset, None when the row names none
        preset: Option<PresetFile.Format>
    }
    export type Clip = { sampleRate: number, frames: number }
    // `advised` is the largest value the dialog names as its range; up to `max` is still taken. `hint` is the label's tooltip
    export type Presentation = {
        label: string, control: "toggle" | "int" | "float", min?: number, max?: number, advised?: number, hint?: string
    }
    // One row of sounds.json: a sound of the site, fetched when it is chosen. `suits` is the audio input it is listed first for
    export type BundledSound = { name: string, file: string, suits: string, sha256: string }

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
    // a reference sound as read from its file
    export type Sound = { bytes: ArrayBuffer, seconds: number }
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
        frames: number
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
        backend: string, state: Uint8Array, sampleRate: number, frames: number, events: Events,
        audio: ReadonlyArray<ReadonlyArray<number>>
    }
    type Helpers = {
        decodeAudio: (buffer: ArrayBuffer, sampleRate: number, frames: number) => Promise<Array<Float32Array>>
        gaussianNoise: (seed: number, length: number) => Float32Array
    }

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
    // `manifests` by bundle directory, `plugins` by CLAP id, `models` by bundle directory
    const session: {
        worker?: Worker, threads?: number, manifests: Map<string, Promise<Loaded>>, plugins: Map<string, Download<string>>,
        models: Map<string, Download<void>>, queue: Promise<unknown>, pending: Set<Procedure<unknown>>
    } = {manifests: new Map(), plugins: new Map(), models: new Map(), queue: Promise.resolve(), pending: new Set()}

    // EngineHost.onWorkerDeath: the worker is gone, every waiting call is rejected, the next match builds a new one
    const onWorkerDeath = (worker: Worker, reason: string): void => {
        if (session.worker !== worker) {return}
        worker.terminate()
        session.worker = undefined
        session.manifests.clear()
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
        // a large file may be redirected to another origin: a CORS request without credentials, never the HTTP cache
        const response = await fetch(`${Root}/${path}`, {mode: "cors", credentials: "omit", cache: "no-store"})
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

    const field = (source: unknown, key: string, file: string): string => {
        const value: unknown = typeof source === "object" && isNotNull(source) ? Reflect.get(source, key) : undefined
        return typeof value === "string" ? value : panic(`${file} has no ${key}`)
    }

    const Registry = "synths.json"
    const count = (source: unknown, key: string): number => {
        const value: unknown = typeof source === "object" && isNotNull(source) ? Reflect.get(source, key) : undefined
        return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : panic(`${Registry} has no clip.${key}`)
    }
    const clipOf = (source: unknown): Clip => ({sampleRate: count(source, "sampleRate"), frames: count(source, "frames")})
    const Controls = ["toggle", "int", "float"] as const
    const presentationOf = (source: unknown): Presentation => {
        const named = field(source, "control", Registry)
        const bound = (key: string): Optional<number> => {
            const value: unknown = Reflect.get(Object(source), key)
            return typeof value === "number" ? value : undefined
        }
        const hint: unknown = Reflect.get(Object(source), "hint")
        return {
            label: field(source, "label", Registry), min: bound("min"), max: bound("max"), advised: bound("advised"),
            hint: typeof hint === "string" ? hint : undefined,
            control: Controls.find(control => control === named) ?? panic(`${Registry} has an unknown control ${named}`)
        }
    }
    const controlsOf = (source: unknown): Readonly<Record<string, Presentation>> => Object.fromEntries(
        Object.entries(Object(source ?? {})).map(([name, shown]) => [name, presentationOf(shown)]))
    const presetOf = (source: unknown): Option<PresetFile.Format> => {
        if (!isDefined(source)) {return Option.None}
        const kind = field(source, "kind", Registry)
        const version: unknown = Reflect.get(Object(source), "fxVersion")
        const extension = field(source, "extension", Registry)
        if (kind !== "fxp" || typeof version !== "number" || !PresetFile.isExtension(extension)) {
            return panic(`${Registry} has a preset the studio cannot write (${kind}, ${extension})`)
        }
        return Option.wrap({
            kind, extension, fxId: field(source, "fxId", Registry), fxVersion: version, stateMagic: field(source, "stateMagic", Registry)
        })
    }
    const registry: { loading?: Promise<ReadonlyArray<Synth>>, synths: ReadonlyArray<Synth> } = {synths: Arrays.empty()}
    const readRegistry = async (): Promise<ReadonlyArray<Synth>> => {
        const response = await fetch(`${Root}/${Registry}`)
        if (!response.ok) {return panic(`HTTP ${response.status}: ${Registry}`)}
        const rows: unknown = await response.json()
        if (!Array.isArray(rows)) {return panic(`${Registry} is not a list`)}
        registry.synths = rows.map((row: unknown): Synth => ({
            name: field(row, "name", Registry), clapId: field(row, "clapId", Registry),
            modelId: field(row, "modelId", Registry), modelName: field(row, "modelName", Registry),
            plugin: field(row, "plugin", Registry), model: field(row, "model", Registry),
            clip: clipOf(Reflect.get(Object(row), "clip")), controls: controlsOf(Reflect.get(Object(row), "controls")),
            preset: presetOf(Reflect.get(Object(row), "preset"))
        }))
        const keys = registry.synths.map(({clapId, modelId}) => `${clapId}/${modelId}`)
        if (new Set(keys).size !== keys.length) {return panic(`${Registry} names a model twice for one plugin`)}
        return registry.synths
    }

    // The synths this studio can match, read once; a failed read is tried again by the next call
    export const synths = (): Promise<ReadonlyArray<Synth>> => {
        if (!isDefined(registry.loading)) {
            const loading = readRegistry()
            registry.loading = loading
            loading.catch(() => {registry.loading = undefined})
        }
        return registry.loading
    }

    const SoundRegistry = "sounds.json"
    const bundled: { loading?: Promise<ReadonlyArray<BundledSound>>, sounds: ReadonlyArray<BundledSound>, files: Map<string, Promise<File>> } =
        {sounds: Arrays.empty(), files: new Map()}
    const readSounds = async (): Promise<ReadonlyArray<BundledSound>> => {
        const response = await fetch(`${Root}/${SoundRegistry}`)
        if (!response.ok) {return panic(`HTTP ${response.status}: ${SoundRegistry}`)}
        const rows: unknown = await response.json()
        if (!Array.isArray(rows)) {return panic(`${SoundRegistry} is not a list`)}
        bundled.sounds = rows.map((row: unknown): BundledSound => ({
            name: field(row, "name", SoundRegistry), file: field(row, "file", SoundRegistry),
            suits: field(row, "suits", SoundRegistry), sha256: field(row, "sha256", SoundRegistry)
        }))
        return bundled.sounds
    }

    // The sounds this studio offers without a file of the user's, read once; a failed read is tried again by the next call
    export const bundledSounds = (): Promise<ReadonlyArray<BundledSound>> => {
        if (!isDefined(bundled.loading)) {
            const loading = readSounds()
            bundled.loading = loading
            loading.catch(() => {bundled.loading = undefined})
        }
        return bundled.loading
    }

    // The bundled sounds as an audio input lists them: the ones that suit it first. Empty until `bundledSounds` has answered
    export const soundsFor = (input: string): ReadonlyArray<BundledSound> =>
        [...bundled.sounds.filter(sound => sound.suits === input), ...bundled.sounds.filter(sound => sound.suits !== input)]

    const fetchSound = async ({name, file, sha256}: BundledSound): Promise<File> => {
        const bytes = await fetchBytes(file)
        if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))) !== sha256) {return panic(`${file} does not match its digest`)}
        return new File([bytes], name, {type: "audio/wav"})
    }

    // A bundled sound as the file a chooser would have given, fetched on its first use and held to the registry's digest
    export const bundledSound = (sound: BundledSound): Promise<File> => {
        const known = bundled.files.get(sound.file)
        if (isDefined(known)) {return known}
        const loading = fetchSound(sound)
        bundled.files.set(sound.file, loading)
        loading.catch(() => {bundled.files.delete(sound.file)})
        return loading
    }

    // The synths read so far: empty until `synths` has answered
    export const known = (): ReadonlyArray<Synth> => registry.synths

    // The models of a plugin, in the registry's order: the first is the one a device runs until another is chosen
    export const modelsOf = (clapId: string): ReadonlyArray<Synth> => registry.synths.filter(synth => synth.clapId === clapId)

    // One row per name: what a device can be loaded with. Rows that share a name are one entry with a model selector.
    export const entries = (): ReadonlyArray<Synth> =>
        registry.synths.filter((synth, index, rows) => rows.findIndex(row => row.name === synth.name) === index)

    // The row of a plugin and a model id; a plugin's first row when the id is absent or no longer in the registry.
    // None before the registry is read and for any other plugin.
    export const synthOf = (clapId: string, modelId?: string): Option<Synth> => {
        const models = modelsOf(clapId)
        return Option.wrap(models.find(synth => synth.modelId === modelId) ?? models.at(0))
    }

    // the device's chosen model: a MetaDataBox on the device, saved with the project
    const ChoiceOrigin = "tinaudio.sound-match.model.v1"
    const chosenId = (device: WclapInstrumentBox): Optional<string> => {
        const kept: unknown = MetaData.read(device, ChoiceOrigin)
        const id: unknown = typeof kept === "object" && isNotNull(kept) ? Reflect.get(kept, "modelId") : undefined
        return typeof id === "string" ? id : undefined
    }

    // The synth a device matches with: its plugin and the model chosen on it
    export const synthFor = (device: WclapInstrumentBox): Option<Synth> => synthOf(device.clapId.getValue(), chosenId(device))

    // Keeps the model on the device, inside the caller's transaction. A plugin's first model is kept as no choice,
    // so a device that never chose follows the registry.
    export const keep = (device: WclapInstrumentBox, synth: Synth): void => {
        if (modelsOf(synth.clapId).at(0) === synth) {return MetaData.clear(device, ChoiceOrigin)}
        MetaData.store(device, {modelId: synth.modelId}, ChoiceOrigin)
    }

    // Hears the device's choice change, an undo included
    export const subscribeChoice = (device: WclapInstrumentBox, observer: Exec): Terminable =>
        MetaData.catchupAndSubscribe(device, ChoiceOrigin, observer)

    // The user's choice of a model for a device: one undo step
    export const choose = (project: Project, device: WclapInstrumentBox, synth: Synth): void => {
        if (synthFor(device).contains(synth)) {return}
        project.editing.modify(() => keep(device, synth))
    }

    // a file of the synth's bundle, as a path under Root
    const modelPath = ({model}: Synth, file: string): string => `${model.endsWith("/") ? model : `${model}/`}${file}`

    // What the plugin's build wrote next to its bundle. A missing file is a 404 or the dev server's SPA page.
    const pluginDigest = async ({name, plugin}: Synth): Promise<{ file: string, sha256: string, bytes: number, clapId: string, version: string }> => {
        const response = await fetch(`${Root}/${plugin}`)
        const missing = response.status === 404 || (response.headers.get("content-type") ?? "").startsWith("text/html")
        if (missing) {return panic(`the ${name} bundle is not built: ${plugin} is missing`)}
        if (!response.ok) {return panic(`HTTP ${response.status}: ${plugin}`)}
        const digest: unknown = await response.json()
        return {
            file: field(digest, "file", plugin), sha256: field(digest, "sha256", plugin), clapId: field(digest, "clapId", plugin),
            version: field(digest, "version", plugin), bytes: Number(Reflect.get(Object(digest), "bytes") ?? 0) || 0
        }
    }

    // The digest file as the synth's row expects it: the bundle of another plugin is refused
    const builtPlugin = async (synth: Synth): Promise<{ file: string, sha256: string, bytes: number }> => {
        const digest = await pluginDigest(synth)
        return digest.clapId === synth.clapId
            ? digest : panic(`${synth.plugin} holds ${digest.clapId}, not ${synth.clapId}: rebuild the plugin bundle`)
    }

    // The megabytes a first Load downloads, as the plugin's build counted them
    export const pluginSize = async (synth: Synth): Promise<number> => Math.round((await pluginDigest(synth)).bytes / 1_000_000)

    const hex = (bytes: Uint8Array): string => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")

    // WclapStorage's url of an archive (UUID.sha256): its SHA-256's first 16 bytes with the UUID version and variant bits
    const storageUrl = (sha256: string): string => {
        const bytes = Uint8Array.from({length: 16}, (_, index) => parseInt(sha256.substring(index * 2, index * 2 + 2), 16))
        bytes[6] = (bytes[6] & 0x0f) | 0x40
        bytes[8] = (bytes[8] & 0x3f) | 0x80
        return WclapStorage.urlOf(UUID.toString(bytes))
    }

    const downloadPlugin = async (synth: Synth, progress: Procedure<Progress>): Promise<string> => {
        const {file, sha256, bytes} = await builtPlugin(synth)
        const known = storageUrl(sha256)
        if (await WclapStorage.exists(WclapStorage.idOf(known))) {return known}
        const archive = await download(`${synth.plugin.substring(0, synth.plugin.lastIndexOf("/") + 1)}${file}`, bytes, progress)
        if (hex(new Uint8Array(await crypto.subtle.digest("SHA-256", archive))) !== sha256) {return panic(`${file} does not match its digest`)}
        const url = await WclapStorage.store(archive)
        await WclapBundles.register(url, archive)
        return url
    }

    // The bundle is downloaded once per browser profile: its digest names the stored copy. Callers while one download
    // runs share it.
    export const storePlugin = (synth: Synth, progress: Procedure<Progress>): Promise<string> => {
        const running = shared(session.plugins.get(synth.clapId), progress, () => {session.plugins.delete(synth.clapId)},
            report => downloadPlugin(synth, report))
        session.plugins.set(synth.clapId, running)
        return running.result
    }

    const manifest = async (synth: Synth): Promise<Manifest> => {
        const response = await fetch(`${Root}/${modelPath(synth, "manifest.json")}`, {cache: "no-store"})
        const page = (response.headers.get("content-type") ?? "").startsWith("text/html")
        if (!response.ok || page) {return panic(`HTTP ${response.status}: the manifest of ${synth.modelName}`)}
        return response.json()
    }

    // public/sound-match/host/worker.mjs reads the model's files from this OPFS folder, by their manifest digests
    const ModelFolder = "sound-match/model"
    const filesOf = ({graphs, state}: Manifest): ReadonlyArray<FileEntry> => [...graphs, state]
    const downloadModel = async (synth: Synth, progress: Procedure<Progress>): Promise<void> => {
        const files = filesOf(await manifest(synth))
        for (const entry of files) {
            const path = `${ModelFolder}/${entry.sha256}`
            if (await Workers.Opfs.exists(path)) {continue}
            // unchecked here: the worker hashes every stored file before it uses it and drops a copy that differs
            await Workers.Opfs.write(path, new Uint8Array(await download(modelPath(synth, entry.file), entry.bytes, progress)))
        }
        // one folder for every model: a file is dropped when no row's bundle names it. A row whose manifest cannot
        // be read may name any of them: nothing is dropped then.
        const others = await Promise.all(registry.synths.filter(other => other.model !== synth.model)
            .map(other => manifest(other).then(filesOf)))
            .catch((reason: unknown) => {
                console.warn(`[sound-match] Stored model files were not tidied (${explain(reason)})`)
                return undefined
            })
        if (!isDefined(others)) {return}
        const current = new Set([...files, ...others.flat()].map(({sha256}) => sha256))
        for (const {name} of await Workers.Opfs.list(ModelFolder)) {
            if (!current.has(name)) {await Workers.Opfs.delete(`${ModelFolder}/${name}`)}
        }
    }

    // The model's files, downloaded once per browser profile into the folder the worker loads from. It runs outside
    // the worker, so a cancelled match (which ends the worker) neither stops a download nor loses a finished one.
    // Whatever fails here is said and left to the worker, which downloads for itself and names the failure by the
    // contract.
    const storeModel = (synth: Synth, progress: Procedure<Progress>): Promise<void> => {
        const running = shared(session.models.get(synth.model), progress, () => {session.models.delete(synth.model)},
            report => downloadModel(synth, report))
        session.models.set(synth.model, running)
        return running.result.catch((reason: unknown) => {
            const message = `The model was not stored in this browser (${reason instanceof Error ? reason.message : String(reason)})`
            console.warn(`[sound-match] ${message}`)
            progress({message})
        })
    }

    // The inputs the synth's bundle declares, read from its manifest without loading the model
    export const bundleInputs = async (synth: Synth): Promise<ReadonlyArray<Input>> => (await manifest(synth)).inputs

    // The bundle's state file: the plugin state a device starts from, which the plugin itself parses
    // The stored copy when it hashes to the manifest's digest, the network otherwise.
    export const basePreset = async (synth: Synth): Promise<Int8Array> => {
        const {file, sha256} = (await manifest(synth)).state
        const path = `${ModelFolder}/${sha256}`
        if (await Workers.Opfs.exists(path).catch(() => false)) {
            const kept = await Workers.Opfs.read(path).catch(() => undefined)
            if (isDefined(kept) && hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(kept)))) === sha256) {
                return new Int8Array(kept.buffer, kept.byteOffset, kept.byteLength)
            }
            console.warn(`[sound-match] The stored ${file} does not match its digest: downloading it`)
        }
        return new Int8Array(await fetchBytes(modelPath(synth, file)))
    }

    // The first synth whose bundle this browser stored before, with its base preset: a device that needs no download
    const storedPlugin = async (): Promise<Option<{ synth: Synth, url: string, preset: Int8Array }>> => {
        for (const synth of await synths()) {
            const url = storageUrl((await pluginDigest(synth)).sha256)
            if (await WclapStorage.exists(WclapStorage.idOf(url))) {return Option.wrap({synth, url, preset: await basePreset(synth)})}
        }
        return Option.None
    }

    type StartHost = { newProject: Provider<Promise<void>>, projectProfileService: { getValue: Provider<Option<{ project: Project }>> } }

    // The start page: a new project that holds one WebCLAP instrument. The 30 MB plugin is never fetched here. A
    // browser that stored it before gets it selected at once; any other gets the device's Load button.
    export const startProject = async (host: StartHost): Promise<void> => {
        const stored = await storedPlugin().catch(() => Option.None)
        await host.newProject()
        const profile = host.projectProfileService.getValue()
        if (profile.isEmpty()) {return}
        const {editing, api} = profile.unwrap("profile").project
        editing.modify(() => {
            const device = asInstanceOf(api.createInstrument(InstrumentFactories.Wclap).instrumentBox, WclapInstrumentBox)
            stored.ifSome(({synth, url, preset}) => {
                device.url.setValue(url)
                device.clapId.setValue(synth.clapId)
                device.pluginState.setValue(preset)
                device.label.setValue(synth.name)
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

    // `root` is the bundle's directory. The worker holds one bundle: loading another releases the one before
    const load = (root: string, progress: Procedure<Stage>, threads: number): { worker: Worker, manifest: Promise<Loaded> } => {
        // ORT sizes its thread pool once per worker
        if (isDefined(session.worker) && session.threads !== threads) {onWorkerDeath(session.worker, "thread count changed")}
        const worker = session.worker ?? create()
        session.worker = worker
        session.threads = threads
        const known = session.manifests.get(root)
        if (isDefined(known)) {return {worker, manifest: known}}
        const manifest = exchange(worker, {type: "load", threads, root}, [], progress,
            reply => reply.type === "ready" ? {manifest: reply.manifest, feeds: reply.feeds} : undefined)
        session.manifests.clear()
        session.manifests.set(root, manifest)
        // a failed load can leave ORT's runtime half-built in the worker: the next match starts a new one
        manifest.catch(reason => onWorkerDeath(worker, String(reason)))
        return {worker, manifest}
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
    const moduleOf = async (synth: Synth, url: string): Promise<Uint8Array> => {
        const {sha256} = await builtPlugin(synth)
        if (storageUrl(sha256) !== url) {
            return panic(`the device does not run the built ${synth.name} bundle: load the plugin again`)
        }
        const file = WclapBundles.file(await WclapBundles.fetch(url), ModuleFile)
        return isDefined(file) ? file.bytes : panic(`the plugin bundle has no ${ModuleFile}`)
    }

    // decodeAudioData only says whether and how long: any rate
    const ProbeRate = 44100
    const sounds = new WeakMap<File, Promise<Sound>>()
    const decodeSound = async (file: File): Promise<Sound> => {
        if (file.size === 0) {return panic(`${file.name} is empty.`)}
        if (file.size > MaxSoundBytes) {
            return panic(`${file.name} is ${megabytes(file.size)}: the largest sound that can be matched is ${megabytes(MaxSoundBytes)}.`)
        }
        const bytes = await file.arrayBuffer().catch(() => panic(`Could not read ${file.name}.`))
        // decodeAudioData detaches what it is given
        const decoded = await new OfflineAudioContext(1, 1, ProbeRate).decodeAudioData(bytes.slice(0))
            .catch(() => panic(`${file.name} is not a sound this browser can decode.`))
        return {bytes, seconds: decoded.duration}
    }

    // the seconds of a sound each loaded bundle hears, by bundle directory: its longest audio input
    const heard = new Map<string, number>()
    const heardBy = (synth: Synth): number => heard.get(synth.model) ?? synth.clip.frames / synth.clip.sampleRate

    // What of a sound the synth's model will not hear, empty when it hears all of it. Before the bundle's first load
    // the graph's input length is unknown and the render clip's length stands in.
    export const unheard = (synth: Synth, {seconds}: Sound): string => {
        const taken = heardBy(synth)
        return seconds > taken + 0.05 ? `only the first ${taken} s of ${seconds.toFixed(0)} s are matched` : ""
    }

    // A reference file checked before a match starts: read, within the size cap and decodable. Rejects with a
    // sentence naming the file.
    export const readSound = (file: File): Promise<Sound> => {
        const known = sounds.get(file) ?? decodeSound(file)
        sounds.set(file, known)
        return known
    }

    const SoundFiles: Array<`.${string}`> = [".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aif", ".aiff"]
    export const ChooserStillOpen = "A file chooser is already open; it may be behind this window. Close it, then choose again."

    // The browser's file chooser for sounds. Empty when the user closed it; when it did not come up, `report` hears
    // why: a chooser that silently fails to open looks like a dead button.
    export const chooseSounds = async (description: string, multiple: boolean,
                                       report: Procedure<string>): Promise<ReadonlyArray<File>> => {
        if (Files.isOpen()) {
            report(ChooserStillOpen)
            return []
        }
        return Files.open({types: [{description, accept: {"audio/*": SoundFiles}}], multiple}).catch((reason: unknown) => {
            if (!Errors.isAbort(reason)) {report(`The file chooser did not open (${explain(reason)}).`)}
            return []
        })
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

    // how long the graphs ran, by bundle, backend and values: the only measure of a run, whose loop is inside the graph
    const lastRuns = new Map<string, number>()
    const ClockMs = 100

    // The worker's stages for the dialog. A graph run reports nothing until it ends, so the seconds it has taken are
    // counted here, against the last run with the same settings when there was one.
    // said under the running clock when Auto finds no WebGPU: the same match takes seconds where there is one
    export const NoWebGpuHint = "No WebGPU in this browser: the model runs on the CPU and can take minutes."
    const clocked = (key: string, progress: Procedure<Progress>, hint: string = ""): { report: Procedure<Stage>, stop: Exec } => {
        const expected = lastRuns.get(key)
        const tail = hint.length > 0 ? `. ${hint}` : ""
        const state: { started: number, timer?: ReturnType<typeof setInterval> } = {started: 0}
        const tick = (): void => {
            const elapsed = (performance.now() - state.started) / 1000
            progress(isDefined(expected)
                ? {
                    message: `Running the model: ${elapsed.toFixed(1)} s of about ${expected.toFixed(1)} s${tail}`,
                    fraction: Math.min(elapsed / expected, 0.99)
                }
                : {message: `Running the model: ${elapsed.toFixed(1)} s${tail}`})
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
    export const run = (synth: Synth, settings: Settings, url: string, progress: Procedure<Progress>,
                        signal: AbortSignal): Promise<Result> => enqueue(async () => {
        signal.throwIfAborted()
        const {decodeAudio, gaussianNoise} = await helpers()
        const module = await moduleOf(synth, url)
        await Promise.race([storeModel(synth, progress), aborted(signal)])
        const root = `${Root}/${modelPath(synth, "")}`
        const {worker, manifest: pending} = load(root, progress, settings.threads ?? DefaultThreads)
        // a graph run cannot be interrupted: a cancel ends the worker, the next match builds a new one
        const cancel = (): void => onWorkerDeath(worker, "cancelled")
        signal.addEventListener("abort", cancel)
        const work = async (): Promise<Result> => {
            const {feeds} = await Promise.race([pending, aborted(signal)])
            const lengths = feeds.filter(feed => feed.kind === "audio").map(feed => feed.dims[2] / (feed.sampleRate ?? NaN))
            if (lengths.length > 0) {heard.set(synth.model, Math.max(...lengths))}
            const {sampleRate, frames} = synth.clip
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
            const attempt = (backend: string, hint: string = ""): Promise<MatchRecord> => {
                signal.throwIfAborted()
                const clock = clocked(`${root}/${backend}/${values}`, progress, hint)
                return exchange(worker, {type: "run", root, feeds: given, module, sampleRate, frames, backend},
                    [], clock.report, reply => reply.type === "complete" ? reply.record : undefined).finally(clock.stop)
            }
            const automatic = async () => await hasWebGpu()
                ? attempt("webgpu").catch(reason => {
                    // not repeated on WASM after a cancel, nor on a worker that died
                    if (signal.aborted || session.worker !== worker) {throw reason}
                    progress({message: `WebGPU failed (${reason}), running on WASM`})
                    return attempt("wasm")
                })
                : attempt("wasm", NoWebGpuHint)
            const record = await (settings.backend === "auto" ? automatic() : attempt(settings.backend))
            signal.throwIfAborted()
            // the reference as the model heard it, at the render's rate
            const reference = settings.sound.byteLength === 0 ? Option.None
                : Option.wrap(await clip(settings.sound, record.sampleRate, Math.round(heardBy(synth) * record.sampleRate)))
            return {
                events: record.events, state: new Int8Array(record.state), sampleRate: record.sampleRate, frames: record.frames,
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
    export const blocked = (source: WclapInstrumentBoxAdapter, synth: Synth): Option<string> => {
        if (!source.box.isAttached()) {return Option.wrap("the device was removed")}
        if (source.box.clapId.getValue() !== synth.clapId) {return Option.wrap(`the device no longer holds ${synth.name}`)}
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
    export const stop = (): void => playing.source?.stop()

    // A sound before it is matched, as the browser decodes it
    export const hear = async (context: AudioContext, file: File): Promise<void> => {
        const {bytes} = await readSound(file)
        const decoded = await context.decodeAudioData(bytes.slice(0))
        play(context, Array.from({length: decoded.numberOfChannels}, (_, index) => decoded.getChannelData(index)), decoded.sampleRate)
    }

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
    export const apply = (project: Project, source: WclapInstrumentBoxAdapter, synth: Synth, result: Result, name: string,
                          signal: AbortSignal): Promise<Applied> => {
        const reason = blocked(source, synth)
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
            device.clapId.setValue(synth.clapId)
            device.label.setValue(labelOf(project, name))
            device.pluginState.setValue(result.state)
            keep(device, synth)
            // the note the model plays the patch with, where the transport plays it from the start
            const region = api.createNoteRegion({trackBox, position: 0, duration: pulses(result.frames), name: device.label.getValue()})
            const {notes} = result.events
            notes.filter(note => note.type === NoteOn).forEach(on => {
                const off = notes.find(note => note.type === NoteOff && note.key === on.key && note.time >= on.time)
                const start = pulses(on.time)
                api.createNoteEvent({
                    owner: region, position: start, duration: Math.max(1, pulses(off?.time ?? result.frames) - start),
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
