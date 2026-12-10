import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { test } from "node:test"

import { BackendError, OpenAIClient, readSSE } from "../src/openai.ts"

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
    return new ReadableStream({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk)
            controller.close()
        },
    })
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<string[]> {
    const events: string[] = []
    for await (const event of readSSE(stream)) {
        events.push(event)
    }
    return events
}

test("SSE handles CRLF, comments and blank separators", async () => {
    const encoder = new TextEncoder()
    const events = await collect(
        streamOf([encoder.encode(": ping\r\n\r\ndata: one\r\n\r\ndata: two\n\ndata: [DONE]\n\n")]),
    )
    assert.deepEqual(events, ["one", "two", "[DONE]"])
})

test("SSE joins multiple data lines", async () => {
    const encoder = new TextEncoder()
    const events = await collect(streamOf([encoder.encode("data: a\ndata: b\n\n")]))
    assert.deepEqual(events, ["a\nb"])
})

test("SSE survives UTF-8 split across chunks", async () => {
    const encoder = new TextEncoder()
    const bytes = encoder.encode("data: ☀️ sunny\n\n")
    const split = 10
    const events = await collect(streamOf([bytes.slice(0, split), bytes.slice(split)]))
    assert.deepEqual(events, ["☀️ sunny"])
})

test("SSE flushes a trailing event without a blank line", async () => {
    const encoder = new TextEncoder()
    const events = await collect(streamOf([encoder.encode("data: last")]))
    assert.deepEqual(events, ["last"])
})

test("client retries a transient HTTP error before streaming", async (t) => {
    let attempts = 0
    const server = createServer((request, response) => {
        request.resume()
        attempts++
        if (attempts === 1) {
            response.writeHead(503).end("busy")
            return
        }
        response.writeHead(200, { "content-type": "text/event-stream" })
        response.end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n')
    })
    const listening = Promise.withResolvers<void>()
    server.listen(0, "127.0.0.1", listening.resolve)
    await listening.promise
    t.after(async () => {
        const closed = Promise.withResolvers<void>()
        server.close(() => closed.resolve())
        await closed.promise
    })
    const address = server.address()
    if (address === null || typeof address === "string") assert.fail("server did not bind")
    const client = new OpenAIClient({
        baseURL: `http://127.0.0.1:${(address as AddressInfo).port}/v1`,
        apiKey: "test",
        maxRetries: 1,
    })

    let output = ""
    for await (const chunk of client.streamChat({ model: "mock", messages: [] })) {
        for (const choice of chunk.choices) {
            if (choice.delta.content !== undefined) output += choice.delta.content
        }
    }
    assert.equal(output, "ok")
    assert.equal(attempts, 2)
})

test("client reports the cause of a failed connection", async () => {
    const fetcher = (async () => {
        throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:1") })
    }) as typeof fetch
    const client = new OpenAIClient({ baseURL: "http://127.0.0.1:1/v1", apiKey: "test", maxRetries: 0, fetcher })
    await assert.rejects(client.listModels(), { message: "fetch failed: connect ECONNREFUSED 127.0.0.1:1" })
})

test("client sends one stable OpenCode session header per conversation", async () => {
    const seen: (string | null)[] = []
    const fetcher = (async (_url: string, init: RequestInit) => {
        seen.push(new Headers(init.headers).get("x-opencode-session"))
        return new Response(JSON.stringify({ data: [] }), { status: 200 })
    }) as typeof fetch
    const client = new OpenAIClient({
        baseURL: "https://opencode.ai/zen/go/v1",
        apiKey: "test",
        sessionId: "wxbot-session",
        fetcher,
    })

    await client.listModels()
    await client.listModels()

    assert.deepEqual(seen, ["wxbot-session", "wxbot-session"])
})

test("client leaves other providers alone", async () => {
    let header: string | null = "unset"
    const fetcher = (async (_url: string, init: RequestInit) => {
        header = new Headers(init.headers).get("x-opencode-session")
        return new Response(JSON.stringify({ data: [] }), { status: 200 })
    }) as typeof fetch
    const client = new OpenAIClient({
        baseURL: "https://api.groq.com/openai/v1",
        apiKey: "test",
        sessionId: "wxbot-session",
        fetcher,
    })

    await client.listModels()

    assert.equal(header, null)
})

test("client preserves the HTTP status of a failed request", async () => {
    const fetcher = (async () => new Response("no such endpoint", { status: 404 })) as typeof fetch
    const client = new OpenAIClient({ baseURL: "http://127.0.0.1:1/v1", apiKey: "test", maxRetries: 0, fetcher })
    const error = await client.listModels().then(
        () => null,
        (reason: unknown) => reason,
    )
    assert.ok(error instanceof BackendError)
    assert.equal(error.status, 404)
    assert.match(error.message, /HTTP 404: no such endpoint/)
})

test("client reports a request timeout", async () => {
    const fetcher = ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
        })) as typeof fetch
    const client = new OpenAIClient({ baseURL: "http://x/v1", apiKey: "test", maxRetries: 0, timeoutMS: 10, fetcher })
    await assert.rejects(client.listModels(), { message: "backend request timed out" })
})
