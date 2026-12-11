import {describe, expect, it} from "vitest"
import {createHash} from "node:crypto"
import {mkdirSync, readFileSync, writeFileSync} from "node:fs"
import {join} from "node:path"
import {BridgeRender} from "./BridgeRender"
import {RenderFixtures} from "./RenderFixtures"

// The render stage against real plugins, under Node: each fixture's module.wasm hosted by openDAW's WclapBridges
// outside the engine, driven with the fixture's match. The suite names no plugin: ids, states, clips and what a
// plugin is known to do are fields of RenderFixtures. A fixture whose files are not here is skipped, and says which.
//   npx vitest run --config vitest.config.ts src/sound-match/BridgeRender.test.ts
//   MEASURE_OUT=<file.json> (the figures, in <file>-<fixture>.json) [DEMO_RENDER=<dir of another host's render>]

const differing = (a: Map<string, number>, b: Map<string, number>): Array<string> =>
    Array.from(new Set([...a.keys(), ...b.keys()]))
        .filter(name => {
            const [x, y] = [a.get(name), b.get(name)]
            return x === undefined || y === undefined || Math.abs(x - y) > 1e-4
        })

// a render against the plugin's arithmetic written a second time: float32 samples of double sums, -120 dBFS
const ReferenceTolerance = 1e-6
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

// A fixture that cannot run is skipped and says so; with SOUND_MATCH_RENDER_REQUIRED=1, set in CI, the suite fails instead
RenderFixtures.all.forEach(fixture => fixture.missing.ifSome(what => {
    const notice = `RENDER STAGE NOT TESTED: ${fixture.name}: missing ${what}`
    if (process.env.SOUND_MATCH_RENDER_REQUIRED === "1") {throw new Error(notice)}
    console.warn(`\n${notice}\n`)
}))

