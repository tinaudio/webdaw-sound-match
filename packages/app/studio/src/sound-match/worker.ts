import {EmptyExec, Func} from "@opendaw/lib-std"
import {BridgeRender} from "./BridgeRender"

// The inference worker's entry, bundled with the app so the render stage can import openDAW's bridge
type Handler = Func<MessageEvent, unknown>
type WorkerModule = { install: Func<typeof BridgeRender, Handler> }

// the stages are plain modules under public/sound-match, loaded by url
const handler: Promise<Handler> = import(/* @vite-ignore */ `${self.location.origin}/sound-match/host/worker.mjs`)
    .then((module: WorkerModule) => module.install(BridgeRender))
// uncaught on purpose: the worker raises `error`, the studio ends the match and builds a new worker for the next
handler.catch((error: unknown) => setTimeout(() => {throw error}, 0))
self.onmessage = (event: MessageEvent): void => {handler.then(handle => handle(event), EmptyExec)}
