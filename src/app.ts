// The interactive TUI: a header, a scrollable transcript, an
// input line and a status row, with slash commands and cancellation.
import {
    Input,
    ScrollArea,
    createMarkdown,
    split,
    text,
    wrap,
    type Frame,
    type Key,
    type Line as TuiLine,
    type Styles,
} from "tui"

import type { AssistantEvents } from "./assistant.ts"
import type { Chat } from "./chat.ts"
import { helpText } from "./help.ts"
import { renderResult } from "./render.ts"
import { Imperial, Metric } from "./units.ts"
import type { Result } from "./weather.ts"

export interface ViewDeps {
    chat: Chat
    version: string
    /** Asks for the frame that shows a change made outside the view. */
    redraw: () => void
    /** Runs one user turn; resolves once the reply is done. */
    ask: (message: string, events: AssistantEvents, signal: AbortSignal) => Promise<string>
    onQuit: () => void
}

export interface View {
    view: (frame: Frame) => void
    keys: (key: Key, frame: Frame) => boolean
}

/** What the running TUI handle offers the app around it. */
export interface AppHandle {
    stop: () => void
    redraw: () => void
    type: (text: string) => void
    press: (shortcut: string) => void
}

/** Frames a second while a reply streams in. */
export const RedrawIntervalMS = 1000 / 30

const SCROLL_KEYS: Record<string, true> = { up: true, down: true, pageup: true, pagedown: true, home: true, end: true }

type EntryKind = "user" | "assistant" | "card" | "notice" | "error"

interface Entry {
    kind: EntryKind
    text: string
    result?: Result
}

function entryLabel(entry: Entry): string {
    switch (entry.kind) {
        case "user":
            return "You: "
        case "assistant":
            return ""
        case "card":
            return ""
        case "notice":
            return "· "
        case "error":
            return "Error: "
    }
}

export class AppView implements View {
    private readonly deps: ViewDeps
    private readonly entries: Entry[] = []
    private input = ""
    private streaming = false
    private controller: AbortController | null = null
    private markdown: { lines(source: string, columns: number): TuiLine[] } | null = null
    private transcript: { scroll: (key: Key) => boolean } | null = null
    private prompt: { setValue: (value: string) => void } | null = null
    /** Submitted prompts, oldest first; Ctrl+P/Ctrl+N walk them. */
    private readonly history: string[] = []
    /** The history entry shown, or -1 while editing a new prompt. */
    private historyIndex = -1
    /** The unsent text kept while browsing history. */
    private draft = ""
    private lastRedraw = 0

    constructor(deps: ViewDeps) {
        this.deps = deps
        this.notice(`wxbot ${deps.version} · /help for commands, quit or Esc to exit`)
    }

    private notice(message: string): void {
        this.entries.push({ kind: "notice", text: message })
    }

    /** Asks for a frame, throttled to 30 a second while a reply streams in. */
    private requestRedraw(force = false): void {
        const now = Date.now()
        if (!force && now - this.lastRedraw < RedrawIntervalMS) return
        this.lastRedraw = now
        this.deps.redraw()
    }

    private markdownLines(source: string, columns: number, styles: Styles): string[] {
        if (this.markdown === null) this.markdown = createMarkdown(styles)
        return this.markdown.lines(source, Math.max(1, columns)).map((line) => line.map((span) => span.text).join(""))
    }

    private entryLines(entry: Entry, columns: number, styles: Styles): string[] {
        if (entry.kind === "card" && entry.result !== undefined) {
            return renderResult(entry.result, false).map((line) => line.map((span) => span.text).join(""))
        }
        if (entry.kind === "assistant") return this.markdownLines(entry.text, columns, styles)
        const lines: string[] = []
        for (const line of entry.text.split("\n")) {
            if (line === "") lines.push("")
            else for (const row of wrap(line, Math.max(1, columns))) lines.push(row)
        }
        return lines
    }

    private transcriptLines(columns: number, styles: Styles): string[] {
        const lines: string[] = []
        for (const entry of this.entries) {
            const body = this.entryLines(entry, columns, styles)
            if (body.length === 0) continue
            lines.push(`${entryLabel(entry)}${body[0]}`)
            for (const line of body.slice(1)) lines.push(line)
            lines.push("")
        }
        if (this.streaming) {
            if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop()
            lines.push("Thinking…")
        }
        return lines
    }

    private runCommand(command: string, argument: string): void {
        switch (command) {
            case "/help":
                this.entries.push({ kind: "notice", text: helpText(false) })
                return
            case "/clear":
                this.deps.chat.reset()
                this.entries.length = 0
                this.notice("Conversation cleared.")
                return
            case "/units": {
                const wanted = argument.trim()
                let next = this.deps.chat.units() === Metric ? Imperial : Metric
                if (wanted === Imperial || wanted === Metric) next = wanted
                this.deps.chat.setUnits(next)
                this.notice(`Units set to ${next} (${next === Imperial ? "°F" : "°C"}).`)
                return
            }
            default:
                this.notice(`Unknown command: ${command}. Type /help for a list.`)
        }
    }

