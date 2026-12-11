import {afterAll, describe, expect, it} from "vitest"
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs"
import {gunzipSync} from "node:zlib"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {isDefined, Optional} from "@opendaw/lib-std"
import {BridgeRender} from "./BridgeRender"

// Two builds of the editor bundle side by side, under Node: what the model relies on must be the same in both.
// Each archive's module.wasm is hosted as BridgeRender.test.ts hosts it. Skipped unless both archives are named.
// Local only: CI has neither archive and leaves this file out of its run, where a skipped test fails the job.
//   PLUGIN_OLD=<archive> PLUGIN_NEW=<archive> SURGE_BASE_PRESET=<synth-setter's presets/surge-simple.fxp>
//   [MATCH_RECORD=<a record written by e2e/opendaw/v2-match.mjs --out>]   its events are rendered by both builds
//   [WAVETABLE_PATCHES=<a.fxp>:<b.fxp>]   Surge patches whose first oscillator is a wavetable, played by both builds
//   [COMPARE_OUT=<file.json>]             the figures
//   npx vitest run --config vitest.config.ts src/sound-match/PluginCompare.test.ts
//
// The bounds, set before any run. Surge starts its oscillators at random phases, so two renders of one build differ
// sample by sample (BridgeRender.test.ts measures it) and a sample bound would test nothing. Each input is rendered
// Renders times by each build and scored with the checks' own metric, the third-octave profile distance (lib.mjs):
//   descriptor, parameter list, saved state   equal
//   profile                                   mean distance new to old <= mean distance old to old + ProfileSlackDb
//   level                                     the builds' mean RMS within LevelSlackDb of each other
// The sample differences are written to the figures and bound nothing.
const Renders = 4
const ProfileSlackDb = 0.5
const LevelSlackDb = 0.5

const here = fileURLToPath(new URL(".", import.meta.url))
const ClapId = "com.tinaudio.surge-xt-134"
const Version = "1.3.4"
const [oldPath, newPath, presetPath] = [process.env.PLUGIN_OLD ?? "", process.env.PLUGIN_NEW ?? "", process.env.SURGE_BASE_PRESET ?? ""]
const FxpHeaderBytes = 60
const WavetableOscillator = "2"

const moduleOf = (archive: string): Uint8Array<ArrayBuffer> => {
    const tar = gunzipSync(readFileSync(archive))
    const text = (offset: number, length: number): string =>
        tar.subarray(offset, offset + length).toString("latin1").replace(/\0.*$/, "")
    for (let offset = 0; offset + 512 <= tar.length;) {
        const name = text(offset, 100)
        if (name.length === 0) {break}
        const size = parseInt(text(offset + 124, 12).trim(), 8)
        if (name.endsWith("/module.wasm")) {return new Uint8Array(tar.subarray(offset + 512, offset + 512 + size))}
        offset += 512 + Math.ceil(size / 512) * 512
    }
    throw new Error(`no module.wasm in ${archive}`)
}

type Expected = {
    patch: {
        parameters: ReadonlyArray<{ id: number, name: string, value: number }>,
        note: { pitch: number, note_start_and_end: [number, number] }
    }
}
type MatchRecord = { events: BridgeRender.Events, sampleRate: number, frames: number }
type Clip = { left: Float32Array, right: Float32Array, state: Uint8Array }

const rms = (samples: Float32Array): number => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
const mean = (values: ReadonlyArray<number>): number => values.reduce((sum, value) => sum + value, 0) / values.length
const maxAbsDifference = (a: Clip, b: Clip): number => [[a.left, b.left], [a.right, b.right]]
    .reduce((most, [x, y]) => x.reduce((max, value, index) => Math.max(max, Math.abs(value - y[index])), most), 0)
