import css from "./SoundMatchDialog.sass?inline"
import {createElement} from "@opendaw/lib-jsx"
import {Files, Html} from "@opendaw/lib-dom"
import {clamp, DefaultObservableValue, isDefined, Procedure, StringMapping, Terminator} from "@opendaw/lib-std"
import {Checkbox} from "@/ui/components/Checkbox"
import {Icon} from "@/ui/components/Icon"
import {Colors, IconSymbol} from "@opendaw/studio-enums"
import {Button} from "@/ui/components/Button"
import {Dialog} from "@/ui/components/Dialog"
import {NumberInput} from "@/ui/components/NumberInput"
import {RadioGroup} from "@/ui/components/RadioGroup"
import {Surface} from "@/ui/surface/Surface"
import {SoundMatch} from "@/service/SoundMatch"

const className = Html.adoptStyleSheet(css, "SoundMatchDialog")

// `note` is what the model will not hear of the sound, empty when it hears all of it
export type Choice = { settings: SoundMatch.Settings, sourceName: string, note: string }

// One row per input the bundle declares: a file for an audio input, a control for a value input, one seed for the
// noise inputs. The backend and thread count are the host's own settings.
const AudioTypes: Array<FilePickerAcceptType> =
    [{description: "Audio", accept: {"audio/*": [".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aif", ".aiff"]}}]

// How a value input is shown, by its name. The manifest gives a value input a name and a default only, so the
// captions and ranges of the inputs synth-setter's exporter writes (SOLVE_INPUTS in export.py) are listed here; an
// input that is not listed gets its name and a number field without a range.
type Presentation = { label: string, control: "toggle" | "int" | "float", min?: number, max?: number }
const Presentations: Readonly<Record<string, Presentation>> = {
    steps: {label: "Steps", control: "int", min: 1, max: 20_000},
    content_cfg: {label: "Content guidance", control: "float", min: 0, max: 200},
    sketch_cfg: {label: "Sketch guidance", control: "float", min: 0, max: 200},
    use_content: {label: "Use the content sound", control: "toggle"},
    use_sketch: {label: "Use the sketch sound", control: "toggle"},
    keep_loudness: {label: "Sketch: keep loudness", control: "toggle"},
    keep_centroid: {label: "Sketch: keep brightness", control: "toggle"},
    keep_pitch: {label: "Sketch: keep pitch", control: "toggle"},
    keep_mel: {label: "Sketch: keep spectrum", control: "toggle"},
    draw_note: {label: "Draw the note by hand", control: "toggle"},
    note_pitch: {label: "Note pitch (MIDI)", control: "int", min: 0, max: 127},
    note_start: {label: "Note start (s)", control: "float", min: 0, max: 4},
    note_end: {label: "Note end (s)", control: "float", min: 0, max: 4},
    note_loudness: {label: "Note loudness", control: "float", min: -1, max: 1},
    note_centroid: {label: "Note brightness", control: "float", min: -1, max: 1}
}
const presentationOf = ({name, default: initial}: SoundMatch.Input): Presentation =>
    Presentations[name] ?? {label: name, control: Number.isInteger(initial ?? 0) ? "int" : "float"}
// the gaussianNoise helper seeds a 32-bit generator
const SeedField: Presentation = {label: "Seed", control: "int", min: 0, max: 0xFFFFFFFF}

// The number as typed: a fraction in a whole-number field is kept and refused on Match, not rounded behind the user
const Plain: StringMapping<number> = {
    x: value => ({unit: "", value: String(value)}),
    y: text => {
        const value = Number(text.trim())
        return text.trim().length === 0 || Number.isNaN(value) ? {type: "unknown", value: text} : {type: "explicit", value}
    }
}

// Why a value cannot be sent, as a sentence for the dialog; undefined when it can
const refusal = ({label, control, min, max}: Presentation, value: number): string | undefined => {
    if (!Number.isFinite(value)) {return `${label} must be a number.`}
    if (control === "int" && !Number.isInteger(value)) {return `${label} must be a whole number.`}
    if (isDefined(min) && value < min) {return `${label} must be at least ${min}.`}
    if (isDefined(max) && value > max) {return `${label} must be at most ${max}.`}
    return undefined
}

