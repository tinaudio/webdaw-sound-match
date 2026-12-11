import css from "./WclapDeviceEditor.sass?inline"
import {
    AutomatableParameterFieldAdapter,
    DeviceHost,
    InstrumentFactories,
    WclapAudioPort,
    WclapInstrumentBoxAdapter,
    WclapPluginInfo
} from "@opendaw/studio-adapters"
import {
    Arrays,
    asInstanceOf,
    clamp,
    DefaultObservableValue,
    EmptyExec,
    Errors,
    isDefined,
    Lifecycle,
    Option,
    Optional,
    RuntimeNotifier,
    StringComparator,
    Terminable,
    Terminator,
    UUID,
    TimeSpan
} from "@opendaw/lib-std"
import {createElement} from "@opendaw/lib-jsx"
import {AnimationFrame, Events, Files, Html} from "@opendaw/lib-dom"
import {Promises, Wait} from "@opendaw/lib-runtime"
import {Colors, IconSymbol, Pointers} from "@opendaw/studio-enums"
import {PointerField} from "@opendaw/lib-box"
import {WclapParameterBox} from "@opendaw/studio-boxes"
import {
    EffectFactories, FilePickerAcceptTypes, MenuItem, WclapBundles, WclapGuis, WclapStates, WclapStorage
} from "@opendaw/studio-core"
import {DeviceEditor} from "@/ui/devices/DeviceEditor.tsx"
import {MenuItems} from "@/ui/devices/menu-items.ts"
import {parameterContextItems} from "@/ui/menu/automation.ts"
import {DevicePeakMeter} from "@/ui/devices/panel/DevicePeakMeter.tsx"
import {DeviceMidiMeter} from "@/ui/devices/panel/DeviceMidiMeter.tsx"
import {Button} from "@/ui/components/Button.tsx"
import {FloatingTextInput} from "@/ui/components/FloatingTextInput.tsx"
import {Layers} from "@/ui/surface/Layers.tsx"
import {MenuButton} from "@/ui/components/MenuButton.tsx"
import {Dialogs} from "@/ui/components/dialogs.tsx"
import {StudioService} from "@/service/StudioService"
import {WclapAdapter, WclapWindows} from "@/service/WclapWindows"
import {WclapFrame} from "@/service/WclapFrame"
import {StoredWclapPlugin, WclapDescriber} from "@/service/WclapDescriber"
import {WclapNames} from "@/service/WclapNames"
import {SoundMatch} from "@/service/SoundMatch"
import {SoundMatchDialog} from "@/ui/devices/audio-effects/SoundMatchDialog"
import {Roles} from "@/sound-match/Roles"
import {PresetFile} from "@/sound-match/PresetFile"
import {Verdict} from "@/sound-match/Verdict"
import {WclapCatalog, WclapIndexFolder} from "@/opendaw-api"
import {ParameterTree, WclapParameterTree} from "@/ui/devices/audio-effects/WclapParameterTree"
import {populateSidechainMenu} from "@/ui/devices/SidechainButton"

const className = Html.adoptStyleSheet(css, "WclapDeviceEditor")
// the bridge answers a save request within a frame or two
const PresetSaveWaitMs = 300

// shared by every device's Sound Match menu, by bundle directory: the bundle's inputs, and the last match that gave each its own file
const quick: { inputs: Map<string, ReadonlyArray<SoundMatch.Input>>, last: Map<string, Roles.Assignment<File>> } = {inputs: new Map(), last: new Map()}

// One editor for both device kinds, the window lives in WclapWindows
type Construct = {
    lifecycle: Lifecycle
    service: StudioService
    adapter: WclapAdapter
    deviceHost: DeviceHost
}

const {kindOf} = WclapDescriber

type LabeledStoredPlugin = StoredWclapPlugin & { label: string }
type CloudPlugin = { uuid: string, label: string, info: WclapPluginInfo }
type CloudFolder = { name: string, folders: ReadonlyArray<CloudFolder>, plugins: ReadonlyArray<CloudPlugin> }

const EmptyCloudFolder: CloudFolder = {name: "", folders: [], plugins: []}
const DEVICE_PANEL_FEATURE = "opendaw:device-panel"
// the panel's width at the device body's height, so the panel opens at its size before the plugin loads
const DEVICE_PANEL_WIDTH_FEATURE = "opendaw:device-panel-width:"
// the device body's content height (mixins.Control: 192px minus its 0.5em padding)
const PANEL_HEIGHT = 176

