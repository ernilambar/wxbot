// Implements the small OpenAI-compatible client wxbot needs:
// streamed chat completions, non-streamed completion, and model listing.
import { randomUUID } from "node:crypto"

import { EnvBaseURL } from "./config.ts"
import { providerHeaders } from "./headers.ts"
import { apiKeyFor, maxRetries, timeoutMS } from "./llm.ts"

export interface ToolCall {
    id: string
    type: "function"
    function: { name: string; arguments: string }
}

export interface ChatMessage {
    role: "system" | "user" | "assistant" | "tool"
    content?: string | null
    tool_calls?: ToolCall[]
    tool_call_id?: string
}

export interface ToolCallDelta {
    index: number
    id?: string
    function?: { name?: string; arguments?: string }
}

export interface ChatDelta {
    content?: string
    tool_calls?: ToolCallDelta[]
}

export interface ChatChunk {
    choices: { delta: ChatDelta }[]
}

export interface OpenAIClientOptions {
    baseURL: string
    apiKey: string
    timeoutMS?: number
    maxRetries?: number
    fetcher?: typeof fetch
    /** Stable per-conversation id for providers that route by session. */
    sessionId?: string
}

interface Opened {
    response: Response
    cleanup: () => void
}

/** HTTP failure that keeps the status code, so callers can tell a missing
 *  endpoint (404/405) or a forbidden one (403) from an auth or server error. */
export class BackendError extends Error {
    readonly status: number

    constructor(status: number, detail: string) {
        const suffix = detail === "" ? "" : `: ${detail.slice(0, 300)}`
        super(`backend returned HTTP ${status}${suffix}`)
        this.status = status
    }
}

function sleep(ms: number): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, ms)
    return promise
}

function backoff(attempt: number): number {
    return 250 * 2 ** attempt
}

function retryable(status: number): boolean {
    return status === 408 || status === 409 || status === 429 || status >= 500
}

// requestError keeps the cause fetch hides behind "fetch failed" (e.g. ECONNREFUSED).
function requestError(error: unknown, timedOut: boolean): Error {
    if (timedOut) return new Error("backend request timed out")
    if (!(error instanceof Error)) return new Error(String(error))
    const cause = error.cause
    return cause instanceof Error ? new Error(`${error.message}: ${cause.message}`) : error
}

function normalizeChunk(value: unknown): ChatChunk {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return { choices: [] }
    }
    const record = value as Record<string, unknown>
    const rawChoices = record.choices
    if (!Array.isArray(rawChoices)) {
        return { choices: [] }
    }

    const choices: ChatChunk["choices"] = []
    for (const rawChoice of rawChoices) {
        if (typeof rawChoice !== "object" || rawChoice === null || Array.isArray(rawChoice)) {
            continue
        }
        const choice = rawChoice as Record<string, unknown>
        const rawDelta = choice.delta
        if (typeof rawDelta !== "object" || rawDelta === null || Array.isArray(rawDelta)) {
            continue
        }
        const raw = rawDelta as Record<string, unknown>
        const delta: ChatDelta = {}
        if (typeof raw.content === "string") {
            delta.content = raw.content
        }
        const rawCalls = raw.tool_calls
        if (Array.isArray(rawCalls)) {
            const calls: ToolCallDelta[] = []
            for (const rawCall of rawCalls) {
                if (typeof rawCall !== "object" || rawCall === null || Array.isArray(rawCall)) {
                    continue
                }
                const call = rawCall as Record<string, unknown>
                const item: ToolCallDelta = { index: typeof call.index === "number" ? call.index : 0 }
                if (typeof call.id === "string" && call.id !== "") {
                    item.id = call.id
                }
                const rawFunction = call.function
                if (typeof rawFunction === "object" && rawFunction !== null && !Array.isArray(rawFunction)) {
                    const fn = rawFunction as Record<string, unknown>
                    const parsed: { name?: string; arguments?: string } = {}
                    if (typeof fn.name === "string" && fn.name !== "") parsed.name = fn.name
                    if (typeof fn.arguments === "string") parsed.arguments = fn.arguments
                    item.function = parsed
                }
                calls.push(item)
            }
            if (calls.length > 0) {
                delta.tool_calls = calls
            }
        }
        choices.push({ delta })
    }
    return { choices }
}

/** Reads Server-Sent Events, yielding each event's data payload. */
export async function* readSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let data: string[] = []

    function event(): string | null {
        if (data.length === 0) return null
        const payload = data.join("\n")
        data = []
        return payload
    }

    try {
        for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            let newline = buffer.indexOf("\n")
            while (newline >= 0) {
                let line = buffer.slice(0, newline)
                buffer = buffer.slice(newline + 1)
                if (line.endsWith("\r")) line = line.slice(0, -1)
                if (line === "") {
                    const payload = event()
                    if (payload !== null && payload !== "") yield payload
                } else if (line.startsWith("data:")) {
                    data.push(line.slice(5).replace(/^ /, ""))
                }
                newline = buffer.indexOf("\n")
            }
        }
        buffer += decoder.decode()
        if (buffer.endsWith("\r")) buffer = buffer.slice(0, -1)
        if (buffer.startsWith("data:")) {
            data.push(buffer.slice(5).replace(/^ /, ""))
        }
        const payload = event()
        if (payload !== null && payload !== "") yield payload
    } finally {
        reader.releaseLock()
    }
}

