import {Option} from "@opendaw/lib-std"

// What each sound is to the model, made from the bundle's `inputs`; a caption is host policy, by input name
export namespace Roles {
    export type Input = { name: string, kind: string }
    export type Assignment<FILE extends { name: string }> = ReadonlyArray<{ input: string, file: FILE }>

    // synth-setter's SOLVE_INPUTS: `content` is heard as a spectrogram, `sketch` as three curves over time
    const Captions: Readonly<Record<string, { caption: string, hint: string }>> = {
        content: {caption: "timbre", hint: "the character of the sound"},
        sketch: {caption: "contour", hint: "loudness, brightness and pitch over time"}
    }
    const Counts = ["no", "one", "two", "three", "four"]

    export const captionOf = (name: string): string => Captions[name]?.caption ?? name
    export const hintOf = (name: string): string => Captions[name]?.hint ?? ""
    export const audioOf = <INPUT extends Input>(inputs: ReadonlyArray<INPUT>): ReadonlyArray<INPUT> =>
        inputs.filter(input => input.kind === "audio")

    // The menu entry that matches one file per audio input; none for a bundle that hears fewer than two sounds
    export const entryLabel = (inputs: ReadonlyArray<Input>): Option<string> => {
        const audio = audioOf(inputs)
        if (audio.length < 2) {return Option.None}
        const captions = audio.map(({name}) => captionOf(name)).join(" + ")
        return Option.wrap(`Match ${Counts[audio.length] ?? audio.length} files: ${captions}...`)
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

    // "timbre from a.wav, contour from b.wav"
    export const describe = (assignment: Assignment<{ name: string }>): string =>
        assignment.map(({input, file}) => `${captionOf(input)} from ${file.name}`).join(", ")
}