// sound-match/e2e/opendaw/lib.mjs fft, bandProfile and profileDistance, on the left channel
const fft = (re: Float64Array, im: Float64Array): void => {
    const size = re.length
    for (let index = 1, reversed = 0; index < size; index++) {
        let bit = size >> 1
        for (; (reversed & bit) !== 0; bit >>= 1) {reversed ^= bit}
        reversed ^= bit
        if (index < reversed) {
            [re[index], re[reversed]] = [re[reversed], re[index]];
            [im[index], im[reversed]] = [im[reversed], im[index]]
        }
    }
    for (let length = 2; length <= size; length <<= 1) {
        const angle = (-2 * Math.PI) / length
        for (let start = 0; start < size; start += length) {
            for (let offset = 0; offset < length / 2; offset++) {
                const [cos, sin] = [Math.cos(angle * offset), Math.sin(angle * offset)]
                const [low, high] = [start + offset, start + offset + length / 2]
                const [x, y] = [re[high] * cos - im[high] * sin, re[high] * sin + im[high] * cos]
                re[high] = re[low] - x
                im[high] = im[low] - y
                re[low] += x
                im[low] += y
            }
        }
    }
}
const bandProfile = (samples: Float32Array, sampleRate: number): Array<number> => {
    const [size, hop] = [8192, 4096]
    const edges = Array.from({length: 25}, (_, index) => 50 * 2 ** (index / 3))
    const energy = new Float64Array(edges.length - 1)
    for (let start = 0; start + size <= samples.length; start += hop) {
        const re = Float64Array.from({length: size}, (_, index) =>
            samples[start + index] * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (size - 1))))
        const im = new Float64Array(size)
        fft(re, im)
        for (let bin = 1; bin < size / 2; bin++) {
            const frequency = (bin * sampleRate) / size
            if (frequency < edges[0] || frequency >= edges[edges.length - 1]) {continue}
            energy[Math.min(energy.length - 1, Math.floor(3 * Math.log2(frequency / 50)))] += re[bin] * re[bin] + im[bin] * im[bin]
        }
    }
    const db = Array.from(energy, value => 10 * Math.log10(value + 1e-12))
    const top = Math.max(...db)
    return db.map(value => Math.max(value - top, -60))
}
const profileDistance = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number =>
    a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length
const stateValue = (state: Uint8Array, name: string): Optional<string> =>
    Buffer.from(state).toString("latin1").match(new RegExp(`<${name} type="\\d+" value="([^"]*)"`))?.[1]

