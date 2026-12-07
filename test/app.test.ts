import assert from "node:assert/strict"
import { test } from "node:test"

import { createTestApp } from "tui"

import { AppView, CardBar, PromptMarker, RedrawIntervalMS, ReplyBar, SpinnerIntervalMS, type ViewDeps } from "../src/app.ts"
import type { AssistantEvents } from "../src/assistant.ts"
import type { Chat } from "../src/chat.ts"
import { Imperial, Metric } from "../src/units.ts"
import type { Current } from "../src/weather.ts"

const current: Current = {
    city: "Tokyo",
    temperature: 21.5,
    apparent_temperature: 22.1,
    humidity_pct: 60,
    wind_speed: 12.3,
    wind_direction: 220,
    wind_gusts: 18.9,
    precipitation: 0.2,
    rain: 0.1,
    showers: 0.1,
    snowfall: 0,
    weather_code: 2,
    cloud_cover_pct: 45,
    pressure_hpa: 1012,
    uv_index: 4.5,
    is_day: 1,
    sunrise: "2026-08-23T04:30:00",
    sunset: "2026-08-23T18:15:00",
    units: Metric,
}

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
    assert.ok(screen.includes("› weather in Tokyo"), screen)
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

test("bare quit and exit are prompts, not commands", async () => {
    const { app, chat, quits } = harness()
    app.type("quit")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    app.type("exit")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(chat.asked, ["quit", "exit"])
    assert.equal(quits(), 0)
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
    const prompt = app.find("› draft")
    assert.ok(prompt !== null && prompt.y === 17, app.screen().join("\n"))
})

test("transcript styles prompts, cards, replies and notices apart", async () => {
    const { app } = harness({
        columns: 70,
        reply: async (events) => {
            events.onToolResult?.("getCurrentWeather", current)
            events.onDelta?.("Mild and **dry** today.")
            return "Mild and dry today."
        },
    })
    app.type("weather in Tokyo")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    app.settle()

    const prompt = app.find(`${PromptMarker}weather in Tokyo`)
    assert.ok(prompt !== null, app.screen().join("\n"))
    const marker = app.cell(prompt.x, prompt.y)
    assert.ok(marker.bold || marker.fg !== "default", "marker is styled")
    assert.ok(app.cell(prompt.x + PromptMarker.length, prompt.y).bold, "prompt text is bold")
    // A blank row separates the notice above from the turn.
    assert.equal(app.screen()[prompt.y - 1].trim(), "")

    const temperature = app.find("21.5°")
    assert.ok(temperature !== null)
    assert.notEqual(app.cell(temperature.x, temperature.y).fg, "default", "card keeps its colors")
    const card = app.find(`${CardBar}`)
    assert.ok(card !== null && app.cell(card.x, card.y).fg !== "default", "card bar is tinted")
    // A blank row sets the card off from the prompt above and the reply below.
    assert.equal(card.y, prompt.y + 2, app.screen().join("\n"))
    assert.equal(app.screen()[prompt.y + 1].trim(), "")

    const reply = app.find(`${ReplyBar}Mild and`)
    assert.ok(reply !== null)
    assert.equal(app.screen()[reply.y - 1].trim(), "", "blank row between card and reply")
    assert.ok(app.cell(reply.x, reply.y).dim, "reply bar is dim")
    const bold = app.find("dry")
    assert.ok(bold !== null && app.cell(bold.x, bold.y).bold, "Markdown bold survives")

    const notice = app.find("· wxbot 9.9.9")
    assert.ok(notice !== null && app.cell(notice.x + 2, notice.y).dim, "notice is dim")
})