describe.each(RenderFixtures.all.map(fixture => ({
    fixture, title: fixture.missing.mapOr(what => `${fixture.name} (skipped: ${what} is not here)`, fixture.name)
})))("the render stage: $title under openDAW's bridge, outside the engine", ({fixture}) => {
    const ready = fixture.missing.isEmpty()
    const {clapId: ClapId, sampleRate, frames} = fixture
    const manifest = {sampleRate, frames}
    const module = ready ? fixture.module() : new Uint8Array(0)
    const baseState = ready ? fixture.baseState() : new Uint8Array(0)
    const reportedBy = (state: Uint8Array) => BridgeRender.reportAfterState({module, clapId: ClapId, state, sampleRate})
    const publishedEvents = async (): Promise<BridgeRender.Events> => fixture.match(await reportedBy(baseState))
    const input = async (overrides: Partial<BridgeRender.Input> = {}): Promise<BridgeRender.Input> => ({
        module, clapId: ClapId, baseState, events: await publishedEvents(), sampleRate, frames, ...overrides
    })
    const measured: Record<string, unknown> = {}
    const patchParameters = fixture.patch

    // The seed pins the clock and the random bytes the plugin reads (the bridge's WASI shim). A plugin that starts
    // from the clock, as Surge XT does (srand(time(nullptr)), then a random phase per oscillator), repeats under a
    // seed and only under one: this is what lets a check compare a render sample by sample.
    it.skipIf(!ready)("with a seed the render repeats sample by sample, and the seed reaches the plugin", async () => {
        const seeded = async (seed: number) => BridgeRender.render(await input({seed}))
        const distance = (a: BridgeRender.Output, b: BridgeRender.Output): number =>
            Math.max(maxAbsDifference(a.left, b.left), maxAbsDifference(a.right, b.right))
        const first = await seeded(0)
        const again = await seeded(0)
        const other = await seeded(1)
        measured.seedRepeatMaxAbsDifference = distance(first, again)
        measured.seedOtherMaxAbsDifference = distance(first, other)
        measured.seedSha256 = createHash("sha256").update(Buffer.from(first.left.buffer)).update(Buffer.from(first.right.buffer)).digest("hex")
        expect(measured.seedRepeatMaxAbsDifference).toBe(0)
        expect(Buffer.from(first.state).equals(Buffer.from(again.state))).toBe(true)
        expect(rms(first.left)).toBeGreaterThan(1e-3)
        // a plugin that repeats anyway reads neither; one that does not must hear the seed
        if (fixture.repeats) {
            expect(measured.seedOtherMaxAbsDifference).toBe(0)
        } else {
            expect(measured.seedOtherMaxAbsDifference as number).toBeGreaterThan(0)
        }
        // the samples of seed 0, as recorded: the same on every machine, WebAssembly arithmetic is exact
        expect(measured.seedSha256).toBe(fixture.seededSha256)
        await expect(seeded(-1)).rejects.toThrow("the render seed -1 is not an integer from 0 to 4294967295")
        await expect(seeded(0.5)).rejects.toThrow("the render seed 0.5 is not an integer")
    }, 120_000)

    it.skipIf(!ready)("renders the match, reports every id it names and saves a state that holds the predictions", async () => {
        const started = performance.now()
        const first = await BridgeRender.render(await input())
        measured.renderSeconds = (performance.now() - started) / 1000
        // the plugin's own list
        const reported = new Map(first.params.map(param => [param.id, param]))
        measured.reportedParameters = first.params.length
        const published = await publishedEvents()
        measured.publishedIdsReported = published.parameters.filter(({param_id}) => reported.has(param_id)).length
        measured.rangesOtherThanUnit = first.params.filter(({min, max}) => min !== 0 || max !== 1).length
        expect(published.parameters.length).toBe(fixture.parameterEvents)
        expect(measured.publishedIdsReported).toBe(fixture.parameterEvents)
        // the clip: the first note of the match, from its on to its off
        expect(first.left.length).toBe(manifest.frames)
        const {notes} = published
        const opening = notes.find(({type}) => type === BridgeRender.NoteOn) ?? notes[0]
        const closing = notes.find(({type, key, time}) => type === BridgeRender.NoteOff && key === opening.key && time >= opening.time)
        const [on, off] = [opening.time, closing?.time ?? manifest.frames]
        measured.note = {on, off, key: opening.key}
        measured.rmsBeforeNoteOn = rms(first.left.subarray(0, on))
        measured.rmsDuringNote = rms(first.left.subarray(on, off))
        measured.firstNonZeroFrame = first.left.findIndex(value => value !== 0)
        expect(measured.rmsBeforeNoteOn).toBe(0)
        expect(measured.rmsDuringNote as number).toBeGreaterThan(1e-3)
        expect(measured.firstNonZeroFrame as number).toBeGreaterThanOrEqual(on)
        // the state
        expect(Buffer.from(first.state.subarray(0, fixture.stateMagic.length)).toString("latin1")).toBe(fixture.stateMagic)
        measured.stateBytes = first.state.length
        measured.elementsDifferingFromBasePreset = differing(patchParameters(first.state), patchParameters(baseState)).length
        // a second instance given that state reports the predictions as its values: for an id with several events, the last
        const check = await renderWithValues(first.state)
        const held = new Map([...published.parameters].sort((a, b) => a.time - b.time).map(({param_id, value}) => [param_id, value]))
        const worst = Array.from(held).reduce((max, [param_id, value]) =>
            Math.max(max, Math.abs((check.get(param_id) ?? NaN) - value)), 0)
        measured.maxAbsPredictionErrorOnReload = worst
        expect(worst).toBeLessThan(1e-6)
        // the same input again: the same samples, where the plugin repeats
        const again = await BridgeRender.render(await input())
        measured.repeatMaxAbsDifference = Math.max(maxAbsDifference(first.left, again.left), maxAbsDifference(first.right, again.right))
        measured.repeatStateEqual = Buffer.from(first.state).equals(Buffer.from(again.state))
        if (fixture.repeats) {
            expect(measured.repeatMaxAbsDifference).toBe(0)
            expect(measured.repeatStateEqual).toBe(true)
        }
        // against the plugin's arithmetic written a second time: every sample of both channels
        if (fixture.reference.nonEmpty()) {
            const wanted = await fixture.reference.unwrap("reference")(baseState, published, manifest.sampleRate, manifest.frames)
            measured.referenceMaxAbsDifference = Math.max(maxAbsDifference(first.left, wanted.left), maxAbsDifference(first.right, wanted.right))
            measured.referenceRms = rms(wanted.left)
            expect(measured.referenceRms as number).toBeGreaterThan(1e-3)
            expect(measured.referenceMaxAbsDifference as number).toBeLessThan(ReferenceTolerance)
        }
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
            const slug = fixture.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")
            writeFileSync(out.replace(/(\.json)?$/, `-${slug}.json`), `${JSON.stringify(measured, null, 2)}\n`)
        }
    }, 300_000)

    it.skipIf(!ready)("refuses a parameter id the plugin does not report, naming it", async () => {
        const events = await publishedEvents()
        const reported = new Set((await reportedBy(baseState)).map(({id}) => id))
        const unknown = Array.from({length: reported.size + 1}, (_, index) => index + 300).find(id => !reported.has(id)) ?? 0
        const altered = {...events, parameters: [{param_id: unknown, value: 0.5, time: 0}, ...events.parameters.slice(1)]}
        await expect(BridgeRender.render(await input({events: altered, frames: 128}))).rejects.toThrow(
            new RegExp(`does not report 1 of the model's ${fixture.parameterEvents} parameter ids: ${unknown}`))
    }, 120_000)

    const note = (type: number, time: number, velocity: number, overrides: Partial<BridgeRender.NoteEvent> = {}): BridgeRender.NoteEvent =>
        ({type, time, key: 64, velocity, channel: 0, port_index: 0, note_id: -1, ...overrides})
    const firstSound = (samples: Float32Array): number => samples.findIndex(value => Math.abs(value) > 1e-9)
    const short = async (notes: ReadonlyArray<BridgeRender.NoteEvent>, parameters: ReadonlyArray<BridgeRender.ParameterEvent> = []) =>
        BridgeRender.render(await input({events: {parameters, notes}, frames: 44100}))

    it.skipIf(!ready)("refuses a value outside the range the plugin declares for the id", async () => {
        const {parameters} = await publishedEvents()
        const id = parameters[0].param_id
        const {min, max} = (await reportedBy(baseState)).find(param => param.id === id) ?? {min: NaN, max: NaN}
        const literal = (value: number): string => String(value).replace(/[.-]/g, "\\$&")
        await expect(short([], [{param_id: id, value: max + 0.5, time: 0}])).rejects.toThrow(new RegExp(
            `parameter ${id} value ${literal(max + 0.5)} is outside the plugin's declared range \\[${literal(min)}, ${literal(max)}\\]`))
        await expect(short([], [{param_id: id, value: min - 0.1, time: 0}])).rejects.toThrow(/outside the plugin's declared range/)
        await expect(short([], [{param_id: id, value: NaN, time: 0}])).rejects.toThrow(/outside the plugin's declared range/)
    }, 120_000)

    // a parameter event at a later frame is tested where the plugin is seeded and renders repeat: tests/test_render_wclap.py
    it.skipIf(!ready)("refuses two events for one parameter on one frame", async () => {
        const {parameters} = await publishedEvents()
        const id = parameters[0].param_id
        await expect(short([], [{param_id: id, value: 0.2, time: 5}, {param_id: id, value: 0.3, time: 5}]))
            .rejects.toThrow(/has two events on frame 5/)
    }, 120_000)

    // the settling call's 128 frames are not in the clip: a note at frame 0 sounds inside the clip's first block
    it.skipIf(!ready)("renders the clip from frame 0 after the discarded settling call", async () => {
        const {parameters} = await publishedEvents()
        const {left} = await short([note(BridgeRender.NoteOn, 0, 0.5), note(BridgeRender.NoteOff, 20000, 0)], parameters)
        expect(left.length).toBe(44100)
        expect(firstSound(left)).toBeGreaterThanOrEqual(0)
        expect(firstSound(left)).toBeLessThan(fixture.onsetFrames)
    }, 120_000)

    // 300 events need three calls of 128. The match's own are last in the list, so they are in the third; with one clip
    // call of 64 frames after them, they are in the saved state only if the settling calls delivered them.
    // A plugin with fewer than 300 parameters cannot be sent that many on one frame: the test is not defined for it.
    const forMany = fixture.manyParameters ? it.skipIf(!ready) : () => undefined
    forMany("delivers more than 128 parameter events before the clip, 128 a settling call", async () => {
        const published = (await publishedEvents()).parameters.filter(({time}) => time === 0)
        const mine = new Set(published.map(({param_id}) => param_id))
        const reported = await reportedBy(baseState)
        // other parameters, each moved off the value the plugin holds: the bridge sends no event for an unchanged value
        const filler = reported.filter(({id, min, max}) => !mine.has(id) && min === 0 && max === 1).slice(0, 300 - published.length)
            .map(({id, value}) => ({param_id: id, value: value < 0.5 ? value + 0.25 : value - 0.25, time: 0}))
        const parameters = [...filler, ...published]
        expect(parameters.length).toBe(300)
        const out = await BridgeRender.render(await input({events: {parameters, notes: []}, frames: 64}))
        expect(out.settlingCalls).toBe(3)
        const held = await renderWithValues(out.state)
        const worst = published.reduce((max, {param_id, value}) => Math.max(max, Math.abs((held.get(param_id) ?? NaN) - value)), 0)
        expect(worst).toBeLessThan(1e-6)
        expect((await short([], published)).settlingCalls).toBe(1)
        expect((await short([], [...filler.slice(0, 128 - published.length), ...published])).settlingCalls).toBe(1)
        expect((await short([], [...filler.slice(0, 129 - published.length), ...published])).settlingCalls).toBe(2)
        expect((await short([])).settlingCalls).toBe(1)
    }, 300_000)

    it.skipIf(!ready)("renders more than one note pair, each at its frame", async () => {
        const pairs = [note(BridgeRender.NoteOn, 1000, 0.8), note(BridgeRender.NoteOff, 3000, 0),
            note(BridgeRender.NoteOn, 30000, 0.8), note(BridgeRender.NoteOff, 34000, 0)]
        const {left} = await short(pairs)
        const first = firstSound(left)
        expect(first).toBeGreaterThanOrEqual(1000)
        expect(first).toBeLessThan(1000 + fixture.onsetFrames)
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

    it.skipIf(!ready)("refuses more than 128 note events on one frame, and takes 128", async () => {
        const chord = (count: number): Array<BridgeRender.NoteEvent> =>
            Array.from({length: count}, (_, index) => note(BridgeRender.NoteOn, 500, 0.5, {key: index % 128}))
        await expect(short(chord(129)))
            .rejects.toThrow(/129 note events fall on frame 500: the host delivers at most 128 on one frame/)
        const {left} = await short(chord(128))
        expect(left.length).toBe(44100)
        // 129 events over two frames are no crowd
        await expect(short([...chord(128), note(BridgeRender.NoteOff, 501, 0)])).resolves.toBeDefined()
    }, 120_000)

    // a plugin's audio need not repeat sample for sample: sound is compared by where it starts and by level
    it.skipIf(!ready)("starts a note inside the plugin's onset window after its frame, never before it", async () => {
        for (const time of [992, 1000, 1023, 1024]) {
            const {left} = await short([note(BridgeRender.NoteOn, time, 0.5), note(BridgeRender.NoteOff, 20000, 0)])
            const first = firstSound(left)
            expect(first, `note at frame ${time}`).toBeGreaterThanOrEqual(time)
            expect(first, `note at frame ${time}`).toBeLessThan(time + fixture.onsetFrames)
        }
    }, 120_000)

    // Recorded per plugin, not wanted: what a note-on of velocity 0 does is the plugin's own
    it.skipIf(!ready)("passes a note-on of velocity 0 on: it sounds or not as recorded for the plugin", async () => {
        const {left} = await short([note(BridgeRender.NoteOn, 0, 0), note(BridgeRender.NoteOff, 20000, 0)])
        if (fixture.soundsAtVelocityZero) {expect(rms(left)).toBeGreaterThan(1e-3)} else {expect(rms(left)).toBe(0)}
    }, 120_000)

    // contract v2 section 1: state/failed; defined where a refused state is known
    const forRefusal = fixture.refusedState.nonEmpty() ? it.skipIf(!ready) : () => undefined
    forRefusal("names a state the plugin refuses", async () => {
        const state = fixture.refusedState.unwrap("refusedState")
        const refusal = await reportedBy(state).then(() => undefined, (error: unknown) => error)
        expect(BridgeRender.rejectedState(refusal)).toBe(true)
    }, 120_000)

    // a match that moves nothing: the saved state is the one the instance was loaded with
    it.skipIf(!ready)("renders and saves a state when the events move no parameter", async () => {
        const out = await short([note(BridgeRender.NoteOn, 0, 0.5), note(BridgeRender.NoteOff, 20000, 0)])
        expect(differing(patchParameters(out.state), patchParameters(baseState))).toEqual([])
    }, 120_000)

    it.skipIf(!ready)("fails when the module is not a plugin", async () => {
        await expect(BridgeRender.render(await input({module: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), frames: 128})))
            .rejects.toThrow(/did not load in the worker/)
    }, 120_000)

    it.skipIf(!ready)("stops between process calls when cancelled", async () => {
        const calls = {count: 0}
        await expect(BridgeRender.render(await input({cancelled: () => ++calls.count > 1})))
            .rejects.toBeInstanceOf(BridgeRender.Cancelled)
    }, 120_000)

    // the values a fresh instance reports after it loaded `state`, by parameter id
    const renderWithValues = async (state: Uint8Array): Promise<Map<number, number>> =>
        new Map((await reportedBy(state)).map(({id, value}) => [id, value]))
})
