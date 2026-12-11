import {describe, expect, it} from "vitest"
import {Verdict} from "./Verdict"

const note = (type: number, time: number, key = 60) => ({type, time, key, channel: 0, port_index: 0, note_id: -1})
const clip = (level: number) => [new Float32Array([0, level, -level / 2]), new Float32Array([0, 0, level / 4])]
const Rate = 44100
const Frames = 176400

describe("a match that cannot be heard is named", () => {
    it("says nothing about a note with a length and a clip with a level", () => {
        const played = Verdict.spans([note(0, 10100), note(1, 103282)], Rate, Frames)
        expect(played).toEqual([{on: 10100 / Rate, off: 103282 / Rate}])
        expect(Verdict.problem(played, Verdict.peakOf(clip(0.07))).isEmpty()).toBe(true)
    })
    it("names a note that ends on the frame it starts, with both times in seconds", () => {
        const played = Verdict.spans([note(0, 176399), note(1, 176399)], Rate, Frames)
        expect(Verdict.problem(played, Verdict.peakOf(clip(0))).unwrap("problem"))
            .toBe("Silent match: the model returned a note with no length (on at 4.000 s, off at 4.000 s)")
    })
    it("names a note of no length at the start of the clip too", () => {
        const played = Verdict.spans([note(0, 0), note(1, 0)], Rate, Frames)
        expect(Verdict.problem(played, 0).unwrap("problem")).toContain("on at 0.000 s, off at 0.000 s")
    })
    it("does not call a zero-length note silent when the clip has a level", () => {
        const played = Verdict.spans([note(0, 0), note(1, 0)], Rate, Frames)
        expect(Verdict.problem(played, 0.2).unwrap("problem")).toMatch(/^Match without a held note: .*no length/)
    })
    it("names a clip without a level whose note has a length", () => {
        const played = Verdict.spans([note(0, 44100), note(1, 88200)], Rate, Frames)
        expect(Verdict.problem(played, 0.0009).unwrap("problem"))
            .toBe("Silent match: the rendered audio has no level (note on at 1.000 s, off at 2.000 s)")
        expect(Verdict.problem(played, Verdict.SilentPeak).isEmpty()).toBe(true)
    })
    it("pairs each note on with its own note off, and ends an open note with the clip", () => {
        const played = Verdict.spans([note(0, 0, 60), note(0, 100, 64), note(1, 441, 64), note(1, 882, 60), note(0, 44100, 67)], Rate, Frames)
        expect(played).toEqual([{on: 0, off: 882 / Rate}, {on: 100 / Rate, off: 441 / Rate}, {on: 1, off: 4}])
    })
    it("names a match without any note", () => {
        expect(Verdict.problem([], 0).unwrap("problem")).toBe("Silent match: the rendered audio has no level (the model returned no note)")
    })
})
