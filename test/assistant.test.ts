import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { test } from "node:test"

import { Assistant, MaxConversationTurns } from "../src/assistant.ts"
import { OpenAIClient, type ChatMessage } from "../src/openai.ts"
import { ToolCurrent, ToolForecast } from "../src/tools.ts"
import { Imperial, Metric, type Units } from "../src/units.ts"
import { WeatherClient, type Result } from "../src/weather.ts"

interface Delta {
    content?: string
    tool_calls?: {
        index: number
        id?: string
        function?: { name?: string; arguments?: string }
    }[]
}

interface FakeLLM {
    url: string
    calls: number
    client(): OpenAIClient
    close(): Promise<void>
}

async function newFakeLLM(responses: Delta[][]): Promise<FakeLLM> {
    let calls = 0
    const server = createServer((request, response) => {
        request.resume()
        const index = calls
        calls++
        if (index >= responses.length) {
            response.writeHead(500).end("no more responses")
            return
        }
        response.writeHead(200, { "content-type": "text/event-stream" })
        for (const delta of responses[index]) {
            const payload = {
                id: "chunk",
                object: "chat.completion.chunk",
                created: 1,
                model: "qwen3",
                choices: [{ index: 0, delta }],
            }
            response.write(`data: ${JSON.stringify(payload)}\n\n`)
        }
        response.end("data: [DONE]\n\n")
    })

    const listening = Promise.withResolvers<void>()
    server.listen(0, "127.0.0.1", listening.resolve)
    await listening.promise
    const address = server.address()
    if (address === null || typeof address === "string") {
        throw new Error("fake LLM did not bind a TCP port")
    }
    const url = `http://127.0.0.1:${(address as AddressInfo).port}`

    return {
        url,
        get calls() {
            return calls
        },
        client() {
            return new OpenAIClient({ baseURL: `${url}/v1`, apiKey: "test-key", maxRetries: 0 })
        },
        async close() {
            const closed = Promise.withResolvers<void>()
            server.close(() => closed.resolve())
            await closed.promise
        },
    }
}

interface WeatherServer {
    url: string
    close(): Promise<void>
}

async function weatherServer(): Promise<WeatherServer> {
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? "/", "http://localhost")
        response.setHeader("content-type", "application/json")
        switch (url.pathname) {
            case "/v1/search":
                response.end(
                    JSON.stringify({
                        results: [
                            {
                                name: "Tokyo",
                                country: "Japan",
                                latitude: 35.0,
                                longitude: 139.0,
                                timezone: "Asia/Tokyo",
                            },
                        ],
                    }),
                )
                return
            case "/v1/forecast":
                response.end(
                    JSON.stringify({
                        current: { temperature_2m: 20.0, relative_humidity_2m: 50.0 },
                        daily: { sunrise: [], sunset: [] },
                    }),
                )
                return
            default:
                response.writeHead(404).end()
        }
    })
    const listening = Promise.withResolvers<void>()
    server.listen(0, "127.0.0.1", listening.resolve)
    await listening.promise
    const address = server.address()
    if (address === null || typeof address === "string") {
        throw new Error("weather server did not bind a TCP port")
    }
    return {
        url: `http://127.0.0.1:${(address as AddressInfo).port}`,
        async close() {
            const closed = Promise.withResolvers<void>()
            server.close(() => closed.resolve())
            await closed.promise
        },
    }
}

function seq(...deltas: Delta[]): Delta[] {
    return deltas
}

function text(value: string): Delta {
    return { content: value }
}

function texts(...values: string[]): Delta[] {
    return values.map((value) => text(value))
}

function toolCall(id: string, name: string, args: string, index: number): Delta {
    return {
        tool_calls: [{ index, id, function: { name, arguments: args } }],
    }
}

function testAssistant(llm: FakeLLM, weather: WeatherServer, units: Units): Assistant {
    return new Assistant(
        llm.client(),
        "qwen3",
        units,
        new WeatherClient({
            geocodeURL: `${weather.url}/v1/search`,
            forecastURL: `${weather.url}/v1/forecast`,
        }),
    )
}

function messageContent(message: ChatMessage): string {
    return message.content ?? ""
}

test("streams text deltas", async (t) => {
    const llm = await newFakeLLM([texts("It ", "is ", "sunny.")])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    let streamed = ""
    const reply = await assistant.askStream("Weather?", {
        onDelta: (value) => {
            streamed += value
        },
    })
    assert.equal(reply, "It is sunny.")
    assert.equal(streamed, "It is sunny.")
    const last = assistant.messages[assistant.messages.length - 1]
    assert.equal(messageContent(last), "It is sunny.")
})

test("accumulates a split tool call", async (t) => {
    const llm = await newFakeLLM([
        seq(toolCall("call_1", "getCurrent", '{"ci', 0), toolCall("", "Weather", 'ty":"Tokyo"}', 0)),
        texts("Weather's fine."),
    ])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    const results: string[] = []
    const reply = await assistant.askStream("Weather in Tokyo?", {
        onToolResult: (name) => {
            results.push(name)
        },
    })
    assert.equal(reply, "Weather's fine.")
    assert.deepEqual(results, [ToolCurrent])

    const toolMessage = assistant.messages.find((message) => message.role === "tool")
    assert.ok(toolMessage)
    assert.equal(toolMessage.tool_call_id, "call_1")
    assert.match(messageContent(toolMessage), /Tokyo/)
})

