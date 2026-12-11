import {Option} from "@opendaw/lib-std"

// Whether a match can be heard, read from its note events and its rendered clip alone
export namespace Verdict {
    export type Note = { type: number, time: number, key: number, channel: number, port_index: number, note_id: number }
    export type Span = { on: number, off: number }
    // -60 dBFS: the peak below which a clip plays nothing a user hears
    export const SilentPeak = 1e-3
    // clap/events.h
    const NoteOn = 0

    // Each note on with the note off that ends it, in seconds; a note left open ends with the clip
    export const spans = (notes: ReadonlyArray<Note>, sampleRate: number, frames: number): ReadonlyArray<Span> => {
        const same = (on: Note, off: Note): boolean => off.type !== NoteOn && off.key === on.key
            && off.channel === on.channel && off.port_index === on.port_index && off.note_id === on.note_id
        const taken = new Set<number>()
        return notes.flatMap((note, index) => {
            if (note.type !== NoteOn) {return []}
            const end = notes.findIndex((other, at) => at > index && !taken.has(at) && same(note, other))
            taken.add(end)
            return [{on: note.time / sampleRate, off: (end < 0 ? frames : notes[end].time) / sampleRate}]
        })
    }

    export const peakOf = (channels: ReadonlyArray<Float32Array>): number =>
        channels.reduce((peak, channel) => channel.reduce((most, sample) => Math.max(most, Math.abs(sample)), peak), 0)

    const timesOf = (played: ReadonlyArray<Span>): string =>
        played.map(({on, off}) => `on at ${on.toFixed(3)} s, off at ${off.toFixed(3)} s`).join("; ")

    // What is wrong with the match, as a sentence that names the note's times; none when it can be heard
    export const problem = (played: ReadonlyArray<Span>, peak: number): Option<string> => {
        const silent = peak < SilentPeak
        const noLength = played.length > 0 && played.every(({on, off}) => off <= on)
        if (noLength) {
            const what = silent ? "Silent match" : "Match without a held note"
            return Option.wrap(`${what}: the model returned a note with no length (${timesOf(played)})`)
        }
        const heard = played.length > 0 ? `note ${timesOf(played)}` : "the model returned no note"
        return silent ? Option.wrap(`Silent match: the rendered sound has no level (${heard})`) : Option.None
    }
}
