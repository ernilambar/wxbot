// Resolves the OpenAI-compatible backend settings.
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

// apiKeyEnv is the variable named by api_key_env: when set, a missing key is
// reported under that name instead of WXBOT_AI_API_KEY.
export function missing(values: Record<string, string>, apiKeyEnv = ""): string[] {
    const required = [EnvBaseURL, EnvModel]
    if (!isLocalBackend(values[EnvBaseURL] ?? "")) {
        required.push(EnvAPIKey)
    }
    return required
        .filter((name) => (values[name] ?? "") === "")
        .map((name) => (name === EnvAPIKey && apiKeyEnv !== "" ? apiKeyEnv : name))
}

export function validate(values: Record<string, string>, apiKeyEnv = ""): void {
    const missingKeys = missing(values, apiKeyEnv)
    if (missingKeys.length === 0) return
    throw new Error(
        `missing required configuration: ${missingKeys.join(", ")}.\n` +
            "Add them to ~/.config/wxbot/config.toml (or $WXBOT_CONFIG):\n" +
            "  [ai]\n" +
            '  base_url = "http://localhost:11434/v1"\n' +
            (apiKeyEnv !== ""
                ? `  api_key_env = "${apiKeyEnv}" # export ${apiKeyEnv} with your key\n`
                : '  api_key  = "your-api-key" # optional for local backends\n') +
            '  model    = "qwen3"\n' +
            "Or override for one run with environment variables:\n" +
            "  WXBOT_AI_BASE_URL=\"http://localhost:11434/v1\" \\\n" +
            "  WXBOT_AI_API_KEY=\"your-api-key\" \\\n" +
            "  WXBOT_AI_MODEL=\"qwen3\" wxbot",
    )
}

export function apiKeyFor(values: Record<string, string>): string {
    const key = values[EnvAPIKey] ?? ""
    if (key === "" && isLocalBackend(values[EnvBaseURL] ?? "")) {
        return PlaceholderKey
    }
    return key
}
