import css from "./SoundMatchDialog.sass?inline"
import {createElement} from "@opendaw/lib-jsx"
import {Html} from "@opendaw/lib-dom"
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
import {Roles} from "@/sound-match/Roles"

const className = Html.adoptStyleSheet(css, "SoundMatchDialog")

// `note` is what the model will not hear of the sound; `from` names each file's role when the inputs heard different files
export type Choice = { settings: SoundMatch.Settings, sourceName: string, note: string, from?: string }

// One row per input the bundle declares: a file for an audio input, a control for a value input, one seed for the
// noise inputs. The backend and thread count are the host's own settings.

// How a value input is shown. The manifest gives it a name and a default only, so its caption and range come from
// the synth's row (`controls`, by input name); an input the row does not list gets its name and a number field
// without a range.
type Presentation = SoundMatch.Presentation
const presentationOf = (synth: SoundMatch.Synth, {name, default: initial}: SoundMatch.Input): Presentation =>
    synth.controls[name] ?? {label: name, control: Number.isInteger(initial ?? 0) ? "int" : "float"}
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

// The choices of the last match, offered again by the next dialog, by input name. Values are kept per model (by
// bundle directory): two bundles may name an input alike and default it differently. Files are kept per plugin (by
// CLAP id), so the sound chosen for one model is there for the plugin's next model, where it names the same input.
type Kept = { files: Map<string, File>, values: Map<string, number> }
const remembered = {
    files: new Map<string, Map<string, File>>(),
    values: new Map<string, Map<string, number>>(),
    seed: SoundMatch.DefaultSeed,
    backend: "auto" as SoundMatch.Backend,
    threads: SoundMatch.DefaultThreads
}
const ThreadsGuard = {guard: (count: number): number => clamp(Math.round(count), 1, SoundMatch.MaxThreads)}

