import {asDefined, EmptyExec, isDefined, Optional, panic, Provider, UUID} from "@opendaw/lib-std"
import {WclapBundle, WclapParamInfo, WclapPluginInfo, WclapStatus} from "@opendaw/studio-adapters"
// the package entry point does not export the bridge: its built module, beside the entry point in the package dist
import {WclapBridges, WclapHostCallbacks} from "../../../../studio/core-wasm/dist/wclap/wclap-bridge"

// The Sound Match render stage: the plugin on the track,
// hosted by openDAW's own CLAP host outside the engine. It takes the model's two CLAP event lists as they are,
// renders the clip and saves the plugin's state, which is what the match writes to the new device.
// The lists arrive checked (public/sound-match/host.mjs, contract v2 section 3); `time` is a frame of the clip.
export namespace BridgeRender {
    export type ParameterEvent = { param_id: number, value: number, time: number }
    export type NoteEvent = {
        type: number, time: number, key: number, velocity: number, channel: number, port_index: number, note_id: number
    }
    export type Events = { parameters: ReadonlyArray<ParameterEvent>, notes: ReadonlyArray<NoteEvent> }
    export type Input = {
        // the bundle's module.wasm, the bytes the device on the track runs
        module: Uint8Array<ArrayBuffer>
        clapId: string
        // the plugin's CLAP state the events are laid over: the bundle's state file
        baseState: Uint8Array
        events: Events
        sampleRate: number
        frames: number
        // asked between process calls: true ends the render with `Cancelled`
        cancelled?: Provider<boolean>
        // for checks: the plugin's clocks and random bytes come from this seed. Absent, the real ones, as on the track
        seed?: number
    }
    export type Output = {
        left: Float32Array
        right: Float32Array
        // the plugin's CLAP state after the events and the render
        state: Uint8Array
        // what the plugin reported when it loaded
        params: ReadonlyArray<WclapParamInfo>
        // the discarded process calls that delivered the parameter events before the clip
        settlingCalls: number
    }

    export class Cancelled extends Error {}

    // clap/events.h
    export const NoteOn = 0
    export const NoteOff = 1
    // crates/abi PARAM_KIND_FLOAT: the value is passed to the plugin as it is
    const ParamKindFloat = 2
    const Quantum = 128
    // the bridge's MAX_PARAM_EVENTS: what one process call delivers, the rest stay queued for the next call
    const ParameterEventsPerCall = 128
    // the bridge's MAX_NOTE_EVENTS: what it queues for one process call, the rest it drops without an error
    const NoteEventsPerCall = 128
    // the plugin has no tempo to follow: a stopped transport at the bridge's unit-test tempo
    const Bpm = 120
    const Position = 0
    const Stopped = 0
    const Url = "sound-match:module"
    // a descriptor walk processes no audio: any rate
    const DescribeSampleRate = 48000
    // the bridge's status message when clap.state load returns false
    const RejectedState = "rejected its saved state"
    // offsets in the memory the bridge reads its arguments from and writes the rendered samples to
    const UuidPtr = 0
    const UrlPtr = 16
    const IdPtr = 1024
    const In0 = 2048
    const In1 = In0 + Quantum * 4
    const Out0 = In1 + Quantum * 4
    const Out1 = Out0 + Quantum * 4
    const StatePtr = Out1 + Quantum * 4
    const PageBytes = 65536
    // how often the render yields, so that a `cancel` message can be delivered to the worker
    const YieldEveryChunks = 256
    // the seed is the shim's 32-bit generator state
    const MaxSeed = 0xFFFFFFFF

    const nextTask = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

    const numeric = (value: number | void, call: string): number =>
        typeof value === "number" ? value : panic(`${call} returned no number`)

    type Host = {
        params: ReadonlyArray<WclapParamInfo>, status: Array<WclapStatus>, states: Array<Uint8Array>,
        loads: Array<Promise<unknown>>
    }
    type Instance = {
        memory: WebAssembly.Memory, bridges: WclapBridges, imports: ReturnType<WclapBridges["imports"]>,
        host: Host, handle: number, uuid: string, failed: Provider<Optional<string>>
    }

    // whether `open` failed because clap.state load returned false (contract v2: state/failed)
    export const rejectedState = (error: unknown): boolean => error instanceof Error && error.message.endsWith(RejectedState)

    const callbacksFor = (bundle: WclapBundle, host: Host): WclapHostCallbacks => ({
        loadBundle: () => Promise.resolve(bundle),
        sendGui: EmptyExec,
        sendState: (_uuid, bytes) => {host.states.push(new Uint8Array(bytes))},
        sendParams: (_uuid, params) => {host.params = params.map(param => ({...param}))},
        sendParam: EmptyExec,
        sendHovered: EmptyExec,
        requestGuiResize: EmptyExec,
        requestGuiShow: EmptyExec,
        requestGuiHide: EmptyExec,
        sendStatus: (_uuid, status) => {host.status.push(status)},
        requestSave: EmptyExec,
        track: promise => {host.loads.push(promise)}
    })

