// The interactive TUI: a header, a scrollable transcript, an
// input line and a status row, with slash commands and cancellation.
import {
    Input,
    ScrollArea,
    createMarkdown,
    drawBox,
    drawLines,
    split,
    text,
    wrap,
    type Frame,
    type Key,
    type Line as TuiLine,
    type Rect,
    type StyleInput,
    type Styles,
    type Theme,
} from "tui"

import type { ColorName, Line as CardLine, Style as CardStyle } from "./ansi.ts"

import type { AssistantEvents } from "./assistant.ts"
import type { Chat } from "./chat.ts"
import { findCommand, helpText, matchCommands } from "./help.ts"
import { renderResult } from "./render.ts"
import { ToolCurrent } from "./tools.ts"
import { Imperial, Metric } from "./units.ts"
import { isWeatherError, type Result } from "./weather.ts"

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

/** How often the footer spinner turns while a reply streams in. */
export const SpinnerIntervalMS = 120
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

const SCROLL_KEYS: Record<string, true> = { up: true, down: true, pageup: true, pagedown: true, home: true, end: true }

type EntryKind = "user" | "assistant" | "tool" | "card" | "notice" | "error"

interface Entry {
    kind: EntryKind
    text: string
    result?: Result
    /** A tool entry's state: running until its result arrives. */
    status?: "running" | "done" | "failed"
}

const PALETTE: Record<ColorName, StyleInput["fg"]> = {
    red: 1,
    green: 2,
    yellow: 3,
    blue: 4,
    magenta: 5,
    cyan: 6,
    default: "default",
}

/** Marks a user prompt's first row. */
export const PromptMarker = "› "
/** Runs down the left of an assistant reply. */
export const ReplyBar = "│ "
/** Runs down the left of a weather card, tinted to set it apart from replies. */
export const CardBar = "▌ "

/** What a tool pill calls each tool. */
function toolLabel(name: string): string {
    return name === ToolCurrent ? "current weather" : "forecast"
}

function cardStyle(style: CardStyle | undefined, styles: Styles): number {
    if (style === undefined) return 0
    return styles.style({
        fg: style.fg === undefined ? undefined : PALETTE[style.fg],
        bold: style.bold === true ? true : undefined,
        dim: style.dim === true ? true : undefined,
    })
}

function cardLines(lines: CardLine[], styles: Styles): TuiLine[] {
    return lines.map((line) => line.map((span) => ({ text: span.text, style: cardStyle(span.style, styles) })))
}

/** Wraps plain text to `columns`, each row one span of `style`. */
function wrapped(source: string, columns: number, style: number): TuiLine[] {
    const lines: TuiLine[] = []
    for (const line of source.split("\n")) {
        if (line === "") lines.push([])
        else for (const row of wrap(line, Math.max(1, columns))) lines.push([{ text: row, style }])
    }
    return lines
}

