// Runs the conversation: streamed completions, tool calls and
// history trimming.
import { OpenAIClient, type ChatMessage, type ToolCallDelta } from "./openai.ts"
import { ToolCurrent, ToolForecast, weatherTools } from "./tools.ts"
import type { Units } from "./units.ts"
import { WeatherClient, normalizeDays, type Result } from "./weather.ts"

export const SystemPrompt = `You are a practical weather assistant. When answering:
- Use the tools to get real data; never guess numbers.
- Always call a tool for any weather question about a place, even a plain "weather in X".
- Each tool result is already shown to the user as a formatted weather card. Do not repeat its numbers or build tables. Only add interpretation and practical advice in 1-3 sentences.
- Translate raw numbers into practical advice (umbrella, jacket, sunscreen, whether it's good for outdoor plans).
- Remember city and date context from earlier in the conversation if the user doesn't repeat it.
- Answer directly and concisely. No filler, pleasantries, or sign-offs like "Enjoy your day!", "Have a nice day!", or "Let me know if you need anything else."`

export const MaxConversationTurns = 10

export interface AssistantEvents {
    onDelta?: (text: string) => void
    /** A tool call is about to run, for the city the model asked about. */
    onToolCall?: (name: string, city: string) => void
    onToolResult?: (name: string, result: Result) => void
}

interface PendingCall {
    id: string
    name: string
    arguments: string
}

function collectToolCallDeltas(deltas: ToolCallDelta[], calls: Map<number, PendingCall>): void {
    for (const delta of deltas) {
        let call = calls.get(delta.index)
        if (call === undefined) {
            call = { id: "", name: "", arguments: "" }
            calls.set(delta.index, call)
        }
        if (delta.id !== undefined && delta.id !== "") {
            call.id = delta.id
        }
        const name = delta.function?.name
        if (name !== undefined && name !== "") {
            // Some OpenAI-compatible servers resend the full name on every
            // delta; skip a fragment that is already the tail of what we have.
            if (!call.name.endsWith(name)) {
                call.name += name
            }
        }
        const argumentsChunk = delta.function?.arguments
        if (argumentsChunk !== undefined) {
            call.arguments += argumentsChunk
        }
    }
}

function orderedCalls(calls: Map<number, PendingCall>): PendingCall[] {
    const indexes = Array.from(calls.keys()).sort((a, b) => a - b)
    const ordered: PendingCall[] = []
    for (const index of indexes) {
        const call = calls.get(index)
        if (call !== undefined) ordered.push(call)
    }
    return ordered
}

export class Assistant {
    client: OpenAIClient
    model: string
    units: Units
    weather: WeatherClient
    messages: ChatMessage[]

    constructor(client: OpenAIClient, model: string, units: Units, weather?: WeatherClient) {
        this.client = client
        this.model = model
        this.units = units
        this.weather = weather ?? new WeatherClient()
        this.messages = []
        this.reset()
    }

    setUnits(units: Units): void {
        this.units = units
    }

    reset(): void {
        this.messages = [{ role: "system", content: SystemPrompt }]
    }

    trimHistory(): void {
        const userIndexes: number[] = []
        for (let index = 0; index < this.messages.length; index++) {
            if (this.messages[index].role === "user") userIndexes.push(index)
        }
        if (userIndexes.length > MaxConversationTurns) {
            const start = userIndexes[userIndexes.length - MaxConversationTurns]
            this.messages = [this.messages[0], ...this.messages.slice(start)]
        }
    }

    private async runToolCall(call: PendingCall, events: AssistantEvents): Promise<void> {
        const raw = call.arguments.trim() || "{}"
        let parsed: unknown
        try {
            parsed = JSON.parse(raw)
        } catch {
            throw new Error(`model sent invalid arguments for ${call.name}`)
        }
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw new Error(`model sent invalid arguments for ${call.name}`)
        }
        const args = parsed as Record<string, unknown>
        const city = typeof args.city === "string" ? args.city : ""
        // Units always come from the session (flag, config or /units), never
        // from the model.
        let result: Result
        if (call.name === ToolCurrent) {
            events.onToolCall?.(call.name, city)
            result = await this.weather.currentConditions(city, this.units)
        } else if (call.name === ToolForecast) {
            events.onToolCall?.(call.name, city)
            result = await this.weather.dailyForecast(city, normalizeDays(args.days), this.units)
        } else {
            throw new Error(`model requested unsupported tool: ${call.name === "" ? "unknown" : call.name}`)
        }

        this.messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) })
        events.onToolResult?.(call.name, result)
    }

    private async stream(
        withTools: boolean,
        onDelta?: (text: string) => void,
        signal?: AbortSignal,
    ): Promise<{ content: string; calls: Map<number, PendingCall> }> {
        const chunks = this.client.streamChat(
            {
                model: this.model,
                messages: this.messages,
                tools: withTools ? weatherTools() : undefined,
            },
            signal,
        )
        let content = ""
        const calls = new Map<number, PendingCall>()
        for await (const chunk of chunks) {
            for (const choice of chunk.choices) {
                const delta = choice.delta
                if (delta.content !== undefined && delta.content !== "") {
                    content += delta.content
                    onDelta?.(delta.content)
                }
                if (delta.tool_calls !== undefined) {
                    collectToolCallDeltas(delta.tool_calls, calls)
                }
            }
        }
        return { content, calls }
    }

    /**
     * Sends one user message and streams the reply. Tool calls run in between,
     * followed by a tool-less completion for the final answer. A failed turn is
     * dropped from the history, so a half-finished tool exchange never poisons
     * later turns.
     */
    async askStream(message: string, events: AssistantEvents = {}, signal?: AbortSignal): Promise<string> {
        const before = this.messages.length
        try {
            this.messages.push({ role: "user", content: message })

            const first = await this.stream(true, events.onDelta, signal)
            if (first.calls.size === 0) {
                this.messages.push({ role: "assistant", content: first.content })
                this.trimHistory()
                return first.content
            }

            const ordered = orderedCalls(first.calls)
            this.messages.push({
                role: "assistant",
                content: null,
                tool_calls: ordered.map((call) => ({
                    id: call.id,
                    type: "function",
                    function: { name: call.name, arguments: call.arguments },
                })),
            })
            for (const call of ordered) {
                await this.runToolCall(call, events)
            }

            const final = await this.stream(false, events.onDelta, signal)
            this.messages.push({ role: "assistant", content: final.content })
            this.trimHistory()
            return final.content
        } catch (error) {
            this.messages.length = before
            throw error
        }
    }
}
