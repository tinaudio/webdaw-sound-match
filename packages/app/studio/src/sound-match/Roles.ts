import {Option} from "@opendaw/lib-std"

// What each sound is to the model, made from the bundle's `inputs`; a caption is host policy, by input name
export namespace Roles {
    export type Input = { name: string, kind: string }
    export type Assignment<FILE extends { name: string }> = ReadonlyArray<{ input: string, file: FILE }>

    // synth-setter's SOLVE_INPUTS: `content` is heard as a spectrogram, `sketch` as three curves over time
    const Captions: Readonly<Record<string, { caption: string, hint: string }>> = {
        content: {caption: "reference", hint: "the sound whose timbre is matched"},
        sketch: {caption: "control sound", hint: "acoustic controls: pitch, loudness and spectral centroid"}
    }

    export const captionOf = (name: string): string => Captions[name]?.caption ?? name
    export const hintOf = (name: string): string => Captions[name]?.hint ?? ""
    // the caption at the start of a label
    export const titleOf = (name: string): string => {
        const caption = captionOf(name)
        return `${caption.charAt(0).toUpperCase()}${caption.slice(1)}`
    }
    export const audioOf = <INPUT extends Input>(inputs: ReadonlyArray<INPUT>): ReadonlyArray<INPUT> =>
        inputs.filter(input => input.kind === "audio")

    // "a, b and c"
    const listed = (items: ReadonlyArray<string>): string =>
        items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`

    // The menu entry that matches one file per audio input; none for a bundle that hears fewer than two sounds
    export const entryLabel = (inputs: ReadonlyArray<Input>): Option<string> => {
        const audio = audioOf(inputs)
        if (audio.length < 2) {return Option.None}
        return Option.wrap(`Match ${listed(audio.map(({name}) => `a ${captionOf(name)}`))}...`)
    }

    // The menu entry that matches bundled sounds, one per audio input, chosen in the inputs' order; none for a bundle that hears no sound
    export const bundledLabel = (inputs: ReadonlyArray<Input>): Option<string> => {
        const audio = audioOf(inputs)
        if (audio.length === 0) {return Option.None}
        return Option.wrap(audio.length === 1 ? "Match a bundled sound"
            : `Match bundled sounds: ${audio.map(({name}) => captionOf(name)).join(", then ")}`)
    }

    // Files to audio inputs, both in their own order; none unless there is exactly one file per audio input
    export const assign = <FILE extends { name: string }>(inputs: ReadonlyArray<Input>,
                                                         files: ReadonlyArray<FILE>): Option<Assignment<FILE>> => {
        const audio = audioOf(inputs)
        return audio.length === files.length
            ? Option.wrap(audio.map(({name}, index) => ({input: name, file: files[index]}))) : Option.None
    }

    // Every file moves to the next input, the last to the first: with two inputs, the two files swap roles
    export const rotate = <FILE extends { name: string }>(assignment: Assignment<FILE>): Assignment<FILE> =>
        assignment.map(({input}, index) => ({input, file: assignment[(index + assignment.length - 1) % assignment.length].file}))

    // "a.wav as reference, b.wav as control sound"
    export const describe = (assignment: Assignment<{ name: string }>): string =>
        assignment.map(({input, file}) => `${file.name} as ${captionOf(input)}`).join(", ")
}
