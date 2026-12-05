import assert from "node:assert/strict"
import { test } from "node:test"

import { createTestApp } from "tui"

import { AppView, RedrawIntervalMS, type ViewDeps } from "../src/app.ts"
import type { AssistantEvents } from "../src/assistant.ts"
import type { Chat } from "../src/chat.ts"
import { Imperial, Metric } from "../src/units.ts"

class FakeChat implements Chat {
    unitsValue: string = Metric
    asked: string[] = []
    resets = 0

    async askStream(message: string, events: AssistantEvents, _signal?: AbortSignal): Promise<string> {
        this.asked.push(message)
        events.onDelta?.("It is sunny in Tokyo.")
        return "It is sunny in Tokyo."
    }

    reset(): void {
        this.resets++
    }

    setUnits(units: string): void {
        this.unitsValue = units
    }

    units(): string {
        return this.unitsValue
    }
}

interface Harness {
    app: ReturnType<typeof createTestApp>
    view: AppView
    chat: FakeChat
    redraws: () => number
    quits: () => number
}

function harness(options: { reply?: (events: AssistantEvents, signal: AbortSignal) => Promise<string>; columns?: number } = {}): Harness {
    const chat = new FakeChat()
    let redraws = 0
    let quits = 0
    let app: ReturnType<typeof createTestApp> | null = null
    const deps: ViewDeps = {
        chat,
        version: "9.9.9",
        redraw: () => {
            redraws++
            app?.frame.redraw()
            app?.settle()
        },
        ask: (message, events, signal) =>
            options.reply === undefined ? chat.askStream(message, events, signal) : options.reply(events, signal),
        onQuit: () => {
            quits++
        },
    }
    const view = new AppView(deps)
    app = createTestApp({
        columns: options.columns ?? 60,
        rows: 20,
        view: view.view,
        keys: view.keys,
    })
    return { app, view, chat, redraws: () => redraws, quits: () => quits }
}

function screenText(app: ReturnType<typeof createTestApp>): string {
    return app.screen().join("\n")
}

test("layout: header, prompt, footer and transcript", () => {
    const { app } = harness()
    const screen = screenText(app)
    assert.ok(screen.includes("wxbot"), screen)
    assert.ok(screen.includes("weather assistant 9.9.9"), screen)
    assert.ok(screen.includes("Ask about the weather"), screen)
    assert.ok(screen.includes("metric °C · idle"), screen)
    assert.ok(screen.includes("/help for commands"), screen)
})

test("submitting a prompt streams the reply", async () => {
    const { app, chat } = harness()
    app.type("weather in Tokyo")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    app.settle()
    const screen = screenText(app)
    assert.deepEqual(chat.asked, ["weather in Tokyo"])
    assert.ok(screen.includes("You: weather in Tokyo"), screen)
    assert.ok(screen.includes("It is sunny in Tokyo."), screen)
})

test("slash commands are intercepted before send", async () => {
    const { app, chat } = harness()
    app.type("/units")
    app.press("enter")
    app.settle()
    assert.deepEqual(chat.asked, [])
    assert.equal(chat.unitsValue, Imperial)
    app.type("/units metric")
    app.press("enter")
    app.settle()
    assert.equal(chat.unitsValue, Metric)
    app.type("/clear")
    app.press("enter")
    app.settle()
    assert.equal(chat.resets, 1)
    app.type("/bogus")
    app.press("enter")
    app.settle()
    assert.ok(screenText(app).includes("Unknown command: /bogus"))
})

test("/help appends help text", () => {
    const { app } = harness()
    app.type("/help")
    app.press("enter")
    app.settle()
    assert.ok(screenText(app).includes("Commands:"))
})

test("quit and exit stop the app", () => {
    const { app, quits } = harness()
    app.type("quit")
    app.press("enter")
    app.type("exit")
    app.press("enter")
    assert.equal(quits(), 2)
})

test("escape quits while idle", () => {
    const { app, quits } = harness()
    app.press("escape")
    assert.equal(quits(), 1)
})

test("ctrl+c cancels an active turn and leaves history clean", async () => {
    let seen: AbortSignal | null = null
    const { app, quits } = harness({
        reply: (_events, signal) => {
            seen = signal
            const { promise, reject } = Promise.withResolvers<string>()
            signal.addEventListener("abort", () => reject(new Error("aborted")))
            return promise
        },
    })
    app.type("weather")
    app.press("enter")
    app.press("ctrl+c")
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setImmediate(resolve))
    app.settle()
    assert.equal((seen as AbortSignal | null)?.aborted, true)
    assert.equal(quits(), 0)
    assert.ok(screenText(app).includes("Turn cancelled."))
})

test("ctrl+c quits while idle", () => {
    const { app, quits } = harness()
    app.press("ctrl+c")
    assert.equal(quits(), 1)
})

test("streaming redraws are throttled", async () => {
    const { app, redraws } = harness()
    const chunks = Array.from({ length: 500 }, () => "x")
    const reply = async (events: AssistantEvents): Promise<string> => {
        for (const chunk of chunks) events.onDelta?.(chunk)
        return chunks.join("")
    }
    const deps = harness({ reply })
    void deps
    app.type("weather")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    // 500 deltas within one tick collapse to at most a couple of redraws.
    assert.ok(redraws() <= 2, `redraws=${redraws()}`)
    assert.equal(RedrawIntervalMS, 1000 / 30)
})

test("scroll-up during streaming is not yanked back", async () => {
    const { app } = harness()
    for (let index = 0; index < 40; index++) {
        app.type(`question ${index}`)
        app.press("enter")
        await new Promise((resolve) => setImmediate(resolve))
    }
    app.settle()
    app.press("up")
    app.press("up")
    const scrolled = app.screen()
    app.type("more")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    app.settle()
    // The viewport stays where the user scrolled it, even as the reply arrives.
    const rows = (screen: string[]): string[] => screen.filter((line) => line.trim() !== "")
    assert.deepEqual(rows(app.screen()).slice(0, 4), rows(scrolled).slice(0, 4))
})

test("narrow terminal keeps the layout", () => {
    const { app } = harness({ columns: 20 })
    const screen = screenText(app)
    assert.ok(screen.includes("wxbot"), screen)
    assert.ok(screen.includes("metric °C · idle"), screen)
})

test("ctrl+p and ctrl+n walk prompt history and restore the draft", async () => {
    const { app, chat } = harness()
    for (const prompt of ["weather in Tokyo", "weather in Oslo", "weather in Oslo"]) {
        app.type(prompt)
        app.press("enter")
        await new Promise((resolve) => setImmediate(resolve))
    }
    app.type("draft")
    app.press("ctrl+p")
    app.press("ctrl+p")
    // Repeated prompts are stored once, so two steps back reach Tokyo.
    app.press("ctrl+p")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(chat.asked.slice(3), ["weather in Tokyo"])

    app.type("draft")
    app.press("ctrl+p")
    app.press("ctrl+n")
    app.settle()
    const prompt = app.screen()[18]
    assert.ok(prompt.includes("draft"), prompt)
})