/** Puts `first` before the first row and `rest` before every other one. */
function prefixed(lines: TuiLine[], first: TuiLine[number], rest: TuiLine[number]): TuiLine[] {
    return lines.map((line, index) => [index === 0 ? first : rest, ...line])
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
    private spinnerFrame = 0
    /** The highlighted row of the slash-command menu. */
    private menuIndex = 0

    constructor(deps: ViewDeps) {
        this.deps = deps
        this.notice(`wxbot ${deps.version} · /help for commands, /quit or Esc to exit`)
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

    private entryLines(entry: Entry, columns: number, styles: Styles, theme: Theme): TuiLine[] {
        const muted = styles.style(theme.muted)
        const indent = { text: "  ", style: 0 }
        switch (entry.kind) {
            case "card": {
                if (entry.result === undefined) return []
                const tint = isWeatherError(entry.result) ? theme.destructive : { fg: PALETTE.blue }
                const bar = { text: CardBar, style: styles.style(tint) }
                return prefixed(cardLines(renderResult(entry.result, false), styles), bar, bar)
            }
            case "tool": {
                if (entry.status === "running") {
                    return [[{ text: `${SPINNER[this.spinnerFrame]} Fetching ${entry.text}`, style: muted }]]
                }
                const failed = entry.status === "failed"
                const mark = { text: failed ? "✗ " : "✓ ", style: styles.style(failed ? theme.destructive : theme.success) }
                return [[mark, { text: entry.text, style: muted }]]
            }
            case "assistant": {
                if (this.markdown === null) this.markdown = createMarkdown(styles)
                const bar = { text: ReplyBar, style: muted }
                return prefixed(this.markdown.lines(entry.text, Math.max(1, columns - 2)), bar, bar)
            }
            case "user": {
                const marker = { text: PromptMarker, style: styles.style(theme.primary) }
                return prefixed(wrapped(entry.text, columns - 2, styles.style({ bold: true })), marker, indent)
            }
            case "notice":
                return prefixed(wrapped(entry.text, columns - 2, muted), { text: "· ", style: muted }, indent)
            case "error": {
                const destructive = styles.style(theme.destructive)
                const label = { text: "Error: ", style: destructive }
                return prefixed(wrapped(entry.text, columns - 7, destructive), label, { text: " ".repeat(7), style: 0 })
            }
        }
    }

    /**
     * The transcript as styled rows. A blank row opens each turn, notice and card,
     * and sets a card off from what follows; a reply sits directly under its prompt,
     * and a card directly under its tool pill.
     */
    private transcriptLines(columns: number, styles: Styles, theme: Theme): TuiLine[] {
        const lines: TuiLine[] = []
        let afterCard = false
        let afterTool = false
        for (const entry of this.entries) {
            const body = this.entryLines(entry, columns, styles, theme)
            if (body.length === 0) continue
            const opensBlock = entry.kind === "card" ? !afterTool : entry.kind !== "assistant" || afterCard
            if (opensBlock && lines.length > 0) lines.push([])
            for (const line of body) lines.push(line)
            afterCard = entry.kind === "card"
            afterTool = entry.kind === "tool"
        }
        const last = this.entries[this.entries.length - 1]
        if (this.streaming && last?.status !== "running") {
            if (afterCard) lines.push([])
            lines.push([{ text: `${SPINNER[this.spinnerFrame]} Thinking…`, style: styles.style(theme.muted) }])
        }
        return lines
    }

    private runCommand(command: string, argument: string): void {
        switch (findCommand(command)?.name) {
            case "/quit":
                this.deps.onQuit()
                return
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
        if (trimmed.startsWith("/")) {
            const [command, ...rest] = trimmed.split(/\s+/)
            this.runCommand(command, rest.join(" "))
            return
        }
        this.entries.push({ kind: "user", text: trimmed })
        this.streaming = true
        this.controller = new AbortController()
        const spinner = setInterval(() => {
            this.spinnerFrame = (this.spinnerFrame + 1) % SPINNER.length
            this.deps.redraw()
        }, SpinnerIntervalMS)
        const signal = this.controller.signal
        let reply: Entry | null = null
        let tool: Entry | null = null
        const events: AssistantEvents = {
            onDelta: (chunk) => {
                if (reply === null) {
                    reply = { kind: "assistant", text: "" }
                    this.entries.push(reply)
                }
                reply.text += chunk
                this.requestRedraw()
            },
            onToolCall: (name, city) => {
                tool = { kind: "tool", text: `${toolLabel(name)} · ${city}`, status: "running" }
                this.entries.push(tool)
                this.requestRedraw(true)
            },
            onToolResult: (_name, result) => {
                if (tool !== null) {
                    tool.status = isWeatherError(result) ? "failed" : "done"
                    tool = null
                }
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
            if (tool !== null) (tool as Entry).status = "failed"
            clearInterval(spinner)
            this.streaming = false
            this.controller = null
        }
        this.requestRedraw(true)
    }

    /** Units and state on the left, key hints on the right; hints drop first when narrow. */
    private drawFooter(frame: Frame, rect: Rect): void {
        const muted = frame.styles.style(frame.theme.muted)
        const units = this.deps.chat.units() === Imperial ? "imperial °F" : "metric °C"
        const left: TuiLine = [{ text: ` ${units} · `, style: muted }]
        if (this.streaming) {
            left.push({ text: `${SPINNER[this.spinnerFrame]} streaming`, style: frame.styles.style(frame.theme.primary) })
        } else {
            left.push({ text: "idle", style: muted })
        }
        let hints = this.streaming ? "Ctrl+C cancel " : "^P/^N history · Esc quit "
        if (this.menu().length > 0) hints = "↑/↓ pick · Enter run · Esc close "
        const used = left.reduce((total, span) => total + span.text.length, 0)
        const gap = rect.columns - used - hints.length
        if (gap >= 2) left.push({ text: " ".repeat(gap), style: 0 }, { text: hints, style: muted })
        drawLines(frame, rect, [left])
    }

    view = (frame: Frame): void => {
        const { rect } = frame
        const [header, body, box, footer] = split(rect, "rows", [1, -1, 3, 1])
        const primary = frame.styles.style(frame.theme.primary)
        const muted = frame.styles.style(frame.theme.muted)
        // The prompt keeps the keys: the transcript is scrolled from `keys`.
        if (frame.focused === "" || frame.focused === "transcript/viewport") frame.focused = "prompt/field"
        text(frame, header.x, header.y, "wxbot", frame.styles.style({ bold: true }), header)
        text(frame, header.x + 6, header.y, `weather assistant ${this.deps.version}`, muted, header)
        const lines = this.transcriptLines(Math.max(1, body.columns - 1), frame.styles, frame.theme)
        ScrollArea.Root(
            frame,
            { id: "transcript", label: "Transcript", total: lines.length, stickToEnd: true },
            (root) => {
                this.transcript = { scroll: (key) => root.api.scroll(key) }
                ScrollArea.Viewport(root, body, (viewport) => {
                    drawLines(viewport.frame, viewport.rect, lines, viewport.api.offset())
                })
            },
        )
        const inside = drawBox(frame.cells, box, {
            border: "rounded",
            style: this.streaming ? muted : primary,
            title: this.streaming ? " waiting for the reply " : "",
            titleStyle: muted,
        })
        const [glyph, input] = split(inside, "columns", [3, -1])
        text(frame, glyph.x + 1, glyph.y, "›", this.streaming ? muted : primary, glyph)
        this.drawMenu(frame, body)
        Input.Root(
            frame,
            {
                id: "prompt",
                label: "Prompt",
                value: this.input,
                placeholder: this.streaming ? "" : "Ask about the weather…",
                onValueChange: (value) => {
                    this.input = value
                    this.menuIndex = 0
                },
                onSubmit: (value) => {
                    // With the menu open, Enter runs the highlighted command.
                    const matches = this.menu()
                    const picked = matches.length > 0 ? matches[Math.min(this.menuIndex, matches.length - 1)].label : value
                    this.input = ""
                    this.menuIndex = 0
                    void this.submit(picked)
                },
            },
            (root) => {
                this.prompt = { setValue: (value) => root.api.setValue(value) }
                Input.Field(root, input)
            },
        )
        this.drawFooter(frame, footer)
    }

    /** Matching commands while the prompt is a lone "/word"; empty otherwise. */
    private menu(): ReturnType<typeof matchCommands> {
        return /^\/\S*$/.test(this.input) ? matchCommands(this.input) : []
    }

    /** Lists matching commands over the bottom of the transcript, the highlighted one first in color. */
    private drawMenu(frame: Frame, body: Rect): void {
        const matches = this.menu()
        if (matches.length === 0) return
        const rows = Math.min(matches.length, body.rows)
        const muted = frame.styles.style(frame.theme.muted)
        const selected = frame.styles.style(frame.theme.highlight)
        const lines: TuiLine[] = matches.slice(0, rows).map((match, index) => {
            const name = ` ${match.label.padEnd(9)}`
            const active = index === this.menuIndex
            return [
                { text: name, style: active ? selected : frame.styles.style(frame.theme.primary) },
                { text: ` ${match.command.description}`.padEnd(Math.max(0, body.columns - name.length)), style: muted },
            ]
        })
        drawLines(frame, { x: body.x, y: body.y + body.rows - rows, columns: body.columns, rows }, lines)
    }

    /**
     * Keys the open menu takes: Up/Down pick, Esc closes. Enter is `onSubmit`'s, and
     * Tab never arrives: tui moves focus with it before the app sees it.
     */
    private menuKeys(key: Key): boolean {
        const matches = this.menu()
        if (matches.length === 0) return false
        switch (key.name) {
            case "up":
                this.menuIndex = (this.menuIndex + matches.length - 1) % matches.length
                return true
            case "down":
                this.menuIndex = (this.menuIndex + 1) % matches.length
                return true
            case "escape":
                this.showPrompt("")
                return true
            default:
                return false
        }
    }

    private showPrompt(value: string): void {
        this.input = value
        this.menuIndex = 0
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
        if (this.menuKeys(key)) return true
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
