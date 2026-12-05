// Phase 0 TUI spike: mock or live streaming into a scrollable transcript.
import {
    createMarkdown,
    drawLines,
    Input,
    matchesShortcut,
    ScrollArea,
    split,
    text,
    wrap,
    type Frame,
    type Key,
    type Line,
} from "tui"

import type { Settings, Units } from "./config.ts"
import { weatherCard } from "./render.ts"
import { sampleWeather, type CurrentWeather } from "./weather.ts"

interface UserEntry {
    kind: "user"
    text: string
}

interface AssistantEntry {
    kind: "assistant"
    text: string
}

interface CardEntry {
    kind: "card"
    weather: CurrentWeather
}

interface NoticeEntry {
    kind: "notice"
    text: string
}

type Entry = UserEntry | AssistantEntry | CardEntry | NoticeEntry

export interface SpikeState {
    draft: string
    entries: Entry[]
    busy: boolean
    units: Units
}

export interface SpikeOptions {
    units?: Units
    live?: Settings | null
    onUpdate?: () => void
    onQuit?: () => void
}

export interface Spike {
    state: SpikeState
    view: (frame: Frame) => void
    handleKey: (key: Key) => boolean
    whenIdle: () => Promise<void>
}

function sleep(ms: number): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, ms)
    return promise
}

function streamContent(value: unknown): string {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return ""
    if (!("choices" in value)) return ""
    const choices = value.choices
    if (!Array.isArray(choices) || choices.length === 0) return ""
    const choice = choices[0]
    if (typeof choice !== "object" || choice === null || Array.isArray(choice)) return ""
    if (!("delta" in choice)) return ""
    const delta = choice.delta
    if (typeof delta !== "object" || delta === null || Array.isArray(delta)) return ""
    if (!("content" in delta)) return ""
    return typeof delta.content === "string" ? delta.content : ""
}

