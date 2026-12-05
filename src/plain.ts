import { linesAnsi, linesText, paint } from "./ansi.ts"
import type { AssistantEvents } from "./assistant.ts"
import type { Chat } from "./chat.ts"
import { findCommand, helpText } from "./help.ts"
import { renderResult } from "./render.ts"
import type { Result } from "./weather.ts"

export interface Output {
    write(text: string): unknown
}

export interface LinesInput {
    subscribe(
        onData: (chunk: unknown) => void,
        onEnd: () => void,
        onError: (error: unknown) => void,
    ): () => void
}

export interface EventStream {
    on(event: "data", listener: (chunk: unknown) => void): unknown
    on(event: "end", listener: () => void): unknown
    on(event: "error", listener: (error: unknown) => void): unknown
    removeListener(event: "data", listener: (chunk: unknown) => void): unknown
    removeListener(event: "end", listener: () => void): unknown
    removeListener(event: "error", listener: (error: unknown) => void): unknown
}

export function streamInput(stream: EventStream): LinesInput {
    return {
        subscribe(onData, onEnd, onError) {
            stream.on("data", onData)
            stream.on("end", onEnd)
            stream.on("error", onError)
            return () => {
                stream.removeListener("data", onData)
                stream.removeListener("end", onEnd)
                stream.removeListener("error", onError)
            }
        },
    }
}

export interface Options {
    input?: LinesInput & { isTTY?: boolean }
    out: Output
    err: Output
    chat: Chat
    inTTY: boolean
    colorOut: boolean
    colorErr: boolean
}

export class OutputWriter {
    private readonly out: Output
    private last = ""
    /** A card was just written: the next text starts after a blank line. */
    private gap = false

    constructor(out: Output) {
        this.out = out
    }

    writeText(text: string): void {
        if (text === "") return
        if (this.gap) {
            this.gap = false
            text = `\n${text}`
        }
        this.out.write(text)
        this.last = text[text.length - 1]
    }

    midLine(): boolean {
        return this.last !== "" && this.last !== "\n"
    }

    ensureNewline(): void {
        if (this.midLine()) this.writeText("\n")
    }

    block(text: string): void {
        const trimmed = text.replace(/\n+$/, "")
        this.writeText(`${this.midLine() ? "\n" : ""}${trimmed}\n`)
    }

    /** Writes a block set off by a blank line before and after it. */
    card(text: string): void {
        if (this.last !== "") this.writeText(this.midLine() ? "\n\n" : "\n")
        this.block(text)
        this.gap = true
    }
}

function resultText(result: Result, compact: boolean, color: boolean): string {
    const lines = renderResult(result, compact)
    return color ? linesAnsi(lines, true) : linesText(lines)
}

export async function runPrint(options: Options, prompt: string): Promise<void> {
    const writer = new OutputWriter(options.out)
    const events: AssistantEvents = {
        onDelta: (text) => {
            writer.writeText(text)
        },
        onToolResult: (_name, result) => {
            writer.card(resultText(result, false, options.colorOut))
        },
    }
    await options.chat.askStream(prompt, events)
    writer.ensureNewline()
}

async function turn(options: Options, text: string): Promise<void> {
    const writer = new OutputWriter(options.out)
    let labeled = false
    const events: AssistantEvents = {
        onDelta: (chunk) => {
            const prefix = labeled
                ? ""
                : `${writer.midLine() ? "\n" : ""}${paint("Assistant:", { bold: true, fg: "green" }, options.colorOut)} `
            labeled = true
            writer.writeText(prefix + chunk)
        },
        onToolResult: (_name, result) => {
            writer.block(resultText(result, true, options.colorOut))
        },
    }
    await options.chat.askStream(text, events)
    writer.ensureNewline()
}

function reportError(options: Options, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    options.err.write(`${paint(`Error: ${message}`, { fg: "red" }, options.colorErr)}\n`)
}

export async function handleLine(options: Options, line: string): Promise<boolean> {
    const trimmed = line.trim()
    if (trimmed === "") return true

    if (trimmed.startsWith("/")) {
        const command = trimmed.split(/\s+/)[0]
        switch (findCommand(command)?.name) {
            case "/quit":
                return false
            case "/help":
                options.out.write(`${helpText(options.colorOut)}\n`)
                return true
            case "/clear":
                options.chat.reset()
                options.out.write("Conversation cleared.\n")
                return true
            case "/units":
                if (options.chat.units() === "metric") {
                    options.chat.setUnits("imperial")
                    options.out.write("Units set to imperial (°F).\n")
                } else {
                    options.chat.setUnits("metric")
                    options.out.write("Units set to metric (°C).\n")
                }
                return true
            default:
                options.out.write(`Unknown command: ${command}. Type /help for a list.\n`)
                return true
        }
    }

    try {
        await turn(options, trimmed)
    } catch (error) {
        reportError(options, error)
    }
    return true
}

async function* readLines(input: LinesInput & { isTTY?: boolean }, prompt?: () => void): AsyncGenerator<string> {
    const decoder = new TextDecoder()
    let buffer = ""
    const queued: string[] = []
    let ended = false
    let failure: unknown = null
    let wake: (() => void) | null = null

    const notify = (): void => {
        const resolve = wake
        wake = null
        resolve?.()
    }

    const push = (text: string): void => {
        buffer += text
        let newline = buffer.indexOf("\n")
        while (newline >= 0) {
            let line = buffer.slice(0, newline)
            buffer = buffer.slice(newline + 1)
            if (line.endsWith("\r")) line = line.slice(0, -1)
            queued.push(line)
            newline = buffer.indexOf("\n")
        }
    }

    const onData = (chunk: unknown): void => {
        if (typeof chunk === "string") push(chunk)
        else if (chunk instanceof Uint8Array) push(decoder.decode(chunk, { stream: true }))
        notify()
    }
    const onEnd = (): void => {
        buffer += decoder.decode()
        if (buffer !== "") {
            if (buffer.endsWith("\r")) buffer = buffer.slice(0, -1)
            queued.push(buffer)
            buffer = ""
        }
        ended = true
        notify()
    }
    const onError = (error: unknown): void => {
        failure = error
        ended = true
        notify()
    }

    const unsubscribe = input.subscribe(onData, onEnd, onError)
    try {
        prompt?.()
        for (;;) {
            const line = queued.shift()
            if (line !== undefined) {
                yield line
                prompt?.()
                continue
            }
            if (failure !== null) throw failure
            if (ended) return
            const { promise, resolve } = Promise.withResolvers<void>()
            wake = resolve
            await promise
        }
    } finally {
        unsubscribe()
    }
}

export async function runREPL(options: Options, initialPrompt: string): Promise<void> {
    const youLabel = paint("You:", { bold: true, fg: "cyan" }, options.colorOut)
    if (initialPrompt !== "") {
        options.out.write(`${youLabel} ${initialPrompt}\n`)
        try {
            await turn(options, initialPrompt)
        } catch (error) {
            reportError(options, error)
        }
    }

    const input = options.input
    if (input === undefined) {
        throw new Error("REPL requires an input stream")
    }
    const prompt = options.inTTY ? () => options.out.write(`${youLabel} `) : undefined
    for await (const line of readLines(input, prompt)) {
        if (!(await handleLine(options, line))) return
    }
}
