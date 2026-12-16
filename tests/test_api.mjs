// The page's side of the engine worker (static/js/api.js): calls fail when the
// worker fails instead of waiting for good.
import assert from "node:assert/strict"
import { test } from "node:test"

// A stand-in for the browser's Worker; each test loads a fresh copy of api.js.
const workers = []
class FakeWorker {
    constructor() {
        this.posted = []
        workers.push(this)
    }
    postMessage(message) {
        this.posted.push(message)
    }
}
globalThis.Worker = FakeWorker

let loads = 0
const loadApi = async () => {
    const api = await import(`../static/js/api.js?load=${++loads}`)
    return { api, worker: workers.at(-1) }
}

const quietly = (fn) => {
    const error = console.error
    console.error = () => {}
    try {
        fn()
    } finally {
        console.error = error
    }
}

test("a call waiting on the worker fails when the worker fails", async () => {
    const { api, worker } = await loadApi()
    const waiting = api.call("calc", {})
    assert.equal(worker.posted.length, 1)

    quietly(() => worker.onerror({ message: "out of memory" }))
    await assert.rejects(waiting, /out of memory/)
})

test("a call made after the worker failed fails at once", async () => {
    const { api, worker } = await loadApi()
    const stages = []
    api.onEngineStatus((s) => stages.push(s.stage))

    quietly(() => worker.onerror({}))
    assert.deepEqual(stages, ["starting", "failed"])
    await assert.rejects(api.call("calc", {}), /could not be started/)
    assert.equal(worker.posted.length, 0)
})

test("a reply to a call that is not waiting is ignored", async () => {
    const { api, worker } = await loadApi()
    assert.doesNotThrow(() => worker.onmessage({ data: { id: 999, envelope: { ok: true, result: 1 } } }))

    const waiting = api.call("calc", {})
    const { id } = worker.posted[0]
    worker.onmessage({ data: { id, envelope: { ok: true, result: "done" } } })
    assert.equal(await waiting, "done")
    assert.doesNotThrow(() => worker.onmessage({ data: { id, envelope: { ok: true, result: "again" } } }))
})
