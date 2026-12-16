// Calls into the engine (static/js/engine), which runs in a worker. This
// replaces the HTTP and WebSocket endpoints of the original server.
import { describeEngineError, describeEngineErrorHtml, escapeHtml } from "./core/text.js"

// An error of the engine: { status, detail, code, element } (see describeError in engine.js).
export class ApiError extends Error {
    constructor(status, detail, code = null, element = null) {
        super(detail)
        this.status = status
        this.detail = detail
        this.code = code
        this.element = element
    }
}

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" })
const pending = new Map()
const statusListeners = []
let nextId = 1
let status = { stage: "starting" }

worker.onmessage = (e) => {
    const message = e.data

    if (message.type === "status") {
        status = message
        for (const listener of statusListeners) listener(status)
        return
    }

    // a reply to a call that is no longer waiting, for example after the worker failed
    const call = pending.get(message.id)
    if (!call) return
    pending.delete(message.id)
    const { resolve, reject } = call

    const envelope = message.envelope
    if (envelope.ok) resolve(envelope.result)
    else reject(new ApiError(envelope.error.status, envelope.error.detail, envelope.error.code, envelope.error.element))
}

// When the worker can't start or dies, the calls waiting on it fail, and so
// does every later call, instead of waiting for a reply that never comes.
worker.onerror = (e) => {
    console.error(e)
    status = { stage: "failed", detail: e.message || "The background worker could not be started" }
    for (const listener of statusListeners) listener(status)
    const waiting = [...pending.values()]
    pending.clear()
    for (const { reject } of waiting) reject(new Error(status.detail))
}

// Stages: starting, ready, failed
export const onEngineStatus = (listener) => {
    statusListeners.push(listener)
    listener(status)
}

// signal: of an AbortController, to stop the call. Only the route calculation
// can be stopped; it then fails with ERROR_ROUTE_CANCELLED.
export const call = (method, model, { signal = null } = {}) =>
    new Promise((resolve, reject) => {
        if (status.stage === "failed") {
            reject(new Error(status.detail))
            return
        }
        const id = nextId++
        const cancel = () => worker.postMessage({ type: "cancel", id })
        const settled = (settle) => (value) => {
            signal?.removeEventListener("abort", cancel)
            settle(value)
        }
        pending.set(id, { resolve: settled(resolve), reject: settled(reject) })
        worker.postMessage({ id, method, model })

        if (signal?.aborted) cancel()
        else signal?.addEventListener("abort", cancel)
    })

// Any error as text for the user: what went wrong, and for the errors of the
// engine that have a remedy in this page, what to do.
export const describeError = (error) => {
    if (error instanceof ApiError) return describeEngineError(error)
    return String(error?.message ?? error)
}

// The same as HTML, with a link to the object on OpenStreetMap that the error
// is about, if it names one.
export const describeErrorHtml = (error) => {
    if (error instanceof ApiError) return describeEngineErrorHtml(error)
    return escapeHtml(describeError(error))
}
