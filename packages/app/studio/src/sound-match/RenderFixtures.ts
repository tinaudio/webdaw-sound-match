import {createHash} from "node:crypto"
import {existsSync, readFileSync, writeFileSync} from "node:fs"
import {gunzipSync} from "node:zlib"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath, pathToFileURL} from "node:url"
import {Func, isAbsent, isDefined, Option, panic, Provider} from "@opendaw/lib-std"
import {WclapParamInfo} from "@opendaw/studio-adapters"
import {BridgeRender} from "./BridgeRender"

// The plugins the render-stage suite runs (BridgeRender.test.ts). Everything the suite knows about a plugin is a
// field here: the suite itself names none.
export namespace RenderFixtures {
    export type Stereo = { left: Float32Array, right: Float32Array }
    export type Fixture = {
        name: string
        // what the fixture needs and does not find, None when it can run
        missing: Option<string>
        clapId: string
        // the clip its match is rendered to
        sampleRate: number
        frames: number
        module: Provider<Uint8Array<ArrayBuffer>>
        // the CLAP state an instance starts from: what a bundle carries as its state file
        baseState: Provider<Uint8Array>
        // a match as the two event lists, its parameters found among what the plugin reports
        match: Func<ReadonlyArray<WclapParamInfo>, Promise<BridgeRender.Events>>
        // how many parameter events the match holds
        parameterEvents: number
        // the first bytes of a state the plugin saves
        stateMagic: string
        // a saved state's values by name, for telling two states apart
        patch: Func<Uint8Array, Map<string, number>>
        // a state the plugin refuses, None where no such state is known
        refusedState: Option<Uint8Array>
        // whether it reports the 300 unit-range parameters that one frame's worth of three settling calls needs
        manyParameters: boolean
        // a note is heard within this many frames after its own
        onsetFrames: number
        // recorded, not wanted: whether a note-on of velocity 0 sounds
        soundsAtVelocityZero: boolean
        // whether two renders of one input are the same samples
        repeats: boolean
        // sha256 of the left then the right float32 samples of the match rendered with seed 0
        seededSha256: string
        // what the plugin must render, where its arithmetic is written a second time
        reference: Option<(state: Uint8Array, events: BridgeRender.Events, sampleRate: number, frames: number) => Promise<Stereo>>
    }

    const here = fileURLToPath(new URL(".", import.meta.url))
    const site = join(here, "../../public/sound-match")
    const soundMatch = join(here, "../../../../../sound-match")
    // contract v2 section 3: floor for a note on, ceil for a note off, the last frame at most
    const frameOf = (seconds: number, up: boolean, sampleRate: number, frames: number): number =>
        Math.min((up ? Math.ceil : Math.floor)(seconds * sampleRate), frames - 1)

    // module.wasm out of a bundle archive, kept beside the system's temporary files under the archive's digest
    const moduleOf = (digestPath: string): Uint8Array<ArrayBuffer> => {
        const {file, sha256}: { file: string, sha256: string } = JSON.parse(readFileSync(digestPath, "utf8"))
        const cached = join(tmpdir(), `sound-match-module-${sha256}.wasm`)
        if (existsSync(cached)) {return new Uint8Array(readFileSync(cached))}
        const tar = gunzipSync(readFileSync(join(digestPath, "..", file)))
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
        return panic(`no module.wasm in ${file}`)
    }

    type Published = {
        patch: {
            parameters: ReadonlyArray<{ id: number, name: string, value: number }>,
            note: { pitch: number, note_start_and_end: [number, number] }
        }
    }

    type Row = { clapId: string, clip: { sampleRate: number, frames: number } }

