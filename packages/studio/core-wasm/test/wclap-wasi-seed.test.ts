// The WASI shim's seed: a plugin given one reads clocks and random bytes that depend on the seed alone, so a render
// of a plugin that starts from the clock (Surge XT seeds its oscillator phases with time()) can be repeated.
// Without a seed the shim answers from the real clock and the real generator, which is what the engine uses.
import {describe, expect, it} from "vitest"
import {createWasiImports} from "../src/wclap/wasi-shim"

// a module that only imports the two calls: (i32, i64, i32) -> i32 and (i32, i32) -> i32
const text = (value: string): Array<number> => [value.length, ...Array.from(value, char => char.charCodeAt(0))]
const section = (id: number, body: Array<number>): Array<number> => [id, body.length, ...body]
const moduleBytes = new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [2, 0x60, 3, 0x7F, 0x7E, 0x7F, 1, 0x7F, 0x60, 2, 0x7F, 0x7F, 1, 0x7F]),
    ...section(2, [2, ...text("wasi_snapshot_preview1"), ...text("clock_time_get"), 0, 0,
        ...text("wasi_snapshot_preview1"), ...text("random_get"), 0, 1])
])
const REALTIME = 0
const MONOTONIC = 1

type Shim = {
    clock_time_get: (id: number, precision: bigint, timePtr: number) => number
    random_get: (bufferPtr: number, length: number) => number
}
const boot = (seed?: number) => {
    const memory = new WebAssembly.Memory({initial: 1})
    const imports = createWasiImports(new WebAssembly.Module(moduleBytes), () => memory, "test", () => {}, seed)
    const shim = imports.wasi_snapshot_preview1 as unknown as Shim
    return {
        clock: (id: number): bigint => {
            expect(shim.clock_time_get(id, 0n, 0)).toBe(0)
            return new DataView(memory.buffer).getBigUint64(0, true)
        },
        random: (length: number): Array<number> => {
            expect(shim.random_get(64, length)).toBe(0)
            return Array.from(new Uint8Array(memory.buffer, 64, length))
        }
    }
}

describe("the WASI shim's seed", () => {
    it("pins the wall clock to a second that is the seed's, and moves it a millisecond per read", () => {
        const plugin = boot(3)
        expect(plugin.clock(REALTIME)).toBe(1_700_000_003_000n * 1_000_000n)
        expect(plugin.clock(REALTIME)).toBe(1_700_000_003_001n * 1_000_000n)
        // the monotonic clock shares the count of reads and starts at zero
        expect(plugin.clock(MONOTONIC)).toBe(2n * 1_000_000n)
        // time(nullptr) of two seeds differs by whole seconds, which is what srand(time(nullptr)) needs
        expect(boot(4).clock(REALTIME) / 1_000_000_000n - boot(3).clock(REALTIME) / 1_000_000_000n).toBe(1n)
    })
    it("gives the same random bytes for the same seed, other bytes for another, per instance", () => {
        const [first, again, other] = [boot(7), boot(7), boot(8)]
        const bytes = first.random(32)
        expect(again.random(32)).toEqual(bytes)
        expect(other.random(32)).not.toEqual(bytes)
        // the stream goes on: the next read is not the first again
        expect(first.random(32)).not.toEqual(bytes)
        // mulberry32 from state 0, the top byte of each word: the generator of the trusted renderer's host
        expect(boot(0).random(4)).toEqual([0x44, 0x00, 0x39, 0x25])
    })
    it("without a seed answers from the real clock and the real generator", () => {
        const plugin = boot()
        const before = BigInt(Date.now()) * 1_000_000n
        const read = plugin.clock(REALTIME)
        expect(read >= before && read <= BigInt(Date.now()) * 1_000_000n).toBe(true)
        expect(boot().random(32)).not.toEqual(plugin.random(32))
    })
})
