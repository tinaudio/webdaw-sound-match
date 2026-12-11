import {describe, expect, it} from "vitest"
import {Roles} from "./Roles"

const audio = (name: string) => ({name, kind: "audio"})
const sketchBundle = [audio("content"), audio("sketch"), {name: "noise", kind: "noise"}, {name: "steps", kind: "value"}]
const file = (name: string) => ({name})

describe("the quick entry of a bundle that hears more than one sound", () => {
    it("is absent for a bundle with one audio input, whatever else it declares", () => {
        expect(Roles.entryLabel([audio("content"), {name: "noise", kind: "noise"}, {name: "sketch_cfg", kind: "value"}]).isEmpty()).toBe(true)
        expect(Roles.entryLabel([]).isEmpty()).toBe(true)
    })
    it("names the role of each audio input, in the bundle's order", () => {
        expect(Roles.entryLabel(sketchBundle).unwrap("label")).toBe("Match a reference and a control sound...")
        expect(Roles.entryLabel([audio("sketch"), audio("content")]).unwrap("label")).toBe("Match a control sound and a reference...")
    })
    it("calls an input it has no caption for by its name", () => {
        expect(Roles.entryLabel([audio("content"), audio("room"), audio("sketch")]).unwrap("label")).toBe("Match a reference, a room and a control sound...")
    })
})

describe("files to roles", () => {
    it("gives each audio input one file, in order", () => {
        expect(Roles.assign(sketchBundle, [file("a.wav"), file("b.wav")]).unwrap("assignment"))
            .toEqual([{input: "content", file: file("a.wav")}, {input: "sketch", file: file("b.wav")}])
    })
    it("refuses any other number of files", () => {
        expect(Roles.assign(sketchBundle, [file("a.wav")]).isEmpty()).toBe(true)
        expect(Roles.assign(sketchBundle, [file("a.wav"), file("b.wav"), file("c.wav")]).isEmpty()).toBe(true)
    })
    it("swaps the roles of two files, and back", () => {
        const assignment = Roles.assign(sketchBundle, [file("a.wav"), file("b.wav")]).unwrap("assignment")
        const swapped = Roles.rotate(assignment)
        expect(swapped).toEqual([{input: "content", file: file("b.wav")}, {input: "sketch", file: file("a.wav")}])
        expect(Roles.rotate(swapped)).toEqual(assignment)
    })
    it("says which file played which role", () => {
        const assignment = Roles.assign(sketchBundle, [file("a.wav"), file("b.wav")]).unwrap("assignment")
        expect(Roles.describe(assignment)).toBe("a.wav as reference, b.wav as control sound")
        expect(Roles.describe(Roles.rotate(assignment))).toBe("b.wav as reference, a.wav as control sound")
    })
})

describe("the entry that matches bundled sounds", () => {
    it("asks for one sound per audio input, by role, in the bundle's order", () => {
        expect(Roles.bundledLabel(sketchBundle).unwrap("label")).toBe("Match bundled sounds: reference, then control sound")
    })
    it("asks for one sound when the bundle hears one, and is absent when it hears none", () => {
        expect(Roles.bundledLabel([audio("content")]).unwrap("label")).toBe("Match a bundled sound")
        expect(Roles.bundledLabel([{name: "noise", kind: "noise"}]).isEmpty()).toBe(true)
    })
})