test("resent tool name is deduped", async (t) => {
    const llm = await newFakeLLM([
        seq(
            toolCall("call_1", "getCurrentWeather", '{"city":', 0),
            toolCall("", "getCurrentWeather", '"Tokyo"}', 0),
            toolCall("", "getCurrentWeather", "", 0),
        ),
        texts("Done."),
    ])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    assert.equal(await assistant.askStream("Weather in Tokyo?"), "Done.")
    for (const message of assistant.messages) {
        if (message.role === "tool") {
            assert.match(messageContent(message), /Tokyo/)
        }
    }
})

test("two tool calls run in index order", async (t) => {
    const llm = await newFakeLLM([
        seq(
            toolCall("call_1", "getCurrentWeather", '{"city":"Tokyo"}', 0),
            toolCall("call_2", "getForecast", '{"city":"Tokyo","days":2}', 1),
        ),
        texts("Both done."),
    ])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    const names: string[] = []
    await assistant.askStream("Weather and forecast?", {
        onToolResult: (name) => {
            names.push(name)
        },
    })
    assert.deepEqual(names, [ToolCurrent, ToolForecast])
})

test("unknown tool fails the turn", async (t) => {
    const llm = await newFakeLLM([seq(toolCall("bad", "unknownTool", "{}", 0))])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    await assert.rejects(() => assistant.askStream("weather?"), /unsupported tool: unknownTool/)
})

test("malformed arguments fail the turn", async (t) => {
    const llm = await newFakeLLM([seq(toolCall("bad", "getCurrentWeather", "{", 0))])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    await assert.rejects(
        () => assistant.askStream("weather?"),
        /invalid arguments for getCurrentWeather/,
    )
})

test("array arguments are rejected", async (t) => {
    const llm = await newFakeLLM([seq(toolCall("bad", "getCurrentWeather", '["x"]', 0))])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    await assert.rejects(() => assistant.askStream("weather?"), /invalid arguments/)
})

test("failed turn leaves history clean", async (t) => {
    const llm = await newFakeLLM([seq(toolCall("bad", "unknownTool", "{}", 0)), texts("ok")])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    await assert.rejects(() => assistant.askStream("weather?"))
    assert.equal(assistant.messages.length, 1)

    assert.equal(await assistant.askStream("hello"), "ok")
    assert.equal(assistant.messages.length, 3)
    assert.equal(assistant.messages[1].role, "user")
    assert.equal(assistant.messages[2].role, "assistant")
})

test("model units are ignored", async (t) => {
    const llm = await newFakeLLM([
        seq(toolCall("c1", "getCurrentWeather", '{"city":"Tokyo","units":"metric"}', 0)),
        texts("ok"),
    ])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Imperial)

    let units = ""
    await assistant.askStream("weather?", {
        onToolResult: (_name, result: Result) => {
            if ("units" in result) units = result.units
        },
    })
    assert.equal(units, "imperial")
})

test("set units affects tool calls", async (t) => {
    const llm = await newFakeLLM([
        seq(toolCall("c1", "getCurrentWeather", '{"city":"Tokyo"}', 0)),
        texts("ok"),
        seq(toolCall("c2", "getCurrentWeather", '{"city":"Tokyo"}', 0)),
        texts("ok"),
    ])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    const seen: string[] = []
    const collect = (_name: string, result: Result): void => {
        if ("units" in result) seen.push(result.units)
    }
    await assistant.askStream("weather?", { onToolResult: collect })
    assistant.setUnits(Imperial)
    await assistant.askStream("weather again?", { onToolResult: collect })
    assert.deepEqual(seen, ["metric", "imperial"])
})

test("reset keeps units", async (t) => {
    const llm = await newFakeLLM([])
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Imperial)

    assistant.messages.push({ role: "user", content: "hi" })
    assistant.reset()
    assert.equal(assistant.messages.length, 1)
    assert.equal(assistant.messages[0].role, "system")
    assert.equal(assistant.units, "imperial")
})

test("aborted turn rolls back history", async (t) => {
    const server = createServer((request, response) => {
        request.resume()
        response.writeHead(200, { "content-type": "text/event-stream" })
        response.write('data: {"choices":[{"delta":{"content":"first"}}]}\n\n')
        const timer = setTimeout(() => response.end("data: [DONE]\n\n"), 2000)
        request.on("close", () => {
            clearTimeout(timer)
            response.destroy()
        })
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
    const assistant = new Assistant(
        new OpenAIClient({
            baseURL: `http://127.0.0.1:${(address as AddressInfo).port}/v1`,
            apiKey: "test",
            maxRetries: 0,
            timeoutMS: 5000,
        }),
        "qwen3",
        Metric,
    )

    const controller = new AbortController()
    await assert.rejects(() =>
        assistant.askStream(
            "hello",
            {
                onDelta: () => {
                    controller.abort()
                },
            },
            controller.signal,
        ),
    )
    assert.equal(assistant.messages.length, 1)
})

test("trim history keeps the newest turns", async (t) => {
    const responses: Delta[][] = []
    for (let index = 0; index < 11; index++) {
        responses.push([text("ok")])
    }
    const llm = await newFakeLLM(responses)
    const weather = await weatherServer()
    t.after(() => weather.close())
    t.after(() => llm.close())
    const assistant = testAssistant(llm, weather, Metric)

    for (let index = 0; index < 11; index++) {
        await assistant.askStream(`message ${index}`)
    }
    const users = assistant.messages.filter((message) => message.role === "user")
    assert.equal(users.length, MaxConversationTurns)
    assert.equal(messageContent(assistant.messages[1]), "message 1")
})