export class OpenAIClient {
    readonly baseURL: string
    readonly apiKey: string
    private readonly timeout: number
    private readonly retries: number
    private readonly fetcher: typeof fetch
    private readonly provider: Record<string, string>

    constructor(options: OpenAIClientOptions) {
        this.baseURL = options.baseURL.replace(/\/+$/, "")
        this.apiKey = options.apiKey
        this.timeout = options.timeoutMS ?? 30000
        this.retries = options.maxRetries ?? 2
        this.fetcher = options.fetcher ?? fetch
        this.provider = providerHeaders(this.baseURL, options.sessionId ?? randomUUID())
    }

    static fromValues(values: Record<string, string>): OpenAIClient {
        return new OpenAIClient({
            baseURL: values[EnvBaseURL] ?? "",
            apiKey: apiKeyFor(values),
            timeoutMS: timeoutMS(values),
            maxRetries: maxRetries(values),
        })
    }

    private headers(): Record<string, string> {
        return {
            "content-type": "application/json",
            authorization: `Bearer ${this.apiKey}`,
            ...this.provider,
        }
    }

    private async open(path: string, init: RequestInit, signal?: AbortSignal): Promise<Opened> {
        let attempt = 0
        for (;;) {
            const controller = new AbortController()
            const abort = () => controller.abort()
            if (signal?.aborted) {
                controller.abort()
            } else {
                signal?.addEventListener("abort", abort)
            }
            const timer = setTimeout(() => controller.abort(), this.timeout)
            const cleanup = () => {
                clearTimeout(timer)
                signal?.removeEventListener("abort", abort)
            }

            let response: Response
            try {
                response = await this.fetcher(`${this.baseURL}${path}`, { ...init, signal: controller.signal })
            } catch (error) {
                cleanup()
                if (signal?.aborted) throw error
                if (attempt >= this.retries) throw requestError(error, controller.signal.aborted)
                await sleep(backoff(attempt))
                attempt++
                continue
            }

            if (response.ok) {
                return { response, cleanup }
            }
            cleanup()
            if (retryable(response.status) && attempt < this.retries) {
                await sleep(backoff(attempt))
                attempt++
                continue
            }
            throw new BackendError(response.status, await response.text())
        }
    }

    async *streamChat(
        params: { model: string; messages: ChatMessage[]; tools?: unknown[] },
        signal?: AbortSignal,
    ): AsyncGenerator<ChatChunk> {
        const body: Record<string, unknown> = {
            model: params.model,
            messages: params.messages,
            stream: true,
        }
        if (params.tools !== undefined) body.tools = params.tools

        const opened = await this.open(
            "/chat/completions",
            { method: "POST", headers: this.headers(), body: JSON.stringify(body) },
            signal,
        )
        try {
            if (opened.response.body === null) {
                throw new Error("backend returned no response body")
            }
            for await (const payload of readSSE(opened.response.body)) {
                if (payload === "[DONE]") break
                let parsed: unknown
                try {
                    parsed = JSON.parse(payload)
                } catch {
                    throw new Error("backend returned an invalid stream chunk")
                }
                yield normalizeChunk(parsed)
            }
        } finally {
            opened.cleanup()
        }
    }

    async complete(model: string, messages: ChatMessage[], maxTokens = 16): Promise<string> {
        const opened = await this.open("/chat/completions", {
            method: "POST",
            headers: this.headers(),
            body: JSON.stringify({ model, messages, max_tokens: maxTokens }),
        })
        try {
            const value: unknown = await opened.response.json()
            if (typeof value !== "object" || value === null || Array.isArray(value)) return ""
            if (!("choices" in value)) return ""
            const choices = value.choices
            if (!Array.isArray(choices) || choices.length === 0) return ""
            const choice = choices[0]
            if (typeof choice !== "object" || choice === null || Array.isArray(choice)) return ""
            if (!("message" in choice)) return ""
            const message = choice.message
            if (typeof message !== "object" || message === null || Array.isArray(message)) return ""
            if (!("content" in message)) return ""
            return typeof message.content === "string" ? message.content : ""
        } finally {
            opened.cleanup()
        }
    }

    async listModels(): Promise<string[]> {
        const opened = await this.open("/models", { method: "GET", headers: this.headers() })
        try {
            const value: unknown = await opened.response.json()
            if (typeof value !== "object" || value === null || Array.isArray(value)) return []
            if (!("data" in value)) return []
            const data = value.data
            if (!Array.isArray(data)) return []
            const ids: string[] = []
            for (const item of data) {
                if (typeof item !== "object" || item === null || Array.isArray(item)) continue
                if (!("id" in item)) continue
                if (typeof item.id === "string") ids.push(item.id)
            }
            return ids
        } finally {
            opened.cleanup()
        }
    }
}
