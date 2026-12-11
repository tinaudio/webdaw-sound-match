import {describe, expect, it} from "vitest"
import {PresetFile} from "./PresetFile"

const format: PresetFile.Format = {kind: "fxp", extension: ".fxp", fxId: "cjs3", fxVersion: 1, stateMagic: "sub3"}
const state = Uint8Array.from([..."sub3"].map(char => char.charCodeAt(0)).concat([9, 8, 7, 6, 5]))
const text = (bytes: Uint8Array, from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to))

describe("a plugin state as an .fxp file", () => {
    it("is the 60-byte chunk header of one program and then the state, byte for byte", () => {
        const {name, bytes} = PresetFile.wrap(format, state, "Match Bright saw").unwrap("file")
        const view = new DataView(bytes.buffer)
        expect(name).toBe("Match Bright saw.fxp")
        expect(bytes.length).toBe(60 + state.length)
        expect([text(bytes, 0, 4), text(bytes, 8, 12), text(bytes, 16, 20)]).toEqual(["CcnK", "FPCh", "cjs3"])
        expect([view.getInt32(4), view.getInt32(12), view.getInt32(20), view.getInt32(24), view.getInt32(56)]).toEqual([0, 1, 1, 1, state.length])
        expect(text(bytes, 28, 28 + 16)).toBe("Match Bright saw")
        expect(Array.from(bytes.subarray(44, 56))).toEqual(new Array(12).fill(0))
        expect(Array.from(bytes.subarray(60))).toEqual(Array.from(state))
    })
    it("cuts the program name to 27 characters and keeps its last byte zero", () => {
        const {bytes} = PresetFile.wrap(format, state, "a".repeat(40)).unwrap("file")
        expect(text(bytes, 28, 55)).toBe("a".repeat(27))
        expect(bytes[55]).toBe(0)
    })
    it("is refused, with the reason, for no state and for a state that is not this plugin's", () => {
        expect(PresetFile.refusal(format, new Uint8Array(0)).unwrap("reason")).toBe("the plugin has not saved a state yet")
        expect(PresetFile.refusal(format, Uint8Array.from([1, 2, 3, 4, 5])).unwrap("reason")).toBe("the plugin's state does not begin with sub3")
        expect(PresetFile.wrap(format, new Uint8Array(0), "x").isEmpty()).toBe(true)
        expect(PresetFile.refusal(format, state).isEmpty()).toBe(true)
    })
})

describe("the file name of a preset", () => {
    it("keeps letters, digits, spaces, dots, dashes and underscores", () => {
        expect(PresetFile.fileName("Match reference 2", ".fxp")).toBe("Match reference 2.fxp")
        expect(PresetFile.fileName("Surge XT 1.3.4 (Sound Match)", ".fxp")).toBe("Surge XT 1.3.4 Sound Match.fxp")
    })
    it("drops what a file system refuses, and names an empty result", () => {
        expect(PresetFile.fileName("a/b\\c:d*e?f\"g<h>i|j", ".fxp")).toBe("a b c d e f g h i j.fxp")
        expect(PresetFile.fileName("  ../..  ", ".fxp")).toBe("preset.fxp")
        expect(PresetFile.fileName("Match Bright s…", ".fxp")).toBe("Match Bright s.fxp")
        expect(PresetFile.fileName("x".repeat(200), ".fxp").length).toBe(84)
    })
})
