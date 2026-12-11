// Minimal WASI preview1 for a CLAP plugin module: console output, clocks, random bytes, no filesystem
import {isDefined, Optional, Procedure} from "@opendaw/lib-std"
import {decodeUtf8} from "../utf8"

const ERRNO_SUCCESS = 0
const ERRNO_BADF = 8
const ERRNO_NOENT = 44
const ERRNO_NOSYS = 52
const FILETYPE_CHARACTER_DEVICE = 2
const CLOCK_MONOTONIC = 1
// the wall clock a seeded plugin starts from: seed 0 is 2023-11-14T22:13:20Z, each seed one second later
const SEEDED_EPOCH_MS = 1_700_000_000_000

export type WasiImports = Record<string, Record<string, (...args: Array<never>) => unknown>>
export type MemoryLimits = { initial: number, maximum: number, shared: boolean }

export const createWasiImports = (module: WebAssembly.Module, memoryProvider: () => WebAssembly.Memory,
                                  label: string, log: Procedure<string>, seed?: number): WasiImports => {
    const view = () => new DataView(memoryProvider().buffer)
    const bytes = () => new Uint8Array(memoryProvider().buffer)
    // with a seed the clocks and the random bytes depend on it alone; a clock moves one millisecond per read
    const seeded = {word: (seed ?? 0) >>> 0, reads: 0}
    // mulberry32
    const nextWord = (): number => {
        seeded.word = (seeded.word + 0x6D2B79F5) >>> 0
        const mixed = Math.imul(seeded.word ^ (seeded.word >>> 15), seeded.word | 1)
        const again = mixed ^ (mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61))
        return (again ^ (again >>> 14)) >>> 0
    }
    const lines: Array<string> = ["", "", ""]
    const shim: Record<string, (...args: Array<never>) => unknown> = {
        args_get: () => ERRNO_SUCCESS,
        args_sizes_get: (countPtr: number, sizePtr: number) => {
            view().setUint32(countPtr, 0, true)
            view().setUint32(sizePtr, 0, true)
            return ERRNO_SUCCESS
        },
        environ_get: () => ERRNO_SUCCESS,
        environ_sizes_get: (countPtr: number, sizePtr: number) => {
            view().setUint32(countPtr, 0, true)
            view().setUint32(sizePtr, 0, true)
            return ERRNO_SUCCESS
        },
        clock_time_get: (id: number, _precision: bigint, timePtr: number) => {
            if (isDefined(seed)) {
                const millis = (id === CLOCK_MONOTONIC ? 0 : SEEDED_EPOCH_MS + seed * 1000) + seeded.reads++
                view().setBigUint64(timePtr, BigInt(millis) * 1_000_000n, true)
                return ERRNO_SUCCESS
            }
            const nanos = id === CLOCK_MONOTONIC && isDefined(globalThis.performance)
                ? BigInt(Math.round(performance.now() * 1_000_000))
                : BigInt(Date.now()) * 1_000_000n
            view().setBigUint64(timePtr, nanos, true)
            return ERRNO_SUCCESS
        },
        fd_close: () => ERRNO_BADF,
        fd_fdstat_get: (fd: number, statPtr: number) => {
            if (fd > 2) {return ERRNO_BADF}
            bytes().fill(0, statPtr, statPtr + 24)
            view().setUint8(statPtr, FILETYPE_CHARACTER_DEVICE)
            return ERRNO_SUCCESS
        },
        fd_fdstat_set_flags: () => ERRNO_BADF,
        fd_prestat_get: () => ERRNO_BADF,
        fd_prestat_dir_name: () => ERRNO_BADF,
        fd_read: () => ERRNO_BADF,
        fd_seek: () => ERRNO_BADF,
        fd_write: (fd: number, iovsPtr: number, iovsCount: number, writtenPtr: number) => {
            const memory = bytes()
            const dataView = view()
            const chunks: Array<string> = []
            const written = Array.from({length: iovsCount}, (_, index) => {
                const bufferPtr = dataView.getUint32(iovsPtr + index * 8, true)
                const length = Math.min(dataView.getUint32(iovsPtr + index * 8 + 4, true), memory.length - bufferPtr)
                chunks.push(decodeUtf8(memory.subarray(bufferPtr, bufferPtr + length)))
                return length
            }).reduce((sum, length) => sum + length, 0)
            dataView.setUint32(writtenPtr, written, true)
            if (fd === 1 || fd === 2) {
                const parts = (lines[fd] + chunks.join("")).split("\n")
                lines[fd] = parts.pop() ?? ""
                parts.forEach(log)
            }
            return ERRNO_SUCCESS
        },
        path_open: () => ERRNO_NOENT,
        poll_oneoff: () => ERRNO_NOSYS,
        proc_exit: (code: number) => {throw new Error(`${label} exited with ${code}`)},
        random_get: (bufferPtr: number, length: number) => {
            const target = bytes().subarray(bufferPtr, bufferPtr + length)
            if (isDefined(seed)) {
                target.forEach((_, index) => target[index] = nextWord() >>> 24)
            } else if (isDefined(globalThis.crypto)) {
                crypto.getRandomValues(target)
            } else {
                target.forEach((_, index) => target[index] = (Math.random() * 256) | 0)
            }
            return ERRNO_SUCCESS
        },
        sched_yield: () => ERRNO_SUCCESS
    }
    const imports: WasiImports = {}
    for (const entry of WebAssembly.Module.imports(module)) {
        if (entry.kind !== "function" || entry.module === "env") {continue}
        const namespace = imports[entry.module] ?? (imports[entry.module] = {})
        namespace[entry.name] = shim[entry.name] ?? (() => {
            log(`unsupported import ${entry.module}.${entry.name}`)
            return ERRNO_NOSYS
        })
    }
    return imports
}

// The declared limits of the module's memory import (none = the module exports its own memory)
export const readMemoryImportLimits = (bytes: Uint8Array): Optional<MemoryLimits> => {
    const position = {index: 8}
    const readLeb = (): number => {
        const state = {result: 0, shift: 0}
        for (; ;) {
            const byte = bytes[position.index++]
            state.result |= (byte & 0x7F) << state.shift
            if ((byte & 0x80) === 0) {return state.result >>> 0}
            state.shift += 7
        }
    }
    const skipName = (): void => {
        const length = readLeb()
        position.index += length
    }
    while (position.index < bytes.length) {
        const id = bytes[position.index++]
        const size = readLeb()
        const end = position.index + size
        if (id === 2) {
            const count = readLeb()
            for (const _ of Array.from({length: count})) {
                skipName()
                skipName()
                const kind = bytes[position.index++]
                if (kind === 0) {
                    readLeb()
                } else if (kind === 1) {
                    position.index++
                    const flags = bytes[position.index++]
                    readLeb()
                    if ((flags & 1) !== 0) {readLeb()}
                } else if (kind === 2) {
                    const flags = bytes[position.index++]
                    const initial = readLeb()
                    const maximum = (flags & 1) !== 0 ? readLeb() : 32768
                    return {initial, maximum, shared: (flags & 2) !== 0}
                } else if (kind === 3) {
                    position.index += 2
                }
            }
        }
        position.index = end
    }
    return undefined
}
