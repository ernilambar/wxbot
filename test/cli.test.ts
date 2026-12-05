import assert from "node:assert/strict"
import { Readable } from "node:stream"
import { test } from "node:test"

import { parse } from "../src/args.ts"
import type { AssistantEvents } from "../src/assistant.ts"
import type { Chat } from "../src/chat.ts"
import { OutputWriter, runREPL, streamInput, type Options } from "../src/plain.ts"

test("requires a single quoted prompt", () => {
    assert.throws(() => parse(["weather", "in", "Tokyo"]), /single quoted string/)
})

test("parses prompt and units", () => {
    const cases: { argv: string[]; want: { units: string; prompt: string; print: boolean } }[] = [
        { argv: ["weather in Tokyo"], want: { units: "", prompt: "weather in Tokyo", print: false } },
        {
            argv: ["weather in Tokyo", "-u", "imperial"],
            want: { units: "imperial", prompt: "weather in Tokyo", print: false },
        },
        {
            argv: ["weather in Tokyo", "--units", "imperial"],
            want: { units: "imperial", prompt: "weather in Tokyo", print: false },
        },
        {
            argv: ["weather in Tokyo", "-p"],
            want: { units: "", prompt: "weather in Tokyo", print: true },
        },
        {
            argv: ["weather in Tokyo", "--print"],
            want: { units: "", prompt: "weather in Tokyo", print: true },
        },
        { argv: ["-p", "weather in Tokyo"], want: { units: "", prompt: "weather in Tokyo", print: true } },
        {
            argv: ["-p", "forecast", "-u", "imperial"],
            want: { units: "imperial", prompt: "forecast", print: true },
        },
        {
            argv: ["weather", "--units=imperial"],
            want: { units: "imperial", prompt: "weather", print: false },
        },
    ]
    for (const item of cases) {
        assert.deepEqual(parse(item.argv), item.want, item.argv.join(" "))
    }
})

test("invalid units", () => {
    assert.throws(() => parse(["weather in Tokyo", "--units", "fahrenheit"]), /imperial, metric/)
})

test("unknown option is rejected", () => {
    assert.throws(() => parse(["weather in Tokyo", "--ai", "never"]), /unknown flag/)
})

class FakeChat implements Chat {
    unitsValue = "metric"
    replies: string[] = []
    asked: string[] = []
    resets = 0

    async askStream(message: string, events: AssistantEvents): Promise<string> {
        this.asked.push(message)
        const reply = this.replies.length > 0 ? this.replies.shift() ?? "reply" : "reply"
        events.onDelta?.(reply)
        return reply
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

class BufferOutput {
    text = ""

    write(value: string): void {
        this.text += value
    }
}

function options(chat: Chat, inputText: string): Options {
    return {
        input: streamInput(Readable.from(inputText)),
        out: new BufferOutput(),
        err: new BufferOutput(),
        chat,
        inTTY: false,
        colorOut: false,
        colorErr: false,
    }
}

test("piped REPL", async () => {
    const chat = new FakeChat()
    const opts = options(chat, "weather in Tokyo\n\n/units\n/clear\n/help\n/bogus\n/quit\nignored\n")
    await runREPL(opts, "")
    assert.deepEqual(chat.asked, ["weather in Tokyo"])
    assert.equal(chat.unitsValue, "imperial")
    assert.equal(chat.resets, 1)
    const text = (opts.out as BufferOutput).text
    for (const want of ["Assistant:", "Units set to imperial", "Conversation cleared.", "Commands:", "Unknown command: /bogus"]) {
        assert.ok(text.includes(want), `missing ${want}\n${text}`)
    }
})

test("piped EOF does not hang", async () => {
    const chat = new FakeChat()
    const opts = options(chat, "weather in Tokyo\n")
    await runREPL(opts, "")
    assert.deepEqual(chat.asked, ["weather in Tokyo"])
})

test("initial prompt is not a command", async () => {
    const chat = new FakeChat()
    const opts = options(chat, "/quit\n")
    await runREPL(opts, "/clear")
    assert.deepEqual(chat.asked, ["/clear"])
    assert.equal(chat.resets, 0)
    assert.ok((opts.out as BufferOutput).text.includes("You: /clear"))
})

test("/EXIT is case insensitive", async () => {
    const chat = new FakeChat()
    const opts = options(chat, "/EXIT\nweather\n")
    await runREPL(opts, "")
    assert.deepEqual(chat.asked, [])
})

test("bare quit and exit are prompts, not commands", async () => {
    const chat = new FakeChat()
    const opts = options(chat, "quit\nexit\n")
    await runREPL(opts, "")
    assert.deepEqual(chat.asked, ["quit", "exit"])
})

test("/quit and /exit leave the piped REPL", async () => {
    for (const command of ["/quit", "/exit"]) {
        const chat = new FakeChat()
        const opts = options(chat, `${command}\nweather\n`)
        await runREPL(opts, "")
        assert.deepEqual(chat.asked, [], command)
    }
})

test("writer blocks", () => {
    const out = new BufferOutput()
    const writer = new OutputWriter(out)
    writer.writeText("text")
    writer.block("card")
    writer.ensureNewline()
    assert.equal(out.text, "text\ncard\n")
    assert.equal(writer.midLine(), false)
})

test("writer sets cards off with blank lines", () => {
    const out = new BufferOutput()
    const writer = new OutputWriter(out)
    writer.card("first")
    writer.writeText("text")
    writer.card("second")
    writer.ensureNewline()
    assert.equal(out.text, "first\n\ntext\n\nsecond\n")
})
