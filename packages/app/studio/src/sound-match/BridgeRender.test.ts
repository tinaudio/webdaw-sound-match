import {describe, expect, it} from "vitest"
import {createHash} from "node:crypto"
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs"
import {gunzipSync} from "node:zlib"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {BridgeRender} from "./BridgeRender"

// The render stage against the real plugin, under Node: the editor bundle's module.wasm hosted by openDAW's
// WclapBridges outside the engine, driven with the published record's match.
// The module is SURGE_MODULE (a module.wasm with the pinned digest; CI fetches it from this repository's release
// sound-match-render-v1) or the one inside the editor bundle (sound-match/surge-xt-webclap/build.sh).
// Without a module or without the preset the suite is skipped and says so; with SOUND_MATCH_RENDER_REQUIRED=1 it fails.
//   npx vitest run --config vitest.config.ts src/sound-match/BridgeRender.test.ts
//   MEASURE_OUT=<file.json> [DEMO_RENDER=<dir of another host's render>]   also writes the figures

const here = fileURLToPath(new URL(".", import.meta.url))
const site = join(here, "../../public/sound-match")
const digestPath = join(site, "plugin-ui/surge-xt-1.3.4.wclap.json")
const ClapId = "com.tinaudio.surge-xt-134"
// the golden module: the module.wasm inside surge-xt-1.3.4.wclap.tgz, and the asset of release sound-match-render-v1
const ModuleSha256 = "1478715fcd43cf741652b795a7309534e08c9d7c37cae782b544a5c513d9dca0"
const modulePath = process.env.SURGE_MODULE ?? ""

// SURGE_MODULE when given, checked against the pin; else module.wasm out of the bundle archive, kept beside the
// system's temporary files under the archive's digest
const moduleBytes = (): Uint8Array<ArrayBuffer> => {
    if (modulePath !== "") {
        const bytes = new Uint8Array(readFileSync(modulePath))
        const digest = createHash("sha256").update(bytes).digest("hex")
        if (digest !== ModuleSha256) {throw new Error(`${modulePath} has SHA-256 ${digest}, not the golden module's ${ModuleSha256}`)}
        return bytes
    }
    const {file, sha256} = JSON.parse(readFileSync(digestPath, "utf8")) as { file: string, sha256: string }
    const cached = join(tmpdir(), `sound-match-module-${sha256}.wasm`)
    if (existsSync(cached)) {return new Uint8Array(readFileSync(cached))}
    const tar = gunzipSync(readFileSync(join(site, "plugin-ui", file)))
    const text = (offset: number, length: number): string =>
        tar.subarray(offset, offset + length).toString("latin1").replace(/\0.*$/, "")
    for (let offset = 0; offset + 512 <= tar.length;) {
        const name = text(offset, 100)
        if (name.length === 0) {break}
        const size = parseInt(text(offset + 124, 12).trim(), 8)
        if (name.endsWith("/module.wasm") || name === "module.wasm") {
            const bytes = new Uint8Array(tar.subarray(offset + 512, offset + 512 + size))
            writeFileSync(cached, bytes)
            return bytes
        }
        offset += 512 + Math.ceil(size / 512) * 512
    }
    throw new Error(`no module.wasm in ${file}`)
}

type Expected = {
    patch: {
        parameters: ReadonlyArray<{ id: number, name: string, value: number }>,
        note: { pitch: number, note_start_and_end: [number, number] }
    }
}

// host policy, as SoundMatch: the clip the prediction is rendered to
const manifest = {sampleRate: 44100, frames: 176400}
const expected = JSON.parse(
    readFileSync(join(here, "../../../../../sound-match/e2e/opendaw/reference-expected.json"), "utf8")) as Expected
// the base patch every bundle's state file is cut from: synth-setter's presets/surge-simple.fxp without its
// 60-byte header. It is not in this repository: SURGE_BASE_PRESET names it
const presetPath = process.env.SURGE_BASE_PRESET ?? ""
const baseState = existsSync(presetPath) ? new Uint8Array(readFileSync(presetPath)).slice(60) : new Uint8Array(0)
// what the training render sent: velocity 100 of 127 on, 0 off
const VelocityOn = 100 / 127