// `models` are the rows the plugin can be matched with; `onModel` hears another one chosen, after the dialog closed;
// `hear` plays a sound before it is matched
const open = async (synth: SoundMatch.Synth, models: ReadonlyArray<SoundMatch.Synth>, hear: Procedure<File>,
                    onMatch: Procedure<Choice>, onModel: Procedure<SoundMatch.Synth>): Promise<void> => {
    const inputs = await SoundMatch.bundleInputs(synth)
    await SoundMatch.bundledSounds().catch((reason: unknown) => console.warn(`[sound-match] no bundled sounds: ${SoundMatch.explain(reason)}`))
    const kept: Kept = {
        files: remembered.files.get(synth.clapId) ?? new Map(), values: remembered.values.get(synth.model) ?? new Map()
    }
    const lifecycle = new Terminator()
    const value = <T, >(initial: T) => new DefaultObservableValue<T>(initial)
    const backend = value<SoundMatch.Backend>(remembered.backend)
    const seed = value(remembered.seed)
    const threads = value(remembered.threads)
    const busy = value(false)
    const audioInputs = inputs.filter(input => input.kind === "audio")
    const first = audioInputs.at(0)
    const files = new Map<string, File>(audioInputs.flatMap(({name}) => {
        const file = kept.files.get(name)
        return isDefined(file) ? [[name, file] as const] : []
    }))
    const values = inputs.filter(input => input.kind === "value").map(input => ({
        input, shown: presentationOf(synth, input), model: value(kept.values.get(input.name) ?? input.default ?? 0)
    }))

    const error: HTMLElement = (<div className="error"/>)
    const number = (model: DefaultObservableValue<number>) => (
        <NumberInput lifecycle={lifecycle} model={model} maxChars={9} mapper={Plain} decimal={true}/>
    )
    // `name` is the input's own name: the caption may say it another way. The label's tooltip is the name, or the
    // control's hint where the synth's row gives one
    const titled = (name: string, label: string, title: string, ...children: Array<HTMLElement>) => (
        <div className="row" data-input={name}><label title={title}>{label}</label>{children}</div>
    )
    const row = (name: string, label: string, ...children: Array<HTMLElement>) => titled(name, label, name, ...children)
    // a row with an advised top names that as its range and says what lies above it
    const range = ({min, max, advised}: Presentation): HTMLElement => {
        const element: HTMLElement = (<span className="range">{isDefined(min) && isDefined(max) ? `${min} to ${advised ?? max}` : ""}</span>)
        if (isDefined(advised)) {element.title = `Up to ${max} is taken; above ${advised} a match can come out silent`}
        return element
    }
    const control = (shown: Presentation, model: DefaultObservableValue<number>): Array<HTMLElement> => {
        if (shown.control !== "toggle") {return [number(model), range(shown)]}
        // the graph takes the switch as 0 or 1
        const on = lifecycle.own(value(model.getValue() !== 0))
        lifecycle.own(on.subscribe(owner => model.setValue(owner.getValue() ? 1 : 0)))
        return [<Checkbox lifecycle={lifecycle} model={on}><Icon symbol={IconSymbol.Checkbox}/></Checkbox>]
    }
    const audioRow = ({name}: SoundMatch.Input): HTMLElement => {
        // an input without a file of its own takes the first input's
        const none = name === first?.name ? "none" : `the ${Roles.captionOf(first?.name ?? "")} file`
        const label: HTMLElement = (<span className="file">{files.get(name)?.name ?? none}</span>)
        const note: HTMLElement = (<span className="note"/>)
        // back to the first input's file: without it a file chosen once stays for every later match
        const clear = (): void => {
            files.delete(name)
            label.textContent = none
            label.title = ""
            note.textContent = ""
            clearButton.classList.add("hidden")
        }
        const clearButton: HTMLElement = (
            <Button lifecycle={lifecycle} onClick={clear} appearance={{color: Colors.gray}}><span>Clear</span></Button>
        )
        clearButton.classList.add("clear", "hidden")
        // checked when chosen, so a file that cannot be matched is named while the dialog is open
        const take = (file: File): void => {
            files.set(name, file)
            clearButton.classList.toggle("hidden", name === first?.name)
            label.textContent = file.name
            label.title = file.name
            note.textContent = ""
            error.textContent = ""
            SoundMatch.readSound(file).then(sound => {
                if (files.get(name) === file) {note.textContent = SoundMatch.unheard(synth, sound)}
            }, (reason: Error) => {
                if (files.get(name) !== file) {return}
                clear()
                error.textContent = reason.message
            })
        }
        const choose = async (): Promise<void> => {
            const chosen = await SoundMatch.chooseSounds("Audio", false, message => {error.textContent = message})
            if (chosen.length > 0) {take(chosen[0])}
        }
        const caption = Roles.captionOf(name)
        // the row's sound, or the first row's when it has none of its own
        const play = (): void => {
            const file = files.get(name) ?? (isDefined(first) ? files.get(first.name) : undefined)
            if (!isDefined(file)) {
                error.textContent = "Choose a sound to play."
                return
            }
            hear(file)
        }
        const pick = (sound: SoundMatch.BundledSound): void => {
            error.textContent = ""
            SoundMatch.bundledSound(sound).then(take, (reason: unknown) => {error.textContent = SoundMatch.explain(reason)})
        }
        // the site's own sounds, the ones that suit this role first: one click each, fetched on that click
        const offered = SoundMatch.soundsFor(name)
        const bundled: HTMLElement = (
            <div className="sounds" data-sounds={name}>
                <span className="lead">or bundled:</span>
                {offered.map(sound => (
                    <Button lifecycle={lifecycle} onClick={() => pick(sound)}
                            className={sound.suits === name ? "suited" : "other"}
                            appearance={{color: Colors.gray, tooltip: `Use the bundled sound ${sound.name} as the ${caption}`}}>
                        <span>{sound.name}</span>
                    </Button>
                ))}
            </div>
        )
        const hint = Roles.hintOf(name)
        const element: HTMLElement = titled(name, Roles.titleOf(name), hint.length > 0 ? hint : name,
            <Button lifecycle={lifecycle} onClick={choose} appearance={{color: Colors.gray}}><span>Choose…</span></Button>,
            <Button lifecycle={lifecycle} onClick={play} className="play"
                    appearance={{color: Colors.gray, tooltip: "Hear this sound"}}><span>Play</span></Button>,
            label, clearButton, note, ...(offered.length > 0 ? [bundled] : []))
        element.title = hint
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
        if (isDefined(first) && !isDefined(source)) {throw new Error(`Choose a sound for the ${Roles.captionOf(first.name)}.`)}
        const refused = [...values.map(({shown, model}) => refusal(shown, model.getValue())), refusal(SeedField, seed.getValue())]
            .find(isDefined)
        if (isDefined(refused)) {throw new Error(refused)}
        const audio: Record<string, ArrayBuffer> = {}
        const notes: Array<string> = []
        for (const [name, file] of files) {
            const sound = await SoundMatch.readSound(file)
            audio[name] = sound.bytes
            const unheard = SoundMatch.unheard(synth, sound)
            if (unheard.length > 0) {notes.push(`${file.name}: ${unheard}`)}
        }
        // kept for the next dialog only once every file has been read and decoded
        const chosen = new Map(values.map(({input, model}) => [input.name, model.getValue()]))
        remembered.files.set(synth.clapId, new Map(files))
        remembered.values.set(synth.model, chosen)
        remembered.seed = seed.getValue()
        remembered.backend = backend.getValue()
        remembered.threads = threads.getValue()
        // which file played which role, when they were not all one file
        const heard = isDefined(source) ? audioInputs.map(({name}) => ({input: name, file: files.get(name) ?? source})) : []
        return {
            sourceName: source?.name ?? "noise", note: notes.join("; "),
            from: new Set(heard.map(({file}) => file)).size > 1 ? `with ${Roles.describe(heard)}` : undefined,
            settings: {
                sound: isDefined(source) ? audio[first?.name ?? ""] : new ArrayBuffer(0), audio,
                values: Object.fromEntries(chosen), seed: remembered.seed, backend: remembered.backend,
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
    const model = lifecycle.own(value(synth))
    const modelGroup: HTMLElement = (
        <RadioGroup lifecycle={lifecycle} model={model} className="radio-group"
                    elements={models.map(row => ({value: row, element: (<span>{row.modelName}</span>)}))}/>
    )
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
                {models.length < 2 ? null : (
                    <fieldset>
                        <legend>Model</legend>
                        {row("Model", "Model", modelGroup)}
                    </fieldset>
                )}
                <fieldset>
                    <legend>Sounds</legend>
                    {audioInputs.map(audioRow)}
                </fieldset>
                <fieldset>
                    <legend>Values</legend>
                    {values.map(({input, shown, model}) =>
                        titled(input.name, shown.label, shown.hint ?? input.name, ...control(shown, model)))}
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
    dialog.addEventListener("close", () => {
        SoundMatch.stop()
        lifecycle.terminate()
    })
    // another model has other inputs: this dialog closes and the caller opens that model's
    lifecycle.own(model.subscribe(owner => {
        dialog.close()
        onModel(owner.getValue())
    }))
    Surface.get().body.appendChild(dialog)
    dialog.showModal()
}

export const SoundMatchDialog = {open}