test("tool calls show a pill above their card", async () => {
    const release = Promise.withResolvers<void>()
    const { app } = harness({
        columns: 70,
        reply: async (events) => {
            events.onToolCall?.("getForecast", "Tokyo")
            await release.promise
            events.onToolResult?.("getForecast", { error: "no such city" })
            events.onToolCall?.("getCurrentWeather", "Tokyo")
            events.onToolResult?.("getCurrentWeather", current)
            return ""
        },
    })
    app.type("weather in Tokyo")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    app.settle()
    assert.ok(app.find("Fetching forecast · Tokyo") !== null, screenText(app))
    assert.equal(app.find("Thinking…"), null, "no second spinner while a tool runs")

    release.resolve()
    await new Promise((resolve) => setImmediate(resolve))
    app.settle()
    const failed = app.find("✗ forecast · Tokyo")
    assert.ok(failed !== null, screenText(app))
    assert.equal(app.cell(failed.x, failed.y).fg, 1)
    const done = app.find("✓ current weather · Tokyo")
    assert.ok(done !== null, screenText(app))
    assert.equal(app.cell(done.x, done.y).fg, 2)
    const card = app.find("21.5°")
    assert.ok(card !== null && card.y === done.y + 2, screenText(app))
    assert.equal(app.cell(0, done.y + 1).fg, 4, "card bar is blue, not the primary color")
})

test("input box and footer show idle and streaming states", async () => {
    const { app } = harness({
        reply: (_events, signal) => {
            const { promise, reject } = Promise.withResolvers<string>()
            signal.addEventListener("abort", () => reject(new Error("aborted")))
            return promise
        },
    })
    let screen = app.screen()
    assert.ok(screen[16].startsWith("╭") && screen[18].startsWith("╰"), screen.join("\n"))
    assert.ok(screen[17].includes("› Ask about the weather…"), screen[17])
    assert.ok(screen[19].includes("metric °C · idle") && screen[19].includes("^P/^N history · Esc quit"), screen[19])

    app.type("weather")
    app.press("enter")
    const first = app.screen()[19]
    await new Promise((resolve) => setTimeout(resolve, SpinnerIntervalMS * 2.5))
    app.settle()
    screen = app.screen()
    assert.ok(screen[16].includes("waiting for the reply"), screen[16])
    assert.ok(screen[19].includes("streaming") && screen[19].includes("Ctrl+C cancel"), screen[19])
    assert.notEqual(screen[19], first, "spinner turns")

    app.press("ctrl+c")
    await new Promise((resolve) => setTimeout(resolve, 0))
    app.settle()
    assert.ok(app.screen()[19].includes("idle"))
})

test("narrow footer drops the key hints first", () => {
    const { app } = harness({ columns: 24 })
    const footer = app.screen()[19]
    assert.ok(footer.includes("metric °C · idle"), footer)
    assert.ok(!footer.includes("Esc"), footer)
})

test("typing / lists slash commands over the transcript", () => {
    const { app } = harness()
    app.type("/")
    const screen = app.screen()
    const rows = screen.slice(12, 16).map((row) => row.trim())
    assert.ok(rows[0].startsWith("/help") && rows[3].startsWith("/quit"), screen.join("\n"))
    assert.ok(rows[1].includes("start a fresh conversation"), rows[1])
    assert.ok(screen[19].includes("Enter run"), screen[19])
    assert.ok(app.cell(1, 12).inverse, "first command is highlighted")
})

test("the menu narrows by prefix and offers the alias that matched", () => {
    const { app } = harness()
    app.type("/ex")
    // The one menu row sits right above the input box.
    const row = app.screen()[15]
    assert.ok(row.includes("/exit") && !row.includes("/quit"), app.screen().join("\n"))
    app.press("backspace")
    app.press("backspace")
    app.type("zz")
    assert.ok(!screenText(app).includes("Enter run"), "no match closes the menu")
})

test("menu keys pick, run and close", async () => {
    const { app, chat, quits } = harness()
    app.type("/")
    app.press("down")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(chat.resets, 1, "Down then Enter runs /clear")

    app.type("/units imperial")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(chat.unitsValue, Imperial, "an argument closes the menu and runs as typed")

    app.type("/")
    app.press("escape")
    assert.equal(quits(), 0, "Esc closes the menu instead of quitting")
    assert.ok(!screenText(app).includes("Enter run"))
})

test("/quit and /exit stop the app", async () => {
    const { app, quits } = harness()
    app.type("/quit")
    app.press("enter")
    app.type("/exit")
    app.press("enter")
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(quits(), 2)
})