    // Surge XT 1.3.4. Its module is SURGE_MODULE, a bare module.wasm with the golden digest (CI fetches it from the
    // release sound-match/render.pin names), or the one inside the editor bundle, which is build output
    // (sound-match/surge-xt-webclap/build.sh). The base patch is synth-setter's presets/surge-simple.fxp, named by
    // SURGE_BASE_PRESET. None of the three is in this repository. Its CLAP id is the one the build's digest file
    // names, or the build's own with a bare module; its clip the one that id has in the studio's registry.
    const surge = (): Fixture => {
        const digestPath = join(site, "plugin-ui/surge-xt-1.3.4.wclap.json")
        const presetPath = process.env.SURGE_BASE_PRESET ?? ""
        const modulePath = process.env.SURGE_MODULE ?? ""
        // the module.wasm inside the archive plugin.pin names, and the asset of the release render.pin names
        const ModuleSha256 = readFileSync(join(soundMatch, "render.pin"), "utf8").match(/^moduleSha256=(\w+)$/m)?.[1]
            ?? panic("sound-match/render.pin names no module")
        const bare = (): Uint8Array<ArrayBuffer> => {
            const bytes = new Uint8Array(readFileSync(modulePath))
            const digest = createHash("sha256").update(bytes).digest("hex")
            return digest === ModuleSha256 ? bytes
                : panic(`${modulePath} has SHA-256 ${digest}, not the golden module's ${ModuleSha256}`)
        }
        const built = modulePath !== "" ? existsSync(modulePath) : existsSync(digestPath)
        const clapId: string = !built ? ""
            : modulePath !== "" ? "com.tinaudio.surge-xt-134" : JSON.parse(readFileSync(digestPath, "utf8")).clapId
        const rows: ReadonlyArray<Row> = JSON.parse(readFileSync(join(site, "synths.json"), "utf8"))
        const {sampleRate, frames} = rows.find(row => row.clapId === clapId)?.clip
            ?? (built ? panic(`synths.json has no row for ${clapId}`) : {sampleRate: 0, frames: 0})
        // an .fxp file: the CLAP state follows its 60-byte header
        const FxpHeaderBytes = 60
        // what the training render sent: velocity 100 of 127 on, 0 off
        const VelocityOn = 100 / 127
        // the state chunk: the elements under <parameters>, name → value
        const patch = (state: Uint8Array): Map<string, number> => {
            const xml = Buffer.from(state).toString("latin1")
            const section = xml.substring(xml.indexOf("<parameters>"), xml.indexOf("</parameters>"))
            return new Map(Array.from(section.matchAll(/<([A-Za-z0-9_]+) type="\d+" value="([^"]*)"/g),
                ([, name, value]) => [name, Number(value)]))
        }
        // the published record's match: its parameters by the name the plugin reports, every event at frame 0
        const match = async (reported: ReadonlyArray<WclapParamInfo>): Promise<BridgeRender.Events> => {
            const published: Published = JSON.parse(readFileSync(join(soundMatch, "e2e/opendaw/reference-expected.json"), "utf8"))
            const idOf = new Map(reported.map(({id, name}) => [name, id]))
            const {pitch, note_start_and_end: [start, end]} = published.patch.note
            const fields = {key: pitch, channel: 0, port_index: 0, note_id: -1}
            return {
                parameters: published.patch.parameters.map(({name, value}) =>
                    ({param_id: idOf.get(name) ?? panic(`the plugin reports no ${name}`), value, time: 0})),
                notes: [
                    {type: BridgeRender.NoteOn, time: frameOf(start, false, sampleRate, frames), velocity: VelocityOn, ...fields},
                    {type: BridgeRender.NoteOff, time: frameOf(end, true, sampleRate, frames), velocity: 0, ...fields}
                ]
            }
        }
        return {
            name: "Surge XT 1.3.4",
            missing: !built ? Option.wrap(modulePath !== "" ? `SURGE_MODULE ${modulePath}` : "the plugin module (SURGE_MODULE or the editor bundle)")
                : !existsSync(presetPath) ? Option.wrap("the base preset (SURGE_BASE_PRESET)") : Option.None,
            clapId, sampleRate, frames,
            module: () => modulePath !== "" ? bare() : moduleOf(digestPath),
            baseState: () => new Uint8Array(readFileSync(presetPath)).slice(FxpHeaderBytes),
            match, parameterEvents: 89, stateMagic: "sub3", patch, refusedState: Option.None, manyParameters: true,
            // its 32-frame block
            onsetFrames: 32,
            // the demo's host released such a note, this build sounds it
            soundsAtVelocityZero: true,
            // its oscillators start at phases taken from the clock
            repeats: false,
            seededSha256: "5cc30ddf9950401cacb2272159d0eea6b9c5d73b2f60ec242c2721208435cd34",
            reference: Option.None
        }
    }

    type ReedColumns = {
        param_id: ReadonlyArray<number>, param_time: ReadonlyArray<number>, param_value: ReadonlyArray<number>,
        note_type: ReadonlyArray<number>, note_key: ReadonlyArray<number>, note_channel: ReadonlyArray<number>,
        note_port_index: ReadonlyArray<number>, note_id: ReadonlyArray<number>, note_time: ReadonlyArray<number>,
        note_velocity: ReadonlyArray<number>
    }
    type ReedModule = {
        ClapId: string
        decodeState: Func<Uint8Array, Map<number, number>>
        predict: Func<Float32Array, ReedColumns>
        render: (state: Map<number, number>, events: BridgeRender.Events, sampleRate: number, frames: number) => Stereo
    }

    // Reed (sound-match/reed): a seven-parameter instrument with a binary state, committed with its source
    const reed = (): Fixture => {
        const [sampleRate, frames] = [48000, 72000]
        const arithmetic: Promise<ReedModule> = import(/* @vite-ignore */ pathToFileURL(join(soundMatch, "reed/reed.mjs")).href)
        // what the Reed bundle's graph returns for a 440 Hz tone, by the contract's frame rule
        const match = async (reported: ReadonlyArray<WclapParamInfo>): Promise<BridgeRender.Events> => {
            const tone = Float32Array.from({length: 16000}, (_, index) => 0.4 * Math.sin(2 * Math.PI * 440 * index / 16000))
            const columns = (await arithmetic).predict(tone)
            const absent = columns.param_id.find(id => isAbsent(reported.find(param => param.id === id)))
            if (isDefined(absent)) {return panic(`the plugin reports no ${absent}`)}
            return {
                parameters: columns.param_id.map((id, row) => ({
                    param_id: id, value: columns.param_value[row], time: frameOf(columns.param_time[row], false, sampleRate, frames)
                })),
                notes: columns.note_type.map((type, row) => ({
                    type, time: frameOf(columns.note_time[row], type === BridgeRender.NoteOff, sampleRate, frames),
                    key: columns.note_key[row], velocity: columns.note_velocity[row], channel: columns.note_channel[row],
                    port_index: columns.note_port_index[row], note_id: columns.note_id[row]
                }))
            }
        }
        return {
            name: "Reed",
            missing: Option.None,
            clapId: "test.sound-match.reed", sampleRate, frames,
            module: () => new Uint8Array(readFileSync(join(soundMatch, "reed/reed.wasm"))),
            baseState: () => new Uint8Array(readFileSync(join(soundMatch, "reed/bundle/state.bin"))),
            match, parameterEvents: 7, stateMagic: "REED",
            patch: state => {
                const view = new DataView(state.buffer, state.byteOffset, state.byteLength)
                return new Map(Array.from({length: view.getUint32(8, true)}, (_, row) =>
                    [String(view.getUint32(12 + row * 12, true)), view.getFloat64(16 + row * 12, true)]))
            },
            refusedState: Option.wrap(new TextEncoder().encode("not a Reed state")),
            manyParameters: false,
            // a voice starts at phase 0: its first sample is 0, its second is not
            onsetFrames: 2,
            soundsAtVelocityZero: false,
            repeats: true,
            seededSha256: "cd495bf5c96a011cf246b138f20a1f4d9a0305014501f2e21d432d840998f0c3",
            reference: Option.wrap(async (state, events, rate, length) => {
                const {decodeState, render} = await arithmetic
                return render(decodeState(state), events, rate, length)
            })
        }
    }

    export const all: ReadonlyArray<Fixture> = [surge(), reed()]
}
