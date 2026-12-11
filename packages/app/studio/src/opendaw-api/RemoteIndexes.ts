import {DefaultObservableValue, ObservableValue} from "@opendaw/lib-std"

// synth-setter: which online catalogues could not be fetched. Their APIs answer with an empty list on failure,
// so the device browser reads here that a list is short because a server did not answer.
export namespace RemoteIndexes {
    const failed = new DefaultObservableValue<ReadonlyArray<string>>([])

    export const unavailable: ObservableValue<ReadonlyArray<string>> = failed

    // passes the promise through, noting whether the catalogue called `name` answered
    export const track = <T>(name: string, promise: Promise<T>): Promise<T> => {
        promise.then(
            () => {if (failed.getValue().includes(name)) {failed.setValue(failed.getValue().filter(other => other !== name))}},
            () => {if (!failed.getValue().includes(name)) {failed.setValue([...failed.getValue(), name])}})
        return promise
    }
}
