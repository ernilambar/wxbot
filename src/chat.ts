import type { Assistant, AssistantEvents } from "./assistant.ts"
import { Imperial, Metric, type Units } from "./units.ts"

export interface Chat {
    askStream(message: string, events: AssistantEvents, signal?: AbortSignal): Promise<string>
    reset(): void
    setUnits(units: string): void
    units(): string
}

export class AssistantChat implements Chat {
    private readonly assistant: Assistant

    constructor(assistant: Assistant) {
        this.assistant = assistant
    }

    askStream(message: string, events: AssistantEvents, signal?: AbortSignal): Promise<string> {
        return this.assistant.askStream(message, events, signal)
    }

    reset(): void {
        this.assistant.reset()
    }

    setUnits(units: string): void {
        const next: Units = units === Imperial ? Imperial : Metric
        this.assistant.setUnits(next)
    }

    units(): string {
        return this.assistant.units
    }
}
