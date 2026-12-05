// Phase 0 config loader: same path and precedence rules as internal/config.
import { existsSync, readFileSync } from "node:fs"
import { parse, type TomlTable, type TomlValue } from "smol-toml"

export type Units = "metric" | "imperial"

export interface Settings {
    baseURL: string
    apiKey: string
    model: string
    units: Units
    configFile: string
}

type Env = Record<string, string | undefined>

function stringField(table: TomlTable, key: string): string {
    const value = table[key]
    return typeof value === "string" ? value : ""
}

export function configPath(env: Env): string {
    if (env.WXBOT_CONFIG) {
        return env.WXBOT_CONFIG
    }
    const base = env.XDG_CONFIG_HOME || `${env.HOME ?? ""}/.config`
    return `${base}/wxbot/config.toml`
}

export function loadSettings(env: Env): Settings {
    const configFile = configPath(env)
    let parsed: TomlTable = {}
    if (existsSync(configFile)) {
        try {
            parsed = parse(readFileSync(configFile, "utf8"))
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            throw new Error(`invalid TOML in ${configFile}: ${message}`)
        }
    }

    const aiValue: TomlValue | undefined = parsed.ai
    const ai: TomlTable =
        typeof aiValue === "object" && aiValue !== null && !Array.isArray(aiValue)
            ? (aiValue as TomlTable)
            : {}
    const unitsValue: TomlValue | undefined = parsed.units
    const unitsSection: TomlTable =
        typeof unitsValue === "object" && unitsValue !== null && !Array.isArray(unitsValue)
            ? (unitsValue as TomlTable)
            : {}

    const baseURL = env.WXBOT_AI_BASE_URL || stringField(ai, "base_url")
    const apiKey = env.WXBOT_AI_API_KEY || stringField(ai, "api_key")
    const model = env.WXBOT_AI_MODEL || stringField(ai, "model")

    const rawUnits = stringField(unitsSection, "default")
    if (rawUnits !== "" && rawUnits !== "metric" && rawUnits !== "imperial") {
        throw new Error(`invalid units.default "${rawUnits}" in ${configFile}: expected metric or imperial`)
    }
    const units: Units = rawUnits === "imperial" ? "imperial" : "metric"

    return { baseURL, apiKey, model, units, configFile }
}