export const WclapDeviceEditor = ({lifecycle, service, adapter, deviceHost}: Construct) => {
    const {project, engine} = service
    const {editing, midiLearning} = project
    const uuid = adapter.uuid
    const uuidString = UUID.toString(uuid)
    const {parameters: parametersField} = adapter.box
    const kind: WclapDescriber.Kind = adapter.type === "midi-effect" ? "note-effect" : adapter.type
    const nameLabel: HTMLElement = <span className="name"/>
    const vendorLabel: HTMLElement = <span className="vendor"/>
    const state: {
        info: Optional<WclapPluginInfo>, catalog: Optional<WclapPluginInfo>, ready: boolean, failed: boolean,
        editor: boolean, panel: boolean, inputs: ReadonlyArray<WclapAudioPort>, credits: string
    } = {info: undefined, catalog: undefined, ready: false, failed: false, editor: false, panel: false, inputs: [], credits: ""}
    const pluginBox: HTMLElement = (
        <div className="plugin" onclick={() => {
            if (state.credits.length > 0) {window.open(state.credits, "_blank", "noopener")}
        }}>{nameLabel}{vendorLabel}</div>
    )
    const showCredits = (url: string): void => {
        state.credits = ""
        pluginBox.classList.remove("linked")
        pluginBox.title = ""
        if (!WclapStorage.isLocal(url)) {return}
        WclapCatalog.get().find(WclapStorage.idOf(url)).then(entry => entry.ifSome(({credits}) => {
            if (adapter.urlField.getValue() !== url || credits.length === 0) {return}
            state.credits = credits
            pluginBox.classList.add("linked")
            pluginBox.title = credits
        }))
    }
    // the cloud index carries the descriptor, known before the bundle is booted to describe it
    const showCatalog = (url: string, clapId: string): void => {
        state.catalog = undefined
        if (!WclapStorage.isLocal(url) || clapId.length === 0) {return}
        WclapCatalog.get().find(WclapStorage.idOf(url)).then(entry => entry.ifSome(({plugins}) => {
            if (adapter.urlField.getValue() !== url || adapter.clapIdField.getValue() !== clapId) {return}
            state.catalog = plugins.find(plugin => plugin.clapId === clapId)
            showStrategy()
        }))
    }
    const describe = (url: string): Promise<ReadonlyArray<WclapPluginInfo>> =>
        url.length === 0 ? Promise.resolve([]) : engine.wclapDescribe(url)
    const select = (url: string, {clapId, name}: WclapPluginInfo): void => {
        const previous = state.info?.name
        editing.modify(() => {
            WclapStates.select(adapter.box, url, clapId)
            WclapStates.name(project, adapter.box, previous, name)
        })
    }
    const showName = (): void => {
        const clapId = adapter.clapIdField.getValue()
        nameLabel.classList.toggle("empty", clapId.length === 0)
        nameLabel.textContent = clapId.length === 0 ? "No plugin loaded" : state.info?.name ?? clapId
    }
    const successor: { plugin: Option<CloudPlugin> } = {plugin: Option.None}
    const updateGroup: HTMLElement = (
        <div className="group hidden">
            <Button lifecycle={lifecycle}
                    onClick={() => successor.plugin.ifSome(({uuid, info}) => useCloud(uuid, info))}
                    appearance={{
                        framed: true,
                        cursor: "pointer",
                        color: Colors.green,
                        tooltip: "Load the newer build of this plugin from the openDAW cloud"
                    }}>
                <span className="button-label">Update</span>
            </Button>
        </div>
    )
    const showUpdate = (url: string, clapId: string): void => {
        successor.plugin = Option.None
        updateGroup.classList.add("hidden")
        if (!WclapStorage.isLocal(url) || clapId.length === 0) {return}
        WclapCatalog.get().successorOf(WclapStorage.idOf(url)).then(entry => entry.ifSome(({uuid, name, plugins}) => {
            const info = plugins.find(plugin => plugin.clapId === clapId)
            if (adapter.urlField.getValue() !== url || !isDefined(info)) {return}
            successor.plugin = Option.wrap({uuid, label: name, info})
            updateGroup.classList.remove("hidden")
        }))
    }
    const showPlugin = (): void => {
        const url = adapter.urlField.getValue()
        const clapId = adapter.clapIdField.getValue()
        state.info = undefined
        vendorLabel.textContent = ""
        vendorLabel.classList.remove("failed")
        showName()
        showCredits(url)
        showUpdate(url, clapId)
        showCatalog(url, clapId)
        showStrategy()
        if (clapId.length === 0) {return}
        describe(url).then(plugins => {
            if (adapter.clapIdField.getValue() !== clapId) {return}
            state.info = plugins.find(plugin => plugin.clapId === clapId)
            showName()
            if (isDefined(state.info) && state.ready) {vendorLabel.textContent = state.info.vendor}
            showStrategy()
        }, () => {})
    }
    // the latest pick wins, a download that finishes after another choice is dropped
    const pick = {generation: 0}
    const useCloud = (uuid: string, info: WclapPluginInfo): void => {
        const generation = ++pick.generation
        const current = (): boolean => generation === pick.generation
        nameLabel.classList.remove("empty")
        nameLabel.textContent = info.name
        vendorLabel.classList.remove("failed")
        // cloud ids are the archive's hash: a stored one is this very version, a newer version has another id
        WclapStorage.exists(uuid)
            .then(stored => {
                if (stored) {return WclapStorage.urlOf(uuid)}
                vendorLabel.textContent = "Downloading…"
                return WclapCatalog.get().load(uuid, progress => {
                    if (current()) {vendorLabel.textContent = `Downloading… ${Math.round(progress * 100)}%`}
                }).then(archive => WclapStorage.store(archive))
            })
            .then(local => {
                if (local !== WclapStorage.urlOf(uuid)) {throw new Error("the download does not match its id")}
                if (!current()) {return}
                engine.wclapRetry(local)
                if (isCurrent(local, info)) {
                    showPlugin()
                    return
                }
                select(local, info)
                refreshStored()
            })
            .catch(error => {
                if (!current()) {return}
                vendorLabel.classList.add("failed")
                vendorLabel.textContent = `Failed: ${error}`
                RuntimeNotifier.notify({message: `Could not download ${info.name}: ${error}`, icon: "Warning"})
            })
    }
    const browse = async (): Promise<void> => {
        const files = await Files.open({...FilePickerAcceptTypes.WclapFiles, multiple: false}).catch(() => [])
        if (files.length === 0) {return}
        const file = files[0]
        // Safari fails to read a file it cannot reach, an iCloud file not downloaded yet for one (error 1184)
        const read = await Promises.tryCatch(file.arrayBuffer())
        if (read.status === "rejected") {
            RuntimeNotifier.notify({message: `Could not read ${file.name}. If it lives in iCloud, download it first.`, icon: "Warning"})
            return
        }
        const archive = read.value
        const url = await WclapStorage.urlFor(archive)
        WclapBundles.register(url, archive).catch(EmptyExec)
        const described: ReadonlyArray<WclapPluginInfo> = await describe(url).catch(error => {
            RuntimeNotifier.notify({message: `${file.name} is not a WebCLAP bundle: ${error}`, icon: "Warning"})
            return []
        })
        const plugins = described.filter(plugin => kindOf(plugin) === kind)
        if (plugins.length === 0) {
            if (described.length > 0) {
                RuntimeNotifier.notify({
                    message: `${file.name} holds no ${kind === "instrument" ? "instrument" : kind === "note-effect" ? "note effect" : "audio effect"}`,
                    icon: "Warning"
                })
            }
            return
        }
        const shortNames = WclapNames.distinct(described.map(({name}) => name))
        const chosen: Option<WclapPluginInfo> = plugins.length === 1
            ? Option.wrap(plugins[0])
            : await Dialogs.select({
                headline: "Choose Plugin", message: `${file.name} holds ${plugins.length} plugins.`, okText: "Load",
                choices: plugins.map(plugin => ({text: shortNames[described.indexOf(plugin)], value: plugin}))
            })
        if (chosen.isEmpty()) {return}
        await WclapStorage.store(archive)
        refreshStored()
        engine.wclapRetry(url)
        select(url, chosen.unwrap())
    }
    const useSoundMatchPlugin = (synth: SoundMatch.Synth): void => {
        const generation = ++pick.generation
        vendorLabel.classList.remove("failed")
        vendorLabel.textContent = "Loading…"
        const downloading = ({message}: SoundMatch.Progress): void => {
            if (generation === pick.generation) {vendorLabel.textContent = message}
        }
        Promise.all([SoundMatch.storePlugin(synth, downloading), SoundMatch.basePreset(synth)])
            .then(([url, preset]) => {
                if (generation !== pick.generation) {return}
                engine.wclapRetry(url)
                const previous = state.info?.name
                editing.modify(() => {
                    WclapStates.select(adapter.box, url, synth.clapId)
                    adapter.box.pluginState.setValue(preset)
                    if (adapter instanceof WclapInstrumentBoxAdapter) {SoundMatch.keep(adapter.box, synth)}
                    WclapStates.name(project, adapter.box, previous, synth.name)
                })
                refreshStored()
            })
            .catch(error => {
                if (generation !== pick.generation) {return}
                vendorLabel.classList.add("failed")
                vendorLabel.textContent = `Failed: ${error}`
                RuntimeNotifier.notify({message: `Could not load ${synth.name}: ${error}`, icon: "Warning"})
            })
    }
    // `from` says which file was matched, or which file played which role
    const runSoundMatch = async (settings: SoundMatch.Settings, sourceName: string, note: string,
                                 from: string = `from ${sourceName}`): Promise<void> => {
        if (!(adapter instanceof WclapInstrumentBoxAdapter)) {return}
        const held = SoundMatch.synthFor(adapter.box)
        const blocked = held.match({
            none: () => Option.wrap("the device holds no plugin Sound Match knows"),
            some: synth => SoundMatch.blocked(adapter, synth)
        })
        if (held.isEmpty() || blocked.nonEmpty()) {
            RuntimeNotifier.notify({message: `Sound Match failed: ${blocked.unwrap("blocked")}`, icon: "Warning"})
            return
        }
        const synth = held.unwrap("held")
        const abort = new AbortController()
        const fraction = new DefaultObservableValue(0.0)
        const dialog = RuntimeNotifier.progress({
            headline: "Sound Match", message: "Loading the model…", progress: fraction, cancel: () => abort.abort(Errors.AbortError)
        })
        const show = ({message, fraction: done}: SoundMatch.Progress): void => {
            dialog.message = message
            fraction.setValue(done ?? 0.0)
        }
        const result = await Promises.tryCatch(SoundMatch.run(synth, settings, adapter.box.url.getValue(), show, abort.signal)
            .then(async match => {
                show({message: "Loading the preset…", fraction: 1.0})
                return {match, applied: await SoundMatch.apply(project, adapter, synth, match, sourceName, abort.signal)}
            }))
        dialog.terminate()
        fraction.terminate()
        if (result.status === "rejected") {
            if (Errors.isAbort(result.error)) {return}
            console.warn(result.error)
            RuntimeNotifier.notify({message: `Sound Match failed: ${SoundMatch.explain(result.error)}`, icon: "Warning"})
            return
        }
        const {match: {events, backend, seconds, sampleRate, frames, audition}, applied: {device}} = result.value
        const heard = Verdict.problem(Verdict.spans(events.notes, sampleRate, frames), Verdict.peakOf(audition.match))
        if (heard.nonEmpty()) {
            RuntimeNotifier.notify({
                message: `${heard.unwrap("heard")}. Its preset, ${device.label.getValue()}, is on a new track ${from}; `
                    + "undo removes it. Other settings may give a sound." + (note.length > 0 ? ` Note: ${note}.` : ""),
                icon: "Warning"
            })
            return
        }
        const keys = events.notes.filter(note => note.type === SoundMatch.NoteOn).map(note => note.key).join(", ")
        RuntimeNotifier.notify({
            message: `Created the preset ${device.label.getValue()} on a new track ${from}: ${events.parameters.length} parameters, `
                + `MIDI note ${keys} (${backend}, ${seconds.toFixed(1)} s). Press play, or Sound Match > Play match.`
                + (note.length > 0 ? ` Note: ${note}.` : "")
        })
    }
    // the plugin on the device with the model chosen on it
    const heldSynth = (): Option<SoundMatch.Synth> =>
        adapter instanceof WclapInstrumentBoxAdapter ? SoundMatch.synthFor(adapter.box) : Option.None
    const soundMatch = async (): Promise<void> => {
        const files = await SoundMatch.chooseSounds("Reference sound", false,
            message => RuntimeNotifier.notify({message, icon: "Warning"}))
        if (files.length === 0) {return}
        const read = await Promises.tryCatch(SoundMatch.readSound(files[0]))
        if (read.status === "rejected") {
            RuntimeNotifier.notify({message: `Sound Match failed: ${SoundMatch.explain(read.error)}`, icon: "Warning"})
            return
        }
        const unheard = heldSynth().mapOr(synth => SoundMatch.unheard(synth, read.value), "")
        await runSoundMatch(SoundMatch.demoSettings(read.value.bytes), files[0].name, unheard)
    }
    // the inputs and the last assignment are kept per model: each bundle has its own audio inputs
    const quickInputs = (): ReadonlyArray<SoundMatch.Input> =>
        heldSynth().mapOr(synth => quick.inputs.get(synth.model) ?? Arrays.empty(), Arrays.empty())
    // the menu is built in the click that opens it, so the chosen bundle's inputs are read before
    const readQuickInputs = (): void => heldSynth().ifSome(synth => {
        if (quick.inputs.has(synth.model)) {return}
        SoundMatch.bundleInputs(synth).then(inputs => {quick.inputs.set(synth.model, inputs)},
            reason => console.warn(`[sound-match] no quick entries: ${SoundMatch.explain(reason)}`))
    })
    const warn = (message: string): void => RuntimeNotifier.notify({message, icon: "Warning"})
    // one file per audio input, every value at the bundle's default
    const matchAssignment = async (assignment: Roles.Assignment<File>): Promise<void> => {
        const held = heldSynth()
        if (held.isEmpty()) {return}
        const synth = held.unwrap("held")
        const audio: Record<string, ArrayBuffer> = {}
        const notes: Array<string> = []
        for (const {input, file} of assignment) {
            const read = await Promises.tryCatch(SoundMatch.readSound(file))
            if (read.status === "rejected") {return warn(`Sound Match failed: ${SoundMatch.explain(read.error)}`)}
            audio[input] = read.value.bytes
            const unheard = SoundMatch.unheard(synth, read.value)
            if (unheard.length > 0) {notes.push(`${file.name}: ${unheard}`)}
        }
        quick.last.set(synth.model, assignment)
        const [{input: first, file: source}] = assignment
        await runSoundMatch({...SoundMatch.demoSettings(audio[first]), audio}, source.name, notes.join("; "),
            `with ${Roles.describe(assignment)}`)
    }
    // a browser allows one chooser per click: a file that is still missing is asked for behind a button
    const matchRoles = async (): Promise<void> => {
        const audio = Roles.audioOf(quickInputs())
        const captions = audio.map(({name}) => Roles.captionOf(name))
        const files = [...await SoundMatch.chooseSounds(`${audio.length} sounds: ${captions.join(", then ")}`, true, warn)]
        if (files.length === 0) {return}
        if (files.length > audio.length) {return warn(`Choose ${audio.length} files: ${captions.join(", then ")}.`)}
        while (files.length < audio.length) {
            const {name} = audio[files.length]
            const hint = Roles.hintOf(name)
            const approved = await RuntimeNotifier.approve({
                headline: "Sound Match",
                message: `${Roles.describe(audio.slice(0, files.length).map(({name}, index) => ({input: name, file: files[index]})))}. `
                    + `Now choose the file for the ${Roles.captionOf(name)}${hint.length > 0 ? ` (${hint})` : ""}.`,
                approveText: "Choose...", cancelText: "Cancel"
            })
            if (!approved) {return}
            const more = await SoundMatch.chooseSounds(Roles.captionOf(name), false, warn)
            if (more.length === 0) {return}
            files.push(more[0])
        }
        await Roles.assign(audio, files).match({none: () => Promise.resolve(), some: matchAssignment})
    }
    // only for a bundle with more than one audio input; "again" moves each file to the next role, a swap for two
    const roleItems = (): ReadonlyArray<MenuItem> => Roles.entryLabel(quickInputs()).match({
        none: () => [],
        some: label => [
            MenuItem.default({label}).setTriggerProcedure(() => {matchRoles()}),
            ...heldSynth().flatMap(synth => Option.wrap(quick.last.get(synth.model))).map(last => Roles.rotate(last)).match({
                none: () => [],
                some: next => [MenuItem.default({label: `Match again: ${Roles.describe(next)}`})
                    .setTriggerProcedure(() => {matchAssignment(next)})]
            })
        ]
    })
    const audition = (pick: (sounds: SoundMatch.Audition) => Option<ReadonlyArray<Float32Array>>): void => {
        SoundMatch.auditionOf(uuidString).ifSome(sounds => pick(sounds).ifSome(channels => {
            service.audioContext.resume().then(() => SoundMatch.play(service.audioContext, channels, sounds.sampleRate), EmptyExec)
        }))
    }
    // the two sounds of the match that made this device: absent on any other device and after a reload
    const auditionItems = (): ReadonlyArray<MenuItem> => SoundMatch.auditionOf(uuidString).match({
        none: () => [],
        some: ({reference}) => [
            MenuItem.default({label: "Play match"}).setTriggerProcedure(() => audition(({match}) => Option.wrap(match))),
            MenuItem.default({label: "Play reference", selectable: reference.nonEmpty()})
                .setTriggerProcedure(() => audition(({reference}) => reference))
        ]
    })
    const hear = (file: File): void => {
        service.audioContext.resume().then(() => SoundMatch.hear(service.audioContext, file))
            .catch((reason: unknown) => warn(`Could not play ${file.name}: ${SoundMatch.explain(reason)}`))
    }
    const fetchBundled = (sounds: ReadonlyArray<SoundMatch.BundledSound>): Promise<ReadonlyArray<File>> =>
        Promise.all(sounds.map(sound => SoundMatch.bundledSound(sound)))
    const matchBundled = (sounds: ReadonlyArray<SoundMatch.BundledSound>): void => {
        fetchBundled(sounds).then(files => Roles.assign(quickInputs(), files).match({none: () => Promise.resolve(), some: matchAssignment}),
            (reason: unknown) => warn(`Sound Match failed: ${SoundMatch.explain(reason)}`))
    }
    // one menu level per audio input, in the bundle's order: the last level's entry runs the match
    const bundledLevel = (picked: ReadonlyArray<SoundMatch.BundledSound>): ReadonlyArray<MenuItem> => {
        const audio = Roles.audioOf(quickInputs())
        const {name} = audio[picked.length]
        return SoundMatch.soundsFor(name).map((sound, index, listed) => {
            const chosen = [...picked, sound]
            const item = MenuItem.default({
                label: audio.length === 1 ? sound.name : `${Roles.titleOf(name)}: ${sound.name}`,
                separatorBefore: index > 0 && sound.suits !== listed[index - 1].suits
            })
            return chosen.length === audio.length ? item.setTriggerProcedure(() => matchBundled(chosen))
                : item.setRuntimeChildrenProcedure(sub => sub.addMenuItem(...bundledLevel(chosen)))
        })
    }
    // the sounds of the site, for a visitor without a file: matched from the menu, or heard first
    const bundledItems = (): ReadonlyArray<MenuItem> => Roles.bundledLabel(quickInputs()).match({
        none: () => [],
        some: label => SoundMatch.soundsFor("").length === 0 ? [] : [
            MenuItem.default({label, separatorBefore: true}).setRuntimeChildrenProcedure(sub => sub.addMenuItem(...bundledLevel([]))),
            MenuItem.default({label: "Listen to a bundled sound"}).setRuntimeChildrenProcedure(sub => sub.addMenuItem(
                ...SoundMatch.soundsFor("").map(sound => MenuItem.default({label: sound.name})
                    .setTriggerProcedure(() => {fetchBundled([sound]).then(([file]) => hear(file), (reason: unknown) => warn(SoundMatch.explain(reason)))}))))
        ]
    })
    const chooseModel = (synth: SoundMatch.Synth): void => {
        if (!(adapter instanceof WclapInstrumentBoxAdapter)) {return}
        SoundMatch.choose(project, adapter.box, synth)
    }
    const openOptions = (): void => heldSynth().ifSome(synth =>
        SoundMatchDialog.open(synth, SoundMatch.modelsOf(synth.clapId), hear,
            ({settings, sourceName, note, from}) => {runSoundMatch(settings, sourceName, note, from)},
            other => {
                chooseModel(other)
                openOptions()
            })
            .catch(error => RuntimeNotifier.notify({
                message: `Sound Match failed: ${SoundMatch.explain(error)}`, icon: "Warning"
            })))
    // only for a plugin with more than one model: the checked one is what every entry of this menu runs
    const modelItems = (): ReadonlyArray<MenuItem> => heldSynth().match({
        none: () => [],
        some: held => {
            const models = SoundMatch.modelsOf(held.clapId)
            return models.length < 2 ? [] : [MenuItem.default({label: `Model: ${held.modelName}`, separatorBefore: true})
                .setRuntimeChildrenProcedure(sub => sub.addMenuItem(...models.map(synth =>
                    MenuItem.default({label: synth.modelName, checked: synth === held})
                        .setTriggerProcedure(() => chooseModel(synth)))))]
        }
    })
    const savedState = (): Uint8Array => {
        const bytes = adapter.box.pluginState.getValue()
        return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    }
    // the plugin is asked to save first, so an edit made in its own window a moment ago is in the file
    const downloadPreset = async (format: PresetFile.Format): Promise<void> => {
        engine.wclapSaveState(uuid)
        await Wait.timeSpan(TimeSpan.millis(PresetSaveWaitMs))
        const made = PresetFile.wrap(format, savedState(), adapter.box.label.getValue())
        if (made.isEmpty()) {return warn(`No preset to download: ${PresetFile.refusal(format, savedState()).unwrapOrElse("unknown")}.`)}
        const {name, bytes} = made.unwrap("made")
        const saved = await Promises.tryCatch(Files.save(bytes.buffer, {
            suggestedName: name, types: [{description: "Preset", accept: {"application/octet-stream": [format.extension]}}]
        }))
        if (saved.status === "rejected" && !Errors.isAbort(saved.error)) {warn(`Could not save ${name}: ${SoundMatch.explain(saved.error)}`)}
    }
    // only for a synth whose row names a preset file; greyed out, with the reason, while there is no state to write
    const presetItems = (): ReadonlyArray<MenuItem> => heldSynth().flatMap(synth => synth.preset).match({
        none: () => [],
        some: format => {
            const reason = PresetFile.refusal(format, savedState())
            return [MenuItem.default({
                label: `Download preset (${format.extension})${reason.mapOr(why => `: ${why}`, "")}`,
                separatorBefore: true, selectable: reason.isEmpty()
            }).setTriggerProcedure(() => {downloadPreset(format)})]
        }
    })
    const soundMatchMenu = MenuItem.root().setRuntimeChildrenProcedure(parent => parent.addMenuItem(
        ...auditionItems(),
        MenuItem.default({label: "Match an audio file...", separatorBefore: SoundMatch.auditionOf(uuidString).nonEmpty()})
            .setTriggerProcedure(() => {soundMatch()}),
        ...roleItems(),
        ...bundledItems(),
        MenuItem.default({label: "Match with options...", separatorBefore: true}).setTriggerProcedure(openOptions),
        ...modelItems(),
        ...presetItems(),
        MenuItem.default({label: "Listening examples", separatorBefore: true})
            .setTriggerProcedure(() => {window.open("/examples/", "_blank")})
    ))
    // an instrument that holds no plugin offers each synth's plugin in one click; the download shows on the device
    const loadSoundMatchGroup: HTMLElement = <div className="group hidden"/>
    const loadButton = (synth: SoundMatch.Synth, megabytes: Option<number>): HTMLElement => (
        <Button lifecycle={lifecycle}
                onClick={() => useSoundMatchPlugin(synth)}
                appearance={{
                    framed: true, cursor: "pointer", color: Colors.green,
                    tooltip: `Download the plugin once${megabytes.mapOr(size => ` (${size} MB)`, "")} and load it into this device`
                }}>
            <span className="button-label">Load {synth.name}</span>
        </Button>
    )
    const soundMatchGroup: HTMLElement = (
        <div className="group hidden">
            <MenuButton root={soundMatchMenu}
                        appearance={{
                            framed: true, color: Colors.shadow, activeColor: Colors.white,
                            tooltip: "Generate a preset for this synth from a reference sound"
                        }}>
                <span className="button-label">Sound Match</span>
            </MenuButton>
        </div>
    )
    const showSoundMatch = (): void => {
        const clapId = adapter.clapIdField.getValue()
        soundMatchGroup.classList.toggle("hidden", adapter.type !== "instrument" || SoundMatch.synthOf(clapId).isEmpty())
        loadSoundMatchGroup.classList.toggle("hidden", adapter.type !== "instrument" || clapId.length > 0)
    }
    SoundMatch.bundledSounds().catch((reason: unknown) => console.warn(`[sound-match] no bundled sounds: ${SoundMatch.explain(reason)}`))
    // a plugin that is not built has no digest and so no size: its Load click reports that
    SoundMatch.synths()
        .then(() => Promise.all(SoundMatch.entries().map(async synth =>
            loadButton(synth, Option.wrap(await SoundMatch.pluginSize(synth).catch(() => undefined))))))
        .then(buttons => {
            loadSoundMatchGroup.replaceChildren(...buttons)
            showSoundMatch()
            readQuickInputs()
        }, (reason: unknown) => console.warn(reason))
    // The hub notifies per child, so an earlier child's notification sees later children without an adapter yet
    const parameterOf = (paramBox: WclapParameterBox): Optional<AutomatableParameterFieldAdapter> =>
        adapter.parameters.parameters().find(parameter => parameter.address.equals(paramBox.value.address))
    // the input waits for the closing menu, which restores focus and would swallow the typed text
    const pointer = {x: 0, y: 0}
    const enterPercentage = (parameter: AutomatableParameterFieldAdapter): void => {
        const layers = Layers.get(parametersButton)
        const budget = {frames: 30}
        const open = (): void => {
            if (layers.hasFlyout && budget.frames-- > 0) {
                AnimationFrame.once(open)
                return
            }
            const origin = layers.flyout.getBoundingClientRect()
            const resolvers = Promise.withResolvers<string>()
            resolvers.promise.then(text => {
                const value = parseFloat(text)
                if (!isFinite(value)) {return}
                editing.modify(() => parameter.setUnitValue(clamp(value / 100.0, 0.0, 1.0)))
                editing.mark()
            }, EmptyExec)
            layers.flyout.appendChild(
                <FloatingTextInput position={{x: pointer.x - origin.left, y: pointer.y - origin.top}}
                                   value={(parameter.getUnitValue() * 100.0).toFixed(1)}
                                   unit="%"
                                   numeric
                                   resolvers={resolvers}/>
            )
        }
        AnimationFrame.once(open)
    }
    const parameterItems = (parameter: AutomatableParameterFieldAdapter): ReadonlyArray<MenuItem> => [
        MenuItem.default({label: "Enter Percentage..."}).setTriggerProcedure(() => enterPercentage(parameter)),
        ...parameterContextItems(editing, midiLearning, adapter.deviceHost().audioUnitBoxAdapter().tracks, parameter)
    ]
    const populateParameters = (parent: MenuItem): void => {
        const entries = parametersField.pointerHub.incoming().flatMap(({box}) => {
            const paramBox = asInstanceOf(box, WclapParameterBox)
            const parameter = parameterOf(paramBox)
            const hidden = (paramBox.flags.getValue() & 4) !== 0 // CLAP_PARAM_IS_HIDDEN
            return isDefined(parameter) && !hidden
                ? [{module: paramBox.module.getValue(), name: paramBox.label.getValue(), value: parameter}] : []
        })
        const populate = (parent: MenuItem, tree: ParameterTree<AutomatableParameterFieldAdapter>): void => {
            parent.addMenuItem(...tree.groups.map(({label, tree: child}) =>
                MenuItem.default({label}).setRuntimeChildrenProcedure(sub => populate(sub, child))))
            parent.addMenuItem(...tree.items.map(({label, value}) => MenuItem.default({label})
                .setRuntimeChildrenProcedure(leaf => leaf.addMenuItem(...parameterItems(value)))))
        }
        populate(parent, WclapParameterTree.build(entries))
    }
    const parametersMenu = MenuItem.root().setRuntimeChildrenProcedure(populateParameters)
    const byLabel = (a: { label: string }, b: { label: string }): number =>
        StringComparator(a.label.toLowerCase(), b.label.toLowerCase())
    const isCurrent = (url: string, {clapId}: WclapPluginInfo): boolean =>
        url === adapter.urlField.getValue() && clapId === adapter.clapIdField.getValue()
    const stored: { plugins: ReadonlyArray<LabeledStoredPlugin> } = {plugins: []}
    const refreshStored = (): void => {
        WclapDescriber.stored().then(plugins => {
            const urls = Array.from(new Set(plugins.map(({url}) => url)))
            stored.plugins = urls
                .flatMap(url => {
                    const bundle = plugins.filter(plugin => plugin.url === url)
                    const shortNames = WclapNames.distinct(bundle.map(({info}) => info.name))
                    return bundle.map((plugin, index) => {
                        const {vendor} = plugin.info
                        return {...plugin, label: vendor.length > 0 ? `${shortNames[index]} (${vendor})` : shortNames[index]}
                    })
                })
                .filter(({info}) => kindOf(info) === kind)
                .toSorted(byLabel)
        }, EmptyExec)
    }
    const cloud: { root: CloudFolder, community: CloudFolder, plugins: ReadonlyArray<CloudPlugin>, loaded: boolean } =
        {root: EmptyCloudFolder, community: EmptyCloudFolder, plugins: [], loaded: false}
    // asked again while the catalogue is empty (it could not be fetched): the next menu then lists it
    const refreshCloud = (): void => {
        WclapCatalog.get().trees().then(({cloud: {folders}, community}) => {
            const toFolder = ({name, folders, wclaps}: WclapIndexFolder): CloudFolder => ({
                name,
                folders: (folders ?? []).map(toFolder).filter(folder => folder.folders.length > 0 || folder.plugins.length > 0),
                plugins: (wclaps ?? [])
                    .flatMap(({uuid, name, plugins}) => {
                        const shortNames = WclapNames.distinct(plugins.map(info => info.name))
                        return plugins.map((info, index) => ({uuid, label: plugins.length > 1 ? shortNames[index] : name, info}))
                    })
                    .filter(({info}) => kindOf(info) === kind)
                    .toSorted(byLabel)
            })
            cloud.root = toFolder({name: "", folders})
            // the community index holds one "Community" folder, its content is the menu's Community entry
            const shared = toFolder({name: "", folders: community.folders}).folders
            cloud.community = {
                name: "",
                folders: shared.flatMap(folder => folder.folders),
                plugins: shared.flatMap(folder => folder.plugins).toSorted(byLabel)
            }
            const collect = ({folders, plugins}: CloudFolder): ReadonlyArray<CloudPlugin> => [...plugins, ...folders.flatMap(collect)]
            cloud.plugins = [...collect(cloud.root), ...collect(cloud.community)]
            cloud.loaded = true
        }, EmptyExec)
    }
    refreshCloud()
    const populateCloud = (parent: MenuItem, {folders, plugins}: CloudFolder): void => {
        parent.addMenuItem(...folders.map(folder => MenuItem.default({label: folder.name, icon: IconSymbol.Folder})
            .setRuntimeChildrenProcedure(sub => populateCloud(sub, folder))))
        parent.addMenuItem(...plugins.map(({uuid, label, info}) =>
            MenuItem.default({label, checked: isCurrent(WclapStorage.urlOf(uuid), info)})
                .setTriggerProcedure(() => useCloud(uuid, info))))
    }
    const populatePlugins = (parent: MenuItem): void => {
        if (cloud.plugins.length === 0) {refreshCloud()}
        // a cloud plugin picked once is stored too, it stays listed under Cloud only
        const cloudUrls = new Set(cloud.plugins.map(({uuid}) => WclapStorage.urlOf(uuid)))
        const local = stored.plugins.filter(({url}) => !cloudUrls.has(url))
        const hasPlugins = ({folders, plugins}: CloudFolder): boolean => plugins.length > 0 || folders.some(hasPlugins)
        parent.addMenuItem(
            MenuItem.default({label: "Cloud", icon: IconSymbol.CloudFolder, selectable: !cloud.loaded || hasPlugins(cloud.root)})
                .setRuntimeChildrenProcedure(sub => cloud.loaded
                    ? populateCloud(sub, cloud.root)
                    : sub.addMenuItem(MenuItem.default({label: "Loading...", selectable: false}))),
            MenuItem.default({label: "Community", icon: IconSymbol.Folder, selectable: !cloud.loaded || hasPlugins(cloud.community)})
                .setRuntimeChildrenProcedure(sub => cloud.loaded
                    ? populateCloud(sub, cloud.community)
                    : sub.addMenuItem(MenuItem.default({label: "Loading...", selectable: false}))),
            MenuItem.default({label: "Local", icon: IconSymbol.UserFolder, selectable: local.length > 0})
                .setRuntimeChildrenProcedure(sub => sub.addMenuItem(...local.map(({url, label, info}) =>
                    MenuItem.default({label, checked: isCurrent(url, info)})
                        .setTriggerProcedure(() => {
                            pick.generation++
                            engine.wclapRetry(url)
                            select(url, info)
                        })))),
            ...SoundMatch.entries().map((synth, index) => MenuItem.default({
                label: synth.name, separatorBefore: index === 0, hidden: kind !== "instrument",
                selectable: adapter.box.parameters.pointerHub.isEmpty(),
                checked: heldSynth().mapOr(held => held.name === synth.name, false)
            }).setTriggerProcedure(() => useSoundMatchPlugin(synth))),
            MenuItem.default({label: "Import WebCLAP...", separatorBefore: SoundMatch.known().length === 0})
                .setTriggerProcedure(() => {
                    pick.generation++
                    browse()
                })
        )
        refreshStored()
    }
    const pluginMenu = MenuItem.root().setRuntimeChildrenProcedure(populatePlugins)
    const openLabel: HTMLElement = <span>Open UI</span>
    const openButton: HTMLElement = (
        <Button lifecycle={lifecycle}
                onClick={() => WclapWindows.toggle(service, adapter, state.info?.name ?? adapter.labelField.getValue())}
                appearance={{
                    framed: true,
                    cursor: "pointer",
                    color: Colors.blue,
                    tooltip: "Show or hide the plugin's own window"
                }}>
            <span className="button-label">{openLabel}</span>
        </Button>
    )
    const parametersButton: HTMLElement = (
        <MenuButton root={parametersMenu}
                    appearance={{
                        framed: true,
                        color: Colors.shadow,
                        activeColor: Colors.white,
                        tooltip: "Automate, modulate or MIDI learn a parameter"
                    }}>
            <span className="button-label">Parameters</span>
        </MenuButton>
    )
    const pluginButtons: HTMLElement = <div className="group plugin">{openButton}{parametersButton}</div>
    const populateAudioIn = (parent: MenuItem): void => {
        if (adapter.type !== "instrument") {return}
        const fields = adapter.audioInputs
        const count = Math.min(state.inputs.length, fields.length)
        const menuOf = (sideChain: PointerField<Pointers.SideChain>) =>
            ({sideChain, rootBoxAdapter: project.rootBoxAdapter, editing, deviceHost})
        if (count === 1) {
            populateSidechainMenu(parent, menuOf(fields[0]))
            return
        }
        for (let index = 0; index < count; index++) {
            const {name} = state.inputs[index]
            parent.addMenuItem(MenuItem.default({
                label: name.length > 0 ? name : `Input ${index + 1}`,
                checked: fields[index].targetAddress.nonEmpty()
            }).setRuntimeChildrenProcedure(sub => populateSidechainMenu(sub, menuOf(fields[index]))))
        }
    }
    const audioInMenu = MenuItem.root().setRuntimeChildrenProcedure(populateAudioIn)
    const audioInLabel: HTMLElement = <span className="button-label">Audio In</span>
    const audioInGroup: HTMLElement = (
        <div className="group hidden">
            <MenuButton root={audioInMenu}
                        appearance={{
                            framed: true,
                            color: Colors.shadow,
                            activeColor: Colors.white,
                            tooltip: "Route a track into the plugin's audio input"
                        }}>
                {audioInLabel}
            </MenuButton>
        </div>
    )
    const showAudioIn = (): void => {
        const connected = adapter.type === "instrument"
            && adapter.audioInputs.slice(0, state.inputs.length).some(field => field.targetAddress.nonEmpty())
        audioInLabel.classList.toggle("has-source", connected)
        audioInGroup.classList.toggle("hidden", adapter.type !== "instrument" || !state.ready || state.inputs.length === 0)
    }
    if (adapter.type === "instrument") {
        lifecycle.ownAll(...adapter.audioInputs.map(field => field.subscribe(showAudioIn)))
    }
    const showStatus = (): void => {
        // a plugin without a window of its own is played through the Parameters menu
        openLabel.textContent = WclapWindows.isOpen(uuidString) ? "Close UI" : state.ready && !state.editor ? "No UI" : "Open UI"
        openButton.classList.toggle("disabled", !state.ready || !state.editor)
        parametersButton.classList.toggle("disabled", !state.ready)
    }
    const title = (): string => state.info?.name ?? adapter.labelField.getValue()
    const minimized = adapter.minimizedField.getValue()
    const buttonsRow: HTMLElement = (
        <div className="buttons">
            <div className="group">
                <MenuButton root={pluginMenu}
                            appearance={{
                                framed: true, color: Colors.shadow, activeColor: Colors.white,
                                tooltip: "Pick a plugin from the openDAW cloud or this device, or import one"
                            }}>
                    <span className="button-label">Load Plugin</span>
                </MenuButton>
            </div>
            {updateGroup}
            {pluginButtons}
            {loadSoundMatchGroup}
            {soundMatchGroup}
            {audioInGroup}
        </div>
    )
    const aboutText: HTMLElement = (
        <p className="about">
            Hosts a <a href="https://github.com/free-audio/web-clap" target="_blank"
                       rel="noopener">WebCLAP</a> bundle,
            a CLAP plugin compiled to WebAssembly. Pick one from the openDAW cloud or import a
            .wclap.tar.gz or a bare .wasm from disk.
        </p>
    )
    const panelArea: HTMLElement = <div className="panel hidden" style={{width: `${PANEL_HEIGHT}px`}}/>
    const controls: HTMLElement = <div className={className}>{pluginBox}{buttonsRow}{aboutText}{panelArea}</div>
    // panel strategy: the plugin's own page fills the device body, the device controls move into the menu
    const panel = {active: false, framed: false, generation: 0}
    const panelSession = lifecycle.own(new Terminator())
    const features = (): ReadonlyArray<string> => (state.info ?? state.catalog)?.features ?? []
    const wantsPanel = (): boolean => features().includes(DEVICE_PANEL_FEATURE)
    const declaredWidth = (): number => {
        const feature = features().find(feature => feature.startsWith(DEVICE_PANEL_WIDTH_FEATURE))
        const width = isDefined(feature) ? parseInt(feature.slice(DEVICE_PANEL_WIDTH_FEATURE.length), 10) : NaN
        return Number.isFinite(width) && width > 0 ? width : PANEL_HEIGHT
    }
    const dropPanel = (): void => {
        state.panel = false
        showStrategy()
    }
    const openPanelFrame = async (generation: number): Promise<void> => {
        const current = (): boolean => generation === panel.generation
        const opened = await engine.wclapOpenPanel(uuid, PANEL_HEIGHT)
        if (opened.uri.length === 0) {
            if (current()) {dropPanel()}
            return
        }
        const guiSession = {held: true}
        const release = (): void => {
            if (!guiSession.held) {return}
            guiSession.held = false
            engine.wclapCloseGui(uuid)
        }
        if (!current()) {return release()}
        const bundle = await WclapBundles.fetch(adapter.urlField.getValue()).catch(error => {
            release()
            throw error
        })
        if (!current()) {return release()}
        const frame = panelSession.own(WclapFrame({
            service, adapter, bundle, uri: opened.uri,
            reload: async () => {
                release()
                const {uri} = await engine.wclapOpenPanel(uuid, PANEL_HEIGHT)
                guiSession.held = uri.length > 0
                return uri
            },
            reloaded: () => Promise.resolve(),
            release,
            lost: dropPanel,
            scroll: (deltaX, deltaY, deltaMode) => frame.iframe.dispatchEvent(new WheelEvent("wheel", {
                bubbles: true, cancelable: true, deltaX, deltaY, deltaMode
            })),
            transparent: true
        }))
        panelArea.style.width = `${opened.width > 0 ? opened.width : declaredWidth()}px`
        panelArea.appendChild(frame.iframe)
        panelSession.own(frame.listen(window))
    }
    const showStrategy = (): void => {
        const active = wantsPanel() && !state.failed && (!state.ready || state.panel)
        if (active !== panel.active) {
            panel.active = active
            controls.classList.toggle("panel-view", active)
            for (const element of [pluginBox, buttonsRow, aboutText]) {element.classList.toggle("hidden", active)}
            panelArea.classList.toggle("hidden", !active)
        }
        if (!panel.framed) {panelArea.style.width = `${declaredWidth()}px`}
        const framed = active && state.ready && !minimized
        if (framed === panel.framed) {return}
        panel.framed = framed
        panel.generation++
        panelSession.terminate()
        panelArea.replaceChildren()
        panelArea.style.width = `${declaredWidth()}px`
        if (framed) {
            openPanelFrame(panel.generation)
                .catch(error => RuntimeNotifier.notify({message: `Could not open the plugin panel: ${error}`, icon: "Warning"}))
        }
    }
    const populatePanelMenu = (parent: MenuItem): void => {
        if (!panel.active) {return}
        parent.addMenuItem(
            MenuItem.default({
                label: WclapWindows.isOpen(uuidString) ? "Close Window" : "Open Window",
                selectable: state.ready && state.editor, separatorBefore: true
            }).setTriggerProcedure(() => WclapWindows.toggle(service, adapter, title(), state.panel)),
            MenuItem.default({label: "Load Plugin"}).setRuntimeChildrenProcedure(populatePlugins),
            MenuItem.default({label: "Update", selectable: successor.plugin.nonEmpty()})
                .setTriggerProcedure(() => successor.plugin.ifSome(({uuid, info}) => useCloud(uuid, info))),
            MenuItem.default({label: "Parameters", selectable: state.ready}).setRuntimeChildrenProcedure(populateParameters)
        )
        if (adapter.type === "instrument" && state.ready && state.inputs.length > 0) {
            parent.addMenuItem(MenuItem.default({label: "Audio In"}).setRuntimeChildrenProcedure(populateAudioIn))
        }
    }
    lifecycle.ownAll(
        Events.subscribe(globalThis, "pointermove", (event: PointerEvent) => {
            pointer.x = event.clientX
            pointer.y = event.clientY
        }, {capture: true}),
        Events.subscribe(globalThis, "pointerdown", (event: PointerEvent) => {
            pointer.x = event.clientX
            pointer.y = event.clientY
        }, {capture: true}),
        adapter.clapIdField.catchupAndSubscribe(field => {
            pluginButtons.classList.toggle("hidden", field.getValue().length === 0)
            showSoundMatch()
            readQuickInputs()
            showPlugin()
        }),
        adapter instanceof WclapInstrumentBoxAdapter
            ? SoundMatch.subscribeChoice(adapter.box, readQuickInputs) : Terminable.Empty,
        adapter.urlField.subscribe(showPlugin),
        engine.subscribeWclapStatus(uuidString, status => {
            state.ready = status.state === "ready"
            state.failed = status.state === "failed"
            state.editor = status.editor === true
            state.panel = status.panel === true
            vendorLabel.classList.toggle("failed", status.state === "failed")
            vendorLabel.textContent = status.state === "ready"
                ? state.info?.vendor ?? ""
                : status.state === "failed" ? `Failed: ${status.message}` : status.message.length > 0 ? status.message : "Loading..."
            vendorLabel.title = status.message
            state.inputs = status.inputs
            showAudioIn()
            showStatus()
            showStrategy()
        }),
        WclapWindows.subscribe(uuidString, showStatus),
        WclapGuis.subscribeShow(uuidString, visible => {if (visible) {WclapWindows.show(service, adapter, title(), state.panel)}})
    )
    showStatus()
    refreshStored()
    return (
        <DeviceEditor lifecycle={lifecycle}
                      service={service}
                      adapter={adapter}
                      populateMenu={parent => {
                          if (adapter.type === "instrument") {
                              MenuItems.forAudioUnitInput(parent, service, deviceHost)
                          } else {
                              MenuItems.forEffectDevice(parent, service, deviceHost, adapter)
                          }
                          populatePanelMenu(parent)
                      }}
                      populateControls={() => controls}
                      populateMeter={() => adapter.type === "midi-effect" ? (
                          <DeviceMidiMeter lifecycle={lifecycle}
                                           receiver={project.liveStreamReceiver}
                                           address={adapter.address}/>
                      ) : (
                          <DevicePeakMeter lifecycle={lifecycle}
                                           receiver={project.liveStreamReceiver}
                                           address={adapter.address}/>
                      )}
                      icon={adapter.type === "instrument" ? InstrumentFactories.Wclap.defaultIcon
                          : adapter.type === "midi-effect" ? EffectFactories.MidiNamed.WclapMidi.defaultIcon
                              : EffectFactories.AudioNamed.Wclap.defaultIcon}/>
    )
}