    // What the module's factory offers: each plugin's clap_plugin_descriptor id and version
    export const describe = (module: Uint8Array<ArrayBuffer>): Promise<ReadonlyArray<WclapPluginInfo>> => {
        const host: Host = {params: [], status: [], states: [], loads: []}
        const bundle: WclapBundle = {files: [{path: "module.wasm", bytes: module}]}
        const memory = new WebAssembly.Memory({initial: 1})
        return new WclapBridges(memory, DescribeSampleRate, callbacksFor(bundle, host)).describe(Url)
    }

    // A plugin instance that came up holding `state`: the state is handed over before the load, so the bridge loads it
    // during instantiation and reads the parameters after it, as it does for a device on a track.
    const open = async (module: Uint8Array<ArrayBuffer>, clapId: string, state: Uint8Array, sampleRate: number,
                        seed?: number): Promise<Instance> => {
        const memory = new WebAssembly.Memory({initial: Math.ceil((StatePtr + state.length) / PageBytes) + 1})
        const host: Host = {params: [], status: [], states: [], loads: []}
        const bundle: WclapBundle = {files: [{path: "module.wasm", bytes: module}]}
        const bridges = new WclapBridges(memory, sampleRate, callbacksFor(bundle, host), seed)
        const imports = bridges.imports()
        const bytes = new Uint8Array(memory.buffer)
        // the bridge reads 16 raw bytes, the layout of lib-std's UUID.Bytes
        const uuidBytes = UUID.generate()
        bytes.set(uuidBytes, UuidPtr)
        const url = new TextEncoder().encode(Url)
        const id = new TextEncoder().encode(clapId)
        bytes.set(url, UrlPtr)
        bytes.set(id, IdPtr)
        bytes.set(state, StatePtr)
        const failed = (): Optional<string> => host.status.find(status => status.state === "failed")?.message
        const handle = numeric(imports.host_wclap_create(UuidPtr), "host_wclap_create")
        const load = async (): Promise<void> => {
            imports.host_wclap_state_bytes(handle, StatePtr, state.length)
            imports.host_wclap_load(handle, UrlPtr, url.length, IdPtr, id.length)
            await Promise.all(host.loads)
            if (host.status.at(-1)?.state !== "ready") {
                return panic(`the plugin did not load in the worker: ${failed() ?? "no ready status"}`)
            }
            const refusal = host.status.find(status => status.message.endsWith(RejectedState))
            if (isDefined(refusal)) {return panic(refusal.message)}
        }
        await load().catch((error: unknown) => {
            imports.host_wclap_release(handle)
            throw error
        })
        return {memory, bridges, imports, host, handle, uuid: UUID.toString(uuidBytes), failed}
    }

    // What a fresh instance reports for its parameters after it loaded `state`
    export const reportAfterState = async ({module, clapId, state, sampleRate}: {
        module: Uint8Array<ArrayBuffer>, clapId: string, state: Uint8Array, sampleRate: number
    }): Promise<ReadonlyArray<WclapParamInfo>> => {
        const {imports, handle, host} = await open(module, clapId, state, sampleRate)
        imports.host_wclap_release(handle)
        return host.params
    }