describe.skipIf(!existsSync(oldPath) || !existsSync(newPath) || !existsSync(presetPath))("two builds of the editor bundle: what the model relies on is the same", () => {
    const skipped = !existsSync(oldPath) || !existsSync(newPath)
    const [older, newer] = skipped ? [new Uint8Array(0), new Uint8Array(0)] : [moduleOf(oldPath), moduleOf(newPath)]
    const baseState = existsSync(presetPath) ? new Uint8Array(readFileSync(presetPath)).slice(FxpHeaderBytes) : new Uint8Array(0)
    const expected = JSON.parse(
        readFileSync(join(here, "../../../../../sound-match/e2e/opendaw/reference-expected.json"), "utf8")) as Expected
    const measured: Record<string, unknown> = {old: oldPath, new: newPath, moduleBytes: {old: older.length, new: newer.length}}
    afterAll(() => {
        const out = process.env.COMPARE_OUT
        if (!isDefined(out)) {return}
        mkdirSync(join(out, ".."), {recursive: true})
        writeFileSync(out, `${JSON.stringify(measured, null, 2)}\n`)
    })

    // one input through each build Renders times, held to the bounds above
    const compare = async (label: string, input: Omit<BridgeRender.Input, "module" | "clapId">): Promise<void> => {
        const render = async (module: Uint8Array<ArrayBuffer>): Promise<Array<Clip>> => {
            const clips: Array<Clip> = []
            for (let index = 0; index < Renders; index++) {clips.push(await BridgeRender.render({...input, module, clapId: ClapId}))}
            return clips
        }
        const [olds, news] = [await render(older), await render(newer)]
        const profile = (clip: Clip): Array<number> => bandProfile(clip.left, input.sampleRate)
        const [oldProfiles, newProfiles] = [olds.map(profile), news.map(profile)]
        const within = oldProfiles.flatMap((one, index) => oldProfiles.slice(index + 1).map(other => profileDistance(one, other)))
        const across = newProfiles.flatMap(one => oldProfiles.map(other => profileDistance(one, other)))
        const [rmsOld, rmsNew] = [mean(olds.map(clip => rms(clip.left))), mean(news.map(clip => rms(clip.left)))]
        const figures = {
            frames: input.frames, renders: Renders, rmsOld, rmsNew,
            levelDifferenceDb: 20 * Math.log10(rmsNew / rmsOld),
            profileOldToOldDb: {mean: mean(within), max: Math.max(...within)},
            profileNewToOldDb: {mean: mean(across), max: Math.max(...across)},
            maxAbsDifferenceOldToOld: maxAbsDifference(olds[0], olds[1]),
            maxAbsDifferenceNewToOld: maxAbsDifference(olds[0], news[0]),
            stateBytes: {old: olds[0].state.length, new: news[0].state.length},
            statesEqual: [...olds, ...news].every(clip => Buffer.from(clip.state).equals(Buffer.from(olds[0].state))),
            firstOscillatorType: stateValue(news[0].state, "a_osc1_type")
        }
        measured[label] = figures
        expect(rmsOld).toBeGreaterThan(1e-3)
        expect(figures.statesEqual).toBe(true)
        expect(figures.profileNewToOldDb.mean).toBeLessThanOrEqual(figures.profileOldToOldDb.mean + ProfileSlackDb)
        expect(Math.abs(figures.levelDifferenceDb)).toBeLessThanOrEqual(LevelSlackDb)
    }

    it("offers the same plugin: CLAP id and version", async () => {
        const [a, b] = [await BridgeRender.describe(older), await BridgeRender.describe(newer)]
        measured.descriptor = {old: a, new: b}
        expect(b).toEqual(a)
        expect(b.map(({clapId, version}) => [clapId, version])).toEqual([[ClapId, Version]])
    }, 120_000)

    it("reports the same parameters, the 89 the model predicts among them with the same ranges", async () => {
        const report = (module: Uint8Array<ArrayBuffer>) =>
            BridgeRender.reportAfterState({module, clapId: ClapId, state: baseState, sampleRate: 44100})
        const [a, b] = [await report(older), await report(newer)]
        const byName = new Map(b.map(param => [param.name, param]))
        const predicted = expected.patch.parameters.map(({name}) => byName.get(name))
        measured.parameters = {
            old: a.length, new: b.length, predicted: predicted.length,
            predictedReportedByNew: predicted.filter(param => isDefined(param)).length,
            predictedRanges: Array.from(new Set(predicted.map(param => `[${param?.min}, ${param?.max}]`)))
        }
        // id, name, module, min, max, default, value after the base preset and flags of every parameter
        expect(b).toEqual(a)
        expect(measured.parameters).toMatchObject({predicted: 89, predictedReportedByNew: 89})
    }, 120_000)

    it("renders the published match alike", async () => {
        const reported = await BridgeRender.reportAfterState({module: older, clapId: ClapId, state: baseState, sampleRate: 44100})
        const idOf = new Map(reported.map(({id, name}) => [name, id]))
        const {pitch, note_start_and_end: [start, end]} = expected.patch.note
        const [sampleRate, frames] = [44100, 176400]
        const fields = {key: pitch, velocity: 100 / 127, channel: 0, port_index: 0, note_id: -1}
        await compare("publishedMatch", {
            baseState, sampleRate, frames,
            events: {
                parameters: expected.patch.parameters.map(({name, value}) => ({param_id: idOf.get(name) as number, value, time: 0})),
                notes: [
                    {...fields, type: BridgeRender.NoteOn, time: Math.floor(start * sampleRate)},
                    {...fields, type: BridgeRender.NoteOff, time: Math.ceil(end * sampleRate), velocity: 0}
                ]
            }
        })
    }, 300_000)

    const recordPath = process.env.MATCH_RECORD ?? ""
    it.skipIf(!existsSync(recordPath))("renders a browser match's events alike", async () => {
        const {events, sampleRate, frames} = JSON.parse(readFileSync(recordPath, "utf8")) as MatchRecord
        await compare("browserMatch", {baseState, events, sampleRate, frames})
    }, 300_000)

    const patches = (process.env.WAVETABLE_PATCHES ?? "").split(":").filter(path => existsSync(path))
    it.skipIf(patches.length === 0)("plays a patch whose oscillator is a wavetable alike", async () => {
        const fields = {key: 60, channel: 0, port_index: 0, note_id: -1}
        for (const path of patches) {
            const state = new Uint8Array(readFileSync(path)).slice(FxpHeaderBytes)
            expect(stateValue(state, "a_osc1_type")).toBe(WavetableOscillator)
            await compare(`wavetable ${path.split("/").slice(-3).join("/")}`, {
                baseState: state, sampleRate: 44100, frames: 88200,
                events: {
                    parameters: [],
                    notes: [
                        {...fields, type: BridgeRender.NoteOn, time: 4410, velocity: 100 / 127},
                        {...fields, type: BridgeRender.NoteOff, time: 66150, velocity: 0}
                    ]
                }
            })
            expect((measured[`wavetable ${path.split("/").slice(-3).join("/")}`] as { firstOscillatorType: string }).firstOscillatorType)
                .toBe(WavetableOscillator)
        }
    }, 600_000)
})