// the published record's match as the two CLAP event lists: its parameters by the name the plugin reports, every
// event at frame 0; its note by the contract's frame rule (floor for on, ceil for off, the last frame at most)
const publishedEvents = async (module: Uint8Array<ArrayBuffer>): Promise<BridgeRender.Events> => {
    const reported = await BridgeRender.reportAfterState({module, clapId: ClapId, state: baseState, sampleRate: manifest.sampleRate})
    const idOf = new Map(reported.map(({id, name}) => [name, id]))
    const {pitch, note_start_and_end: [start, end]} = expected.patch.note
    const last = manifest.frames - 1
    const fields = {key: pitch, channel: 0, port_index: 0, note_id: -1}
    return {
        parameters: expected.patch.parameters.map(({name, value}) => ({param_id: idOf.get(name) as number, value, time: 0})),
        notes: [
            {type: BridgeRender.NoteOn, time: Math.min(Math.floor(start * manifest.sampleRate), last), velocity: VelocityOn, ...fields},
            {type: BridgeRender.NoteOff, time: Math.min(Math.ceil(end * manifest.sampleRate), last), velocity: 0, ...fields}
        ]
    }
}

// Surge's state chunk: the elements under <parameters>, name → value
const patchParameters = (state: Uint8Array): Map<string, string> => {
    const xml = Buffer.from(state).toString("latin1")
    const section = xml.substring(xml.indexOf("<parameters>"), xml.indexOf("</parameters>"))
    return new Map(Array.from(section.matchAll(/<([A-Za-z0-9_]+) type="\d+" value="([^"]*)"/g), ([, name, value]) => [name, value]))
}
const differing = (a: Map<string, string>, b: Map<string, string>): Array<string> =>
    Array.from(new Set([...a.keys(), ...b.keys()]))
        .filter(name => {
            const [x, y] = [a.get(name), b.get(name)]
            return x === undefined || y === undefined || Math.abs(Number(x) - Number(y)) > 1e-4
        })

const rms = (samples: Float32Array): number => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
const maxAbsDifference = (a: Float32Array, b: Float32Array): number =>
    a.reduce((max, value, index) => Math.max(max, Math.abs(value - b[index])), 0)

// dB per third-octave band relative to the loudest
const bandProfile = (samples: Float32Array, sampleRate: number): Array<number> => {
    const size = samples.length
    const edges = Array.from({length: 25}, (_, index) => 50 * 2 ** (index / 3))
    const energy = new Float64Array(edges.length - 1)
    const windowed = Float64Array.from(samples, (value, index) => value * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1))))
    for (let bin = 2; bin < size / 2; bin += 2) {
        const frequency = (bin * sampleRate) / size
        if (frequency < edges[0] || frequency >= edges[edges.length - 1]) {continue}
        const omega = (2 * Math.PI * bin) / size
        const sum = {re: 0, im: 0}
        for (let index = 0; index < size; index++) {
            sum.re += windowed[index] * Math.cos(omega * index)
            sum.im -= windowed[index] * Math.sin(omega * index)
        }
        energy[edges.findIndex((edge, index) => frequency >= edge && frequency < edges[index + 1])] += sum.re * sum.re + sum.im * sum.im
    }
    const db = Array.from(energy, value => 10 * Math.log10(value + 1e-12))
    const top = Math.max(...db)
    return db.map(value => Math.max(value - top, -60))
}
const profileDistance = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number =>
    a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length
// the loudest 8192-frame window of `reference`, taken at the same place from both
const windowsAtLoudest = (reference: Float32Array, other: Float32Array): [Float32Array, Float32Array] => {
    const size = 8192
    const best = {start: 0, energy: -1}
    for (let start = 0; start + size <= reference.length; start += size / 2) {
        const energy = reference.subarray(start, start + size).reduce((sum, value) => sum + value * value, 0)
        if (energy > best.energy) {
            best.start = start
            best.energy = energy
        }
    }
    return [reference.subarray(best.start, best.start + size), other.subarray(best.start, best.start + size)]
}

const missing = [
    ...(modulePath !== "" ? (existsSync(modulePath) ? [] : [`SURGE_MODULE ${modulePath}`]) : existsSync(digestPath) ? [] : ["the plugin module (SURGE_MODULE or the editor bundle)"]),
    ...(existsSync(presetPath) ? [] : ["the base preset (SURGE_BASE_PRESET)"])
]
if (missing.length > 0) {
    const notice = `RENDER STAGE NOT TESTED: missing ${missing.join(" and ")}`
    if (process.env.SOUND_MATCH_RENDER_REQUIRED === "1") {throw new Error(notice)}
    console.warn(`\n${notice}\n`)
}