    export const render = async (input: Input): Promise<Output> => {
        const {module, clapId, baseState, events, sampleRate, frames, seed} = input
        if (isDefined(seed) && !(Number.isInteger(seed) && seed >= 0 && seed <= MaxSeed)) {
            throw new Error(`the render seed ${seed} is not an integer from 0 to ${MaxSeed}`)
        }
        const {memory, bridges, imports, host, handle, uuid, failed} = await open(module, clapId, baseState, sampleRate, seed)
        const run = async (): Promise<Output> => {
            // the bridge drops an event whose id the plugin did not report, without an error
            const reported = new Set(host.params.map(param => param.id))
            const missing = events.parameters.filter(({param_id}) => !reported.has(param_id))
            if (missing.length > 0) {
                throw new Error(`the plugin does not report ${missing.length} of the model's ${events.parameters.length} `
                    + `parameter ids: ${missing.slice(0, 3).map(({param_id}) => param_id).join(", ")}`)
            }
            // the bridge passes a value as it is
            const ranges = new Map(host.params.map(param => [param.id, param]))
            for (const {param_id, value} of events.parameters) {
                const {min, max} = asDefined(ranges.get(param_id), "reported parameter")
                if (!(value >= min && value <= max)) {
                    throw new Error(`parameter ${param_id} value ${value} is outside the plugin's declared range [${min}, ${max}]`)
                }
            }
            // the bridge keeps one pending value per id and writes at most 128 ids in one process call
            const paramFrames = new Map<number, Set<number>>()
            for (const {param_id, time} of events.parameters) {
                const ids = paramFrames.get(time) ?? new Set<number>()
                if (ids.has(param_id)) {throw new Error(`parameter ${param_id} has two events on frame ${time}: the host delivers one`)}
                paramFrames.set(time, ids.add(param_id))
            }
            const packed = Array.from(paramFrames).find(([time, ids]) => time > 0 && ids.size > ParameterEventsPerCall)
            if (isDefined(packed)) {
                throw new Error(`${packed[1].size} parameter events fall on frame ${packed[0]}: `
                    + `the host delivers at most ${ParameterEventsPerCall} on one frame after the first`)
            }
            const perFrame = new Map<number, number>()
            events.notes.forEach(({time}) => perFrame.set(time, (perFrame.get(time) ?? 0) + 1))
            const crowded = Array.from(perFrame).find(([, count]) => count > NoteEventsPerCall)
            if (isDefined(crowded)) {
                throw new Error(`${crowded[1]} note events fall on frame ${crowded[0]}: `
                    + `the host delivers at most ${NoteEventsPerCall} on one frame`)
            }
            // stable sorts: rows on one frame keep the list's order
            const parameters = [...events.parameters].sort((a, b) => a.time - b.time)
            // the ids whose last event differs from the value the instance held after it loaded the state
            const held = new Map(host.params.map(param => [param.id, param.value]))
            const moved = Array.from(new Map(parameters.map(({param_id, value}) => [param_id, value])))
                .filter(([id, value]) => held.get(id) !== value)
            const atStart = parameters.filter(({time}) => time === 0)
            for (const {param_id, value} of atStart) {
                imports.host_wclap_param(handle, param_id, ParamKindFloat, value, NaN)
            }
            new Float32Array(memory.buffer, In0, Quantum * 2).fill(0)
            // discarded calls deliver the frame-0 parameters, so the clip's frame 0 meets a plugin that ran with them all
            const settlingCalls = Math.max(1, Math.ceil(atStart.length / ParameterEventsPerCall))
            for (let call = 0; call < settlingCalls; call++) {
                if (imports.host_wclap_process(handle, In0, In1, Out0, Out1, Quantum, Bpm, Position, Stopped) !== 1) {
                    throw new Error(`the plugin failed in settling call ${call + 1}: ${failed() ?? "process returned 0"}`)
                }
            }
            const left = new Float32Array(frames)
            const right = new Float32Array(frames)
            // the bridge writes every event at frame 0 of a process call: a call starts at each note's frame
            const notes = [...events.notes].sort((a, b) => a.time - b.time)
            const state = {frame: 0, note: 0, parameter: atStart.length, chunks: 0}
            while (state.frame < frames) {
                if (state.chunks++ % YieldEveryChunks === 0) {
                    await nextTask()
                    if (input.cancelled?.() === true) {throw new Cancelled("cancelled")}
                }
                // a parameter event and a note on one frame reach the plugin in one call, the parameter first
                while (state.parameter < parameters.length && parameters[state.parameter].time <= state.frame) {
                    const {param_id, value} = parameters[state.parameter++]
                    imports.host_wclap_param(handle, param_id, ParamKindFloat, value, NaN)
                }
                while (state.note < notes.length && notes[state.note].time <= state.frame) {
                    const {type, key, velocity, channel, port_index, note_id} = notes[state.note++]
                    imports.host_wclap_note_event(handle, type === NoteOn ? 1 : 0, key, velocity, channel, port_index, note_id)
                }
                const nextNote = state.note < notes.length ? notes[state.note].time : frames
                const nextParameter = state.parameter < parameters.length ? parameters[state.parameter].time : frames
                const until = Math.min(frames, nextNote, nextParameter)
                const count = Math.min(Quantum, until - state.frame)
                const ok = imports.host_wclap_process(handle, In0, In1, Out0, Out1, count, Bpm, Position, Stopped)
                if (ok !== 1) {
                    throw new Error(`the plugin failed to render at frame ${state.frame}: ${failed() ?? "process returned 0"}`)
                }
                left.set(new Float32Array(memory.buffer, Out0, count), state.frame)
                right.set(new Float32Array(memory.buffer, Out1, count), state.frame)
                state.frame += count
            }
            // answered inside the call, through sendState. The bridge reports nothing for a state equal to the one it
            // loaded: that is the answer when no event moved a value, and a failed save when one did
            bridges.saveState(uuid)
            const saved = host.states.at(-1)
            if (!isDefined(saved) && moved.length > 0) {
                return panic(`the plugin saved no state after the events moved ${moved.length} of its parameters`)
            }
            return {left, right, state: saved ?? baseState, params: host.params, settlingCalls}
        }
        return run().finally(() => imports.host_wclap_release(handle))
    }
}