    private async submit(value: string): Promise<void> {
        const trimmed = value.trim()
        if (trimmed === "") return
        this.historyIndex = -1
        if (this.history[this.history.length - 1] !== trimmed) this.history.push(trimmed)
        const lowered = trimmed.toLowerCase()
        if (lowered === "quit" || lowered === "exit") {
            this.deps.onQuit()
            return
        }
        if (trimmed.startsWith("/")) {
            const [command, ...rest] = trimmed.split(/\s+/)
            this.runCommand(command, rest.join(" "))
            return
        }
        this.entries.push({ kind: "user", text: trimmed })
        this.streaming = true
        this.controller = new AbortController()
        const signal = this.controller.signal
        let reply: Entry | null = null
        const events: AssistantEvents = {
            onDelta: (chunk) => {
                if (reply === null) {
                    reply = { kind: "assistant", text: "" }
                    this.entries.push(reply)
                }
                reply.text += chunk
                this.requestRedraw()
            },
            onToolResult: (_name, result) => {
                this.entries.push({ kind: "card", text: "", result })
                this.requestRedraw()
            },
        }
        try {
            await this.deps.ask(trimmed, events, signal)
        } catch (error) {
            if (signal.aborted) {
                this.notice("Turn cancelled.")
            } else {
                const message = error instanceof Error ? error.message : String(error)
                this.entries.push({ kind: "error", text: message })
            }
        } finally {
            this.streaming = false
            this.controller = null
        }
        this.requestRedraw(true)
    }

    private footer(): string {
        const units = this.deps.chat.units() === Imperial ? "imperial °F" : "metric °C"
        const state = this.streaming ? "streaming · Ctrl+C cancels" : "idle"
        return `${units} · ${state}`
    }

    view = (frame: Frame): void => {
        const { rect } = frame
        const [header, body, input, footer] = split(rect, "rows", [1, -1, 1, 1])
        const primary = frame.styles.style(frame.theme.primary)
        const muted = frame.styles.style(frame.theme.muted)
        // The prompt keeps the keys: the transcript is scrolled from `keys`.
        if (frame.focused === "" || frame.focused === "transcript/viewport") frame.focused = "prompt/field"
        text(frame, header.x, header.y, "wxbot", primary, header)
        text(frame, header.x + 6, header.y, `weather assistant ${this.deps.version}`, muted, header)
        ScrollArea.Root(
            frame,
            {
                id: "transcript",
                label: "Transcript",
                lines: this.transcriptLines(Math.max(1, body.columns - 1), frame.styles),
                stickToEnd: true,
            },
            (root) => {
                this.transcript = root.api
                ScrollArea.Viewport(root, body, null)
            },
        )
        Input.Root(
            frame,
            {
                id: "prompt",
                label: "Prompt",
                value: this.input,
                placeholder: this.streaming ? "waiting for the reply…" : "Ask about the weather…",
                onValueChange: (value) => {
                    this.input = value
                },
                onSubmit: (value) => {
                    this.input = ""
                    void this.submit(value)
                },
            },
            (root) => {
                this.prompt = root.api
                Input.Field(root, input)
            },
        )
        text(frame, footer.x, footer.y, this.footer(), muted, footer)
    }

    private showPrompt(value: string): void {
        this.input = value
        this.prompt?.setValue(value)
    }

    /** Steps through history: -1 is older (Ctrl+P), 1 is newer (Ctrl+N). */
    private browse(step: -1 | 1): void {
        if (this.history.length === 0) return
        if (this.historyIndex === -1) {
            if (step === 1) return
            this.draft = this.input
            this.historyIndex = this.history.length - 1
        } else {
            this.historyIndex = Math.max(0, this.historyIndex + step)
        }
        if (this.historyIndex >= this.history.length) {
            this.historyIndex = -1
            this.showPrompt(this.draft)
            return
        }
        this.showPrompt(this.history[this.historyIndex])
    }

    keys = (key: Key): boolean => {
        if (key.ctrl && key.name === "char" && (key.text === "p" || key.text === "n")) {
            this.browse(key.text === "p" ? -1 : 1)
            return true
        }
        if (key.ctrl && key.name === "char" && key.text === "c") {
            if (this.streaming) {
                this.controller?.abort()
            } else {
                this.deps.onQuit()
            }
            return true
        }
        if (key.name === "escape") {
            if (this.streaming) {
                this.controller?.abort()
            } else {
                this.deps.onQuit()
            }
            return true
        }
        if (SCROLL_KEYS[key.name] === true && this.transcript !== null) {
            return this.transcript.scroll(key)
        }
        return false
    }
}