describe.skipIf(missing.length > 0)("the render stage: the editor module under openDAW's bridge, outside the engine", () => {
    const module = missing.length === 0 ? moduleBytes() : new Uint8Array(0)
    const input = async (overrides: Partial<BridgeRender.Input> = {}): Promise<BridgeRender.Input> => ({
        module, clapId: ClapId, baseState, events: await publishedEvents(module), sampleRate: manifest.sampleRate,
        frames: manifest.frames, ...overrides
    })
    const measured: Record<string, unknown> = {}

    it("renders the published match, reports all 89 ids and saves a state that holds the predictions", async () => {
        const started = performance.now()
        const first = await BridgeRender.render(await input())
        measured.renderSeconds = (performance.now() - started) / 1000
        // the plugin's own list
        const reported = new Map(first.params.map(param => [param.id, param]))
        measured.reportedParameters = first.params.length
        const published = await publishedEvents(module)
        measured.publishedIdsReported = published.parameters.filter(({param_id}) => reported.has(param_id)).length
        measured.rangesOtherThanUnit = first.params.filter(({min, max}) => min !== 0 || max !== 1).length
        expect(measured.publishedIdsReported).toBe(89)
        // the clip
        expect(first.left.length).toBe(manifest.frames)
        const {notes} = await publishedEvents(module)
        const [on, off] = [notes[0].time, notes[1].time]
        measured.note = {on, off, key: notes[0].key}
        measured.rmsBeforeNoteOn = rms(first.left.subarray(0, on))
        measured.rmsDuringNote = rms(first.left.subarray(on, off))
        measured.firstNonZeroFrame = first.left.findIndex(value => value !== 0)
        expect(measured.rmsBeforeNoteOn).toBe(0)
        expect(measured.rmsDuringNote as number).toBeGreaterThan(1e-3)
        expect(measured.firstNonZeroFrame as number).toBeGreaterThanOrEqual(on)
        // the state
        expect(Buffer.from(first.state.subarray(0, 4)).toString("latin1")).toBe("sub3")
        measured.stateBytes = first.state.length
        measured.elementsDifferingFromBasePreset = differing(patchParameters(first.state), patchParameters(baseState)).length
        // a second instance given that state reports the predictions as its values
        const check = await renderWithValues(first.state)
        const events = await publishedEvents(module)
        const worst = events.parameters.reduce((max, {param_id, value}) =>
            Math.max(max, Math.abs((check.get(param_id) ?? NaN) - value)), 0)
        measured.maxAbsPredictionErrorOnReload = worst
        expect(worst).toBeLessThan(1e-6)
        // the same input again: measured, not asserted. This host does not seed the plugin and its renders differ
        const again = await BridgeRender.render(await input())
        measured.repeatMaxAbsDifference = Math.max(maxAbsDifference(first.left, again.left), maxAbsDifference(first.right, again.right))
        measured.repeatStateEqual = Buffer.from(first.state).equals(Buffer.from(again.state))
        // against the demo's engine host, the other binary
        const demo = process.env.DEMO_RENDER
        if (demo !== undefined) {
            const read = (name: string): Float32Array => {
                const bytes = readFileSync(join(demo, name))
                return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
            }
            const [demoLeft, demoState] = [read("left.f32"), new Uint8Array(readFileSync(join(demo, "state.bin")))]
            const [a, b] = windowsAtLoudest(demoLeft, first.left)
            measured.demoHost = {
                bandProfileDistanceDb: profileDistance(bandProfile(a, manifest.sampleRate), bandProfile(b, manifest.sampleRate)),
                maxAbsDifference: maxAbsDifference(demoLeft, first.left),
                rmsDemo: rms(demoLeft), rmsBridge: rms(first.left),
                firstNonZeroFrameDemo: demoLeft.findIndex(value => value !== 0),
                stateElementsDiffering: differing(patchParameters(first.state), patchParameters(demoState)),
                stateElements: patchParameters(first.state).size, demoStateElements: patchParameters(demoState).size
            }
            const [c, d] = windowsAtLoudest(first.left, again.left)
            measured.repeatBandProfileDistanceDb =
                profileDistance(bandProfile(c, manifest.sampleRate), bandProfile(d, manifest.sampleRate))
        }
        const out = process.env.MEASURE_OUT
        if (out !== undefined) {
            mkdirSync(join(out, ".."), {recursive: true})
            writeFileSync(out, `${JSON.stringify(measured, null, 2)}\n`)
        }
    }, 300_000)

    it("refuses a parameter id the plugin does not report, naming it", async () => {
        const events = await publishedEvents(module)
        const altered = {...events, parameters: [{param_id: 320, value: 0.5, time: 0}, ...events.parameters.slice(1)]}
        await expect(BridgeRender.render(await input({events: altered, frames: 128})))
            .rejects.toThrow(/does not report 1 of the model's 89 parameter ids: 320/)
    }, 120_000)

    const note = (type: number, time: number, velocity: number, overrides: Partial<BridgeRender.NoteEvent> = {}): BridgeRender.NoteEvent =>
        ({type, time, key: 64, velocity, channel: 0, port_index: 0, note_id: -1, ...overrides})
    const firstSound = (samples: Float32Array): number => samples.findIndex(value => Math.abs(value) > 1e-9)
    const short = async (notes: ReadonlyArray<BridgeRender.NoteEvent>, parameters: ReadonlyArray<BridgeRender.ParameterEvent> = []) =>
        BridgeRender.render(await input({events: {parameters, notes}, frames: 44100}))

    it("refuses a value outside the range the plugin declares for the id", async () => {
        const {parameters} = await publishedEvents(module)
        const id = parameters[0].param_id
        await expect(short([], [{param_id: id, value: 1.5, time: 0}]))
            .rejects.toThrow(new RegExp(`parameter ${id} value 1\\.5 is outside the plugin's declared range \\[0, 1\\]`))
        await expect(short([], [{param_id: id, value: -0.1, time: 0}])).rejects.toThrow(/outside the plugin's declared range/)
        await expect(short([], [{param_id: id, value: NaN, time: 0}])).rejects.toThrow(/outside the plugin's declared range/)
    }, 120_000)

    // a parameter event at a later frame needs repeatable renders: tested in synth-setter (tests/test_render_wclap.py)
    it("refuses two events for one parameter on one frame", async () => {
        const {parameters} = await publishedEvents(module)
        const id = parameters[0].param_id
        await expect(short([], [{param_id: id, value: 0.2, time: 5}, {param_id: id, value: 0.3, time: 5}]))
            .rejects.toThrow(/has two events on frame 5/)
    }, 120_000)

    // the settling call's 128 frames are not in the clip: a note at frame 0 sounds inside the clip's first block
    it("renders the clip from frame 0 after the discarded settling call", async () => {
        const {parameters} = await publishedEvents(module)
        const {left} = await short([note(BridgeRender.NoteOn, 0, 0.5), note(BridgeRender.NoteOff, 20000, 0)], parameters)
        expect(left.length).toBe(44100)
        expect(firstSound(left)).toBeGreaterThanOrEqual(0)
        expect(firstSound(left)).toBeLessThan(32)
    }, 120_000)

    // 300 events need three settling calls. The model's 89 are last in the list: they are in the saved state only
    // if the settling calls delivered them all.
    it("delivers more than 128 parameter events before the clip, 128 a settling call", async () => {
        const published = (await publishedEvents(module)).parameters
        const mine = new Set(published.map(({param_id}) => param_id))
        const reported = await BridgeRender.reportAfterState({module, clapId: ClapId, state: baseState, sampleRate: manifest.sampleRate})
        // other parameters, each moved off the value the plugin holds: the bridge sends no event for an unchanged value
        const filler = reported.filter(({id, min, max}) => !mine.has(id) && min === 0 && max === 1).slice(0, 211)
            .map(({id, value}) => ({param_id: id, value: value < 0.5 ? value + 0.25 : value - 0.25, time: 0}))
        const parameters = [...filler, ...published]
        expect(parameters.length).toBe(300)
        const out = await BridgeRender.render(await input({events: {parameters, notes: []}, frames: 64}))
        expect(out.settlingCalls).toBe(3)
        const held = await renderWithValues(out.state)
        const worst = published.reduce((max, {param_id, value}) => Math.max(max, Math.abs((held.get(param_id) ?? NaN) - value)), 0)
        expect(worst).toBeLessThan(1e-6)
        expect((await short([], published)).settlingCalls).toBe(1)
        expect((await short([], [...filler.slice(0, 39), ...published])).settlingCalls).toBe(1)
        expect((await short([], [...filler.slice(0, 40), ...published])).settlingCalls).toBe(2)
        expect((await short([])).settlingCalls).toBe(1)
    }, 300_000)

    it("renders more than one note pair, each at its frame", async () => {
        const pairs = [note(BridgeRender.NoteOn, 1000, 0.8), note(BridgeRender.NoteOff, 3000, 0),
            note(BridgeRender.NoteOn, 30000, 0.8), note(BridgeRender.NoteOff, 34000, 0)]
        const {left} = await short(pairs)
        const first = firstSound(left)
        expect(first).toBeGreaterThanOrEqual(1000)
        expect(first).toBeLessThan(1032)
        // the first note has died away well before the second starts
        expect(rms(left.subarray(20000, 30000))).toBeLessThan(1e-6)
        const second = 20000 + left.subarray(20000).findIndex(value => Math.abs(value) > 1e-4)
        expect(second).toBeGreaterThanOrEqual(30000)
        expect(second).toBeLessThan(30064)
        expect(rms(left.subarray(30000, 34000))).toBeGreaterThan(1e-2)
        // without the second pair the same span is silent
        const alone = await short(pairs.slice(0, 2))
        expect(rms(alone.left.subarray(30000, 34000))).toBeLessThan(1e-6)
    }, 120_000)

    it("refuses more than 128 note events on one frame, and takes 128", async () => {
        const chord = (count: number): Array<BridgeRender.NoteEvent> =>
            Array.from({length: count}, (_, index) => note(BridgeRender.NoteOn, 500, 0.5, {key: index % 128}))
        await expect(short(chord(129)))
            .rejects.toThrow(/129 note events fall on frame 500: the host delivers at most 128 on one frame/)
        const {left} = await short(chord(128))
        expect(left.length).toBe(44100)
        // 129 events over two frames are no crowd
        await expect(short([...chord(128), note(BridgeRender.NoteOff, 501, 0)])).resolves.toBeDefined()
    }, 120_000)

    // Surge's audio is not the same sample for sample from run to run: sound is compared by where it starts and by level
    it("starts a note inside the 32-frame block after its frame, never before it", async () => {
        for (const time of [992, 1000, 1023, 1024]) {
            const {left} = await short([note(BridgeRender.NoteOn, time, 0.5), note(BridgeRender.NoteOff, 20000, 0)])
            const first = firstSound(left)
            expect(first, `note at frame ${time}`).toBeGreaterThanOrEqual(time)
            expect(first, `note at frame ${time}`).toBeLessThan(time + 32)
        }
    }, 120_000)

    // Measured, not wanted. The level does not follow velocity beyond the run-to-run spread, so only sounding is asserted.
    it("sounds a note-on of velocity 0, unlike the demo's host", async () => {
        const {left} = await short([note(BridgeRender.NoteOn, 0, 0), note(BridgeRender.NoteOff, 20000, 0)])
        expect(rms(left)).toBeGreaterThan(1e-3)
    }, 120_000)

    it("fails when the module is not a plugin", async () => {
        await expect(BridgeRender.render(await input({module: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), frames: 128})))
            .rejects.toThrow(/did not load in the worker/)
    }, 120_000)

    it("stops between process calls when cancelled", async () => {
        const calls = {count: 0}
        await expect(BridgeRender.render(await input({cancelled: () => ++calls.count > 1})))
            .rejects.toBeInstanceOf(BridgeRender.Cancelled)
    }, 120_000)

    // the values a fresh instance reports after it loaded `state`, by parameter id
    const renderWithValues = async (state: Uint8Array): Promise<Map<number, number>> => {
        const probe = await BridgeRender.reportAfterState({module, clapId: ClapId, state, sampleRate: manifest.sampleRate})
        return new Map(probe.map(({id, value}) => [id, value]))
    }
})
