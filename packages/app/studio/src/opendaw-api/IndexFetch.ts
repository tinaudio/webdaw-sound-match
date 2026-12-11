import {panic, TimeSpan} from "@opendaw/lib-std"
import {IntervalRetryOption, network, Promises, RetryOption} from "@opendaw/lib-runtime"

const AttemptTimeout = TimeSpan.seconds(10)
const RetryInterval = TimeSpan.seconds(1)

// synth-setter: the wait doubles after each failure, up to MaxRetryInterval, so a host that will not answer
// (CORS on a port outside its allowlist) is not asked every second for as long as the page lives
const MaxRetryInterval = TimeSpan.minutes(1)

const IndefiniteRetry = (url: string): RetryOption => {
    const wait = {millis: RetryInterval.millis()}
    return {
        retry: (reason: unknown, exec: () => void): boolean => {
            console.debug(`[ProjectLoad] index '${url}' failed: ${reason} > will retry in ${wait.millis}ms`)
            setTimeout(exec, wait.millis)
            wait.millis = Math.min(wait.millis * 2, MaxRetryInterval.millis())
            return true
        }
    }
}

// The published index is the catalogue and project loading waits for it, so this never rejects: a silent
// request is aborted after AttemptTimeout and a fresh one is sent, indefinitely, until one resolves.
export const fetchIndex = (url: string, headers: RequestInit): Promise<unknown> =>
    Promises.retry(() => network
        .limitFetch(`${url}?v=${Date.now()}`, {
            ...headers, cache: "no-cache", signal: AbortSignal.timeout(AttemptTimeout.millis())
        })
        .then(response => response.ok ? response.json() : panic(`${response.status} ${response.statusText}`)),
        IndefiniteRetry(url))

// synth-setter: the same request for a list that must not wait on the server: BoundedAttempts, then it rejects
const BoundedAttempts = 3

export const fetchIndexBounded = (url: string, headers: RequestInit): Promise<unknown> =>
    Promises.retry(() => network
        .limitFetch(`${url}?v=${Date.now()}`, {
            ...headers, cache: "no-cache", signal: AbortSignal.timeout(AttemptTimeout.millis())
        })
        .then(response => response.ok ? response.json() : panic(`${response.status} ${response.statusText}`)),
        new IntervalRetryOption(BoundedAttempts, RetryInterval))
