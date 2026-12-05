// Package llm resolves the OpenAI-compatible backend settings.
import { EnvAPIKey, EnvBaseURL, EnvModel, EnvMaxRetries, EnvTimeoutMS } from "./config.ts"

export const DefaultTimeoutMS = 30000
export const DefaultMaxRetries = 2
export const PlaceholderKey = "not-needed"

const LOCAL_HOSTS: Record<string, true> = {
    localhost: true,
    "127.0.0.1": true,
    "0.0.0.0": true,
    "::1": true,
}

export function isLocalBackend(baseURL: string): boolean {
    if (baseURL === "") return false
    try {
        const host = new URL(baseURL).hostname.replace(/^\[|\]$/g, "")
        return LOCAL_HOSTS[host] === true
    } catch {
        return false
    }
}

export function positiveInt(value: string | undefined, fallback: number): number {
    if (value === undefined || !/^[+-]?\d+$/.test(value)) return fallback
    const parsed = Number(value)
    return parsed > 0 ? parsed : fallback
}

export function timeoutMS(values: Record<string, string>): number {
    return positiveInt(values[EnvTimeoutMS], DefaultTimeoutMS)
}

export function maxRetries(values: Record<string, string>): number {
    const raw = values[EnvMaxRetries]
    if (raw === undefined || !/^[+-]?\d+$/.test(raw)) return DefaultMaxRetries
    const parsed = Number(raw)
    return parsed >= 0 ? parsed : DefaultMaxRetries
}

export function missing(values: Record<string, string>): string[] {
    const required = [EnvBaseURL, EnvModel]
    if (!isLocalBackend(values[EnvBaseURL] ?? "")) {
        required.push(EnvAPIKey)
    }
    return required.filter((name) => (values[name] ?? "") === "")
}

export function validate(values: Record<string, string>): void {
    const missingKeys = missing(values)
    if (missingKeys.length === 0) return
    throw new Error(
        `missing required configuration: ${missingKeys.join(", ")}.\n` +
            "Set them as environment variables or in ~/.config/wxbot/config.toml, e.g.:\n" +
            '  export WXBOT_AI_BASE_URL="http://localhost:11434/v1"\n' +
            '  export WXBOT_AI_API_KEY="your-api-key"\n' +
            '  export WXBOT_AI_MODEL="qwen3"',
    )
}

export function apiKeyFor(values: Record<string, string>): string {
    const key = values[EnvAPIKey] ?? ""
    if (key === "" && isLocalBackend(values[EnvBaseURL] ?? "")) {
        return PlaceholderKey
    }
    return key
}