// The choices of the last match, offered again by the next dialog; a file or value is kept by its input's name
const remembered = {
    files: new Map<string, File>(),
    values: new Map<string, number>(),
    seed: SoundMatch.DefaultSeed,
    backend: "auto" as SoundMatch.Backend,
    threads: SoundMatch.DefaultThreads
}
const ThreadsGuard = {guard: (count: number): number => clamp(Math.round(count), 1, SoundMatch.MaxThreads)}

const open = async (onMatch: Procedure<Choice>): Promise<void> => {
    const inputs = await SoundMatch.bundleInputs()
    const lifecycle = new Terminator()
    const value = <T, >(initial: T) => new DefaultObservableValue<T>(initial)
    const backend = value<SoundMatch.Backend>(remembered.backend)
    const seed = value(remembered.seed)
    const threads = value(remembered.threads)
    const busy = value(false)
    const audioInputs = inputs.filter(input => input.kind === "audio")
    const first = audioInputs.at(0)
    const files = new Map<string, File>(audioInputs.flatMap(({name}) => {
        const file = remembered.files.get(name)
        return isDefined(file) ? [[name, file] as const] : []
    }))
    const values = inputs.filter(input => input.kind === "value").map(input => ({
        input, shown: presentationOf(input), model: value(remembered.values.get(input.name) ?? input.default ?? 0)
    }))

    const error: HTMLElement = (<div className="error"/>)
    const number = (model: DefaultObservableValue<number>) => (
        <NumberInput lifecycle={lifecycle} model={model} maxChars={9} mapper={Plain} decimal={true}/>
    )
    // `name` is the input's own name: the caption may say it another way
    const row = (name: string, label: string, ...children: Array<HTMLElement>) => (
        <div className="row" data-input={name}><label title={name}>{label}</label>{children}</div>
    )
    const range = ({min, max}: Presentation): HTMLElement =>
        (<span className="range">{isDefined(min) && isDefined(max) ? `${min} to ${max}` : ""}</span>)
    const control = (shown: Presentation, model: DefaultObservableValue<number>): Array<HTMLElement> => {
        if (shown.control !== "toggle") {return [number(model), range(shown)]}
        // the graph takes the switch as 0 or 1
        const on = lifecycle.own(value(model.getValue() !== 0))
        lifecycle.own(on.subscribe(owner => model.setValue(owner.getValue() ? 1 : 0)))
        return [<Checkbox lifecycle={lifecycle} model={on}><Icon symbol={IconSymbol.Checkbox}/></Checkbox>]
    }
    const audioRow = ({name}: SoundMatch.Input): HTMLElement => {
        // an input without a file of its own takes the first input's
        const none = name === first?.name ? "none" : `as ${first?.name}`
        const label: HTMLElement = (<span className="file">{files.get(name)?.name ?? none}</span>)
        const note: HTMLElement = (<span className="note"/>)
        // checked when chosen, so a file that cannot be matched is named while the dialog is open
        const take = (file: File): void => {
            files.set(name, file)
            label.textContent = file.name
            label.title = file.name
            note.textContent = ""
            error.textContent = ""
            SoundMatch.readSound(file).then(sound => {
                if (files.get(name) === file) {note.textContent = sound.note}
            }, (reason: Error) => {
                if (files.get(name) !== file) {return}
                files.delete(name)
                label.textContent = none
                error.textContent = reason.message
            })
        }
        const choose = async (): Promise<void> => {
            const chosen = await Files.open({types: AudioTypes, multiple: false}).catch(() => [])
            if (chosen.length > 0) {take(chosen[0])}
        }
        const element: HTMLElement = row(name, name,
            <Button lifecycle={lifecycle} onClick={choose} appearance={{color: Colors.gray}}><span>Choose…</span></Button>,
            label, note)
        const dragged = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") === true
        element.ondragover = event => {
            if (!dragged(event)) {return}
            event.preventDefault()
            element.classList.add("drop")
        }
        element.ondragleave = () => element.classList.remove("drop")
        element.ondrop = event => {
            if (!dragged(event)) {return}
            event.preventDefault()
            event.stopPropagation()
            element.classList.remove("drop")
            const file = event.dataTransfer?.files.item(0)
            if (isDefined(file)) {take(file)}
        }
        const known = files.get(name)
        if (isDefined(known)) {take(known)}
        return element
    }

    const collect = async (): Promise<Choice> => {
        const source = isDefined(first) ? files.get(first.name) : undefined
        if (isDefined(first) && !isDefined(source)) {throw new Error(`Choose a sound for ${first.name}.`)}
        const refused = [...values.map(({shown, model}) => refusal(shown, model.getValue())), refusal(SeedField, seed.getValue())]
            .find(isDefined)
        if (isDefined(refused)) {throw new Error(refused)}
        const audio: Record<string, ArrayBuffer> = {}
        const notes: Array<string> = []
        for (const [name, file] of files) {
            const sound = await SoundMatch.readSound(file)
            audio[name] = sound.bytes
            if (sound.note.length > 0) {notes.push(`${file.name}: ${sound.note}`)}
        }
        // kept for the next dialog only once every file has been read and decoded
        remembered.files = new Map(files)
        remembered.values = new Map(values.map(({input, model}) => [input.name, model.getValue()]))
        remembered.seed = seed.getValue()
        remembered.backend = backend.getValue()
        remembered.threads = threads.getValue()
        return {
            sourceName: source?.name ?? "noise", note: notes.join("; "),
            settings: {
                sound: isDefined(source) ? audio[first?.name ?? ""] : new ArrayBuffer(0), audio,
                values: Object.fromEntries(remembered.values), seed: remembered.seed, backend: remembered.backend,
                threads: remembered.threads
            }
        }
    }

    const backendGroup: HTMLElement = (
        <RadioGroup lifecycle={lifecycle} model={backend} className="radio-group"
                    elements={[
                        {value: "auto", element: (<span>Auto</span>)},
                        {value: "wasm", element: (<span>WASM</span>)},
                        {value: "webgpu", element: (<span>WebGPU</span>), className: "webgpu"}
                    ]}/>
    )
    SoundMatch.hasWebGpu().then(available => {
        if (available) {return}
        backendGroup.querySelectorAll<HTMLInputElement>("input.webgpu").forEach(input => {input.disabled = true})
        backendGroup.querySelectorAll<HTMLElement>("label.webgpu")
            .forEach(label => {label.title = "This browser offers no WebGPU adapter"})
        if (backend.getValue() === "webgpu") {backend.setValue("auto")}
    })
    const submit = (close: () => void): void => {
        if (busy.getValue()) {return}
        busy.setValue(true)
        error.textContent = ""
        collect().then(choice => {
            close()
            onMatch(choice)
        }, (reason: Error) => {
            busy.setValue(false)
            error.textContent = reason.message
        })
    }
    const dialog: HTMLDialogElement = (
        <Dialog headline="Sound Match" icon={IconSymbol.Waveform}
                buttons={[
                    {text: "Cancel", onClick: handler => handler.close()},
                    {
                        // collect() is awaited before the dialog closes: a second click in between is not a second match
                        text: "Match", primary: true, disabled: busy, onClick: handler => submit(handler.close)
                    }
                ]}>
            <div className={className}>
                <fieldset>
                    <legend>Sounds</legend>
                    {audioInputs.map(audioRow)}
                </fieldset>
                <fieldset>
                    <legend>Values</legend>
                    {values.map(({input, shown, model}) => row(input.name, shown.label, ...control(shown, model)))}
                </fieldset>
                <fieldset>
                    <legend>Host</legend>
                    {inputs.some(input => input.kind === "noise")
                        ? row("Seed", SeedField.label, number(seed)) : null}
                    {row("Backend", "Backend", backendGroup)}
                    {row("WASM threads", "WASM threads",
                        <NumberInput lifecycle={lifecycle} model={threads} maxChars={9} guard={ThreadsGuard}
                                     mapper={StringMapping.numeric({fractionDigits: 0})}/>)}
                </fieldset>
                {error}
            </div>
        </Dialog>
    )
    // Enter in a field has committed it by now (NumberInput listens on the field itself); on a button it is that button's
    dialog.addEventListener("keydown", (event: KeyboardEvent) => {
        const onButton = event.target instanceof Element && event.target.closest("footer, [data-class='button']") !== null
        if (event.key === "Enter" && !onButton) {submit(() => dialog.close())}
    })
    dialog.addEventListener("close", () => lifecycle.terminate())
    Surface.get().body.appendChild(dialog)
    dialog.showModal()
}

export const SoundMatchDialog = {open}
