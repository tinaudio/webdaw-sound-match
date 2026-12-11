import {Option} from "@opendaw/lib-std"

// A plugin's saved state as the preset file its desktop build opens; the format is named by the synth's registry row
export namespace PresetFile {
    // `fxp`: a VST2 chunk preset, a 60-byte header and then the state. `fxId` is the plugin's four-character VST2 id,
    // `stateMagic` the four characters a state of this plugin begins with
    export type Extension = `.${string}`
    export type Format = { kind: "fxp", extension: Extension, fxId: string, fxVersion: number, stateMagic: string }
    export const isExtension = (text: string): text is Extension => text.startsWith(".")
    export type File = { name: string, bytes: Uint8Array<ArrayBuffer> }

    export const FxpHeaderBytes = 60
    const NameBytes = 28
    const ascii = (text: string): Array<number> => Array.from(text, char => char.charCodeAt(0))

    // Why a state cannot be written as this format, empty when it can
    export const refusal = (format: Format, state: Uint8Array): Option<string> => {
        if (state.length === 0) {return Option.wrap("the plugin has not saved a state yet")}
        const magic = String.fromCharCode(...state.subarray(0, format.stateMagic.length))
        return magic === format.stateMagic ? Option.None
            : Option.wrap(`the plugin's state does not begin with ${format.stateMagic}`)
    }

    // A file name any file system takes: letters, digits, dot, dash, underscore and single spaces
    export const fileName = (label: string, extension: string): string => {
        const stem = label.normalize("NFKD").replace(/[^A-Za-z0-9._ -]+/g, " ").replace(/\s+/g, " ").trim()
            .replace(/^[. ]+|[. ]+$/g, "").substring(0, 80)
        return `${stem.length > 0 ? stem : "preset"}${extension}`
    }

    // vstfxstore.h fxChunkSet with one program, big-endian; byteSize is 0, as the plugin's own files have it
    export const wrap = (format: Format, state: Uint8Array, label: string): Option<File> => {
        if (refusal(format, state).nonEmpty()) {return Option.None}
        const bytes = new Uint8Array(FxpHeaderBytes + state.length)
        const view = new DataView(bytes.buffer)
        const name = fileName(label, format.extension)
        bytes.set(ascii("CcnK"), 0)
        bytes.set(ascii("FPCh"), 8)
        view.setInt32(12, 1)
        bytes.set(ascii(format.fxId), 16)
        view.setInt32(20, format.fxVersion)
        view.setInt32(24, 1)
        bytes.set(ascii(name.substring(0, name.length - format.extension.length)).slice(0, NameBytes - 1), 28)
        view.setInt32(56, state.length)
        bytes.set(state, FxpHeaderBytes)
        return Option.wrap({name, bytes})
    }
}