export function createSpike(options: SpikeOptions = {}): Spike {
    const state: SpikeState = {
        draft: "",
        entries: [
            {
                kind: "notice",
                text: 'Phase 0 spike · mock backend. Try "weather in Tokyo". Ctrl+C exits.',
            },
        ],
        busy: false,
        units: options.units ?? options.live?.units ?? "metric",
    }
    let markdown: { lines: (source: string, columns: number) => Line[] } | null = null
    let abort: AbortController | null = null
    let cancelled = false
    let idle: (() => void) | null = null
    let lastPrompt = ""

    function notify(): void {
        options.onUpdate?.()
    }

    function pushNotice(message: string): void {
        state.entries.push({ kind: "notice", text: message })
    }

    function resolveIdle(): void {
        const resolve = idle
        idle = null
        resolve?.()
    }

    function mockStream(prompt: string): Promise<void> {
        const reply: AssistantEntry = { kind: "assistant", text: "" }
        state.entries.push(reply)
        notify()
        return (async () => {
            await sleep(60)
            if (cancelled) return
            if (/weather|tokyo|umbrella|forecast/i.test(prompt)) {
                state.entries.push({ kind: "card", weather: sampleWeather() })
                notify()
            }
            const words = "Light layers are enough. Keep an umbrella handy for the evening.".split(" ")
            for (const word of words) {
                if (cancelled) return
                reply.text += (reply.text === "" ? "" : " ") + word
                notify()
                await sleep(15)
            }
        })()
    }

    function liveStream(prompt: string): Promise<void> {
        const settings = options.live
        return (async () => {
            if (!settings) return
            if (settings.baseURL === "" || settings.model === "") {
                pushNotice("Live mode needs WXBOT_AI_BASE_URL and WXBOT_AI_MODEL.")
                return
            }
            const reply: AssistantEntry = { kind: "assistant", text: "" }
            state.entries.push(reply)
            notify()

            const controller = new AbortController()
            abort = controller
            try {
                const response = await fetch(`${settings.baseURL.replace(/\/+$/, "")}/chat/completions`, {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        authorization: `Bearer ${settings.apiKey || "not-needed"}`,
                    },
                    body: JSON.stringify({
                        model: settings.model,
                        stream: true,
                        messages: [{ role: "user", content: prompt }],
                    }),
                    signal: controller.signal,
                })
                if (!response.ok) {
                    throw new Error(`backend returned HTTP ${response.status}`)
                }
                const reader = response.body?.getReader()
                if (!reader) {
                    throw new Error("backend returned no response body")
                }
                const decoder = new TextDecoder()
                let buffer = ""
                for (;;) {
                    const { value, done } = await reader.read()
                    if (done) break
                    buffer += decoder.decode(value, { stream: true })
                    let newline = buffer.indexOf("\n")
                    while (newline >= 0) {
                        const line = buffer.slice(0, newline).trim()
                        buffer = buffer.slice(newline + 1)
                        if (line.startsWith("data:")) {
                            const data = line.slice(5).trim()
                            if (data !== "" && data !== "[DONE]") {
                                reply.text += streamContent(JSON.parse(data) as unknown)
                                notify()
                            }
                        }
                        newline = buffer.indexOf("\n")
                    }
                }
            } catch (error) {
                if (error instanceof Error && error.name === "AbortError") return
                const message = error instanceof Error ? error.message : String(error)
                pushNotice(`Error: ${message}`)
            } finally {
                abort = null
            }
        })()
    }

    async function respond(prompt: string): Promise<void> {
        try {
            if (options.live) {
                await liveStream(prompt)
            } else {
                await mockStream(prompt)
            }
        } finally {
            state.busy = false
            resolveIdle()
            notify()
        }
    }

    function submit(): void {
        const raw = state.draft.trim()
        if (state.busy || raw === "") return
        state.draft = ""

        if (raw === "quit" || raw === "exit") {
            options.onQuit?.()
            return
        }
        if (raw === "/clear") {
            state.entries = [{ kind: "notice", text: "Conversation cleared." }]
            notify()
            return
        }
        if (raw === "/units") {
            state.units = state.units === "metric" ? "imperial" : "metric"
            pushNotice(`Units set to ${state.units} (${state.units === "imperial" ? "°F" : "°C"}).`)
            notify()
            return
        }
        if (raw === "/help") {
            pushNotice("/help · /clear · /units · quit or exit. Ctrl+C cancels a turn or exits.")
            notify()
            return
        }
        if (raw.startsWith("/")) {
            pushNotice(`Unknown command: ${raw}`)
            notify()
            return
        }

        lastPrompt = raw
        state.entries.push({ kind: "user", text: raw })
        state.busy = true
        cancelled = false
        notify()
        void respond(raw)
    }

    function view(frame: Frame): void {
        markdown ??= createMarkdown(frame.styles, frame.theme)
        const md = markdown
        const [header, body, rule, entry, footer] = split(frame.rect, "rows", [1, -1, 1, 1, 1])
        const muted = frame.styles.style(frame.theme.muted)
        const primary = frame.styles.style(frame.theme.primary)
        const success = frame.styles.style(frame.theme.success)

        text(frame, 1, header.y, "wxbot phase 0", frame.theme.heading)
        const status = state.busy ? "streaming…" : "idle"
        text(frame, Math.max(1, frame.rect.columns - status.length - 2), header.y, status, muted)

        text(frame, 0, rule.y, "─".repeat(frame.rect.columns), muted)
        text(frame, 0, entry.y, "❯", frame.theme.primary)
        Input.Root(
            frame,
            {
                id: "prompt",
                label: "Prompt",
                value: state.draft,
                placeholder: "Ask about the weather…",
                onValueChange: (value) => {
                    state.draft = value
                },
                onSubmit: () => {
                    submit()
                },
            },
            (root) =>
                Input.Field(root, {
                    x: entry.x + 2,
                    y: entry.y,
                    columns: Math.max(1, entry.columns - 2),
                    rows: 1,
                }),
        )

        const lines: Line[] = []
        const width = Math.max(10, body.columns - 1)
        for (const item of state.entries) {
            switch (item.kind) {
                case "user":
                    lines.push([{ text: "You", style: primary }])
                    for (const row of wrap(item.text, width)) {
                        lines.push([{ text: row, style: 0 }])
                    }
                    lines.push([])
                    break
                case "assistant":
                    lines.push([{ text: "Assistant", style: success }])
                    lines.push(...md.lines(item.text, width))
                    lines.push([])
                    break
                case "card":
                    lines.push(...weatherCard(item.weather, state.units, frame.styles, frame.theme))
                    lines.push([])
                    break
                case "notice":
                    for (const row of wrap(item.text, width)) {
                        lines.push([{ text: row, style: muted }])
                    }
                    lines.push([])
                    break
            }
        }

        ScrollArea.Root(
            frame,
            { id: "transcript", label: "Transcript", total: lines.length, stickToEnd: true },
            (area) =>
                ScrollArea.Viewport(area, body, (viewport) =>
                    drawLines(frame, viewport.rect, lines, viewport.api.offset()),
                ),
        )

        text(
            frame,
            1,
            footer.y,
            "enter send · /help · /clear · /units · ctrl+c cancel/exit · ctrl+p history",
            muted,
        )
    }

    function handleKey(key: Key): boolean {
        if (matchesShortcut(key, "ctrl+c")) {
            if (!state.busy) return false
            cancelled = true
            abort?.abort()
            state.busy = false
            pushNotice("Turn cancelled.")
            resolveIdle()
            notify()
            return true
        }
        if (matchesShortcut(key, "ctrl+p")) {
            if (lastPrompt === "") return false
            state.draft = lastPrompt
            notify()
            return true
        }
        return false
    }

    function whenIdle(): Promise<void> {
        if (!state.busy) return Promise.resolve()
        const { promise, resolve } = Promise.withResolvers<void>()
        idle = resolve
        return promise
    }

    return { state, view, handleKey, whenIdle }
}
