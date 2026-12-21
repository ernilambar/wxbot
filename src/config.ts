// Resolves wxbot settings from the TOML config file and the
// environment. Precedence: CLI flag > environment variable > config file >
// default.
import { readFileSync } from "node:fs"
import { homedir } from "node:os"

import { parse, type TomlTable } from "smol-toml"

import { Imperial, Metric, type Units } from "./units.ts"

export const EnvBaseURL = "WXBOT_AI_BASE_URL"
export const EnvAPIKey = "WXBOT_AI_API_KEY"
export const EnvModel = "WXBOT_AI_MODEL"
export const EnvTimeoutMS = "WXBOT_TIMEOUT_MS"
export const EnvMaxRetries = "WXBOT_MAX_RETRIES"

export type Source = "env" | "file" | "flag" | "default"
export const SourceEnv: Source = "env"
export const SourceFile: Source = "file"
export const SourceFlag: Source = "flag"
export const SourceDefault: Source = "default"

const ENV_KEYS = [EnvBaseURL, EnvAPIKey, EnvModel, EnvTimeoutMS, EnvMaxRetries]

export type Env = Record<string, string | undefined>

export interface AISettings {
    base_url: string
    api_key: string
    api_key_env: string
    model: string
    timeout_ms: number | null
    max_retries: number | null
}

export interface ConfigFile {
    ai: AISettings
    units: { default: string }
}

export interface Settings {
    file: string
    loaded: boolean
    values: Record<string, string>
    sources: Record<string, string>
    /** Variable named by `api_key_env`, or "" when the file sets none. */
    apiKeyEnv: string
    units: Units
    unitsSource: Source
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

function stringField(table: TomlTable, key: string): string {
    const value = table[key]
    return typeof value === "string" ? value : ""
}

function intField(table: TomlTable, key: string, path: string): number | null {
    const value = table[key]
    if (value === undefined) return null
    if (typeof value !== "number" || !Number.isInteger(value)) {
        throw new Error(`invalid TOML in ${path}: ${key} must be an integer`)
    }
    return value
}

export function configPath(env: Env): string {
    if (env.WXBOT_CONFIG) {
        return env.WXBOT_CONFIG
    }
    const home = env.HOME || homedir()
    const base = env.XDG_CONFIG_HOME || `${home}/.config`
    return `${base}/wxbot/config.toml`
}

export function load(path: string): ConfigFile | null {
    let raw: string
    try {
        raw = readFileSync(path, "utf8")
    } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
            return null
        }
        throw error
    }

    let parsed: TomlTable
    try {
        parsed = parse(raw)
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`invalid TOML in ${path}: ${message}`)
    }

    const aiValue = parsed.ai
    const ai: TomlTable =
        typeof aiValue === "object" && aiValue !== null && !Array.isArray(aiValue)
            ? (aiValue as TomlTable)
            : {}
    const unitsValue = parsed.units
    const unitsSection: TomlTable =
        typeof unitsValue === "object" && unitsValue !== null && !Array.isArray(unitsValue)
            ? (unitsValue as TomlTable)
            : {}

    const apiKey = stringField(ai, "api_key")
    const apiKeyEnv = stringField(ai, "api_key_env")
    if (apiKey !== "" && apiKeyEnv !== "") {
        throw new Error(`invalid config in ${path}: set api_key or api_key_env, not both`)
    }
    if (apiKeyEnv !== "" && !ENV_NAME.test(apiKeyEnv)) {
        throw new Error(`invalid config in ${path}: api_key_env "${apiKeyEnv}" is not a variable name`)
    }

    return {
        ai: {
            base_url: stringField(ai, "base_url"),
            api_key: apiKey,
            api_key_env: apiKeyEnv,
            model: stringField(ai, "model"),
            timeout_ms: intField(ai, "timeout_ms", path),
            max_retries: intField(ai, "max_retries", path),
        },
        units: { default: stringField(unitsSection, "default") },
    }
}

function fileValues(cfg: ConfigFile | null): Record<string, string> {
    if (cfg === null) return {}
    const values: Record<string, string> = {}
    const pairs: [string, string | number | null][] = [
        [EnvBaseURL, cfg.ai.base_url],
        [EnvAPIKey, cfg.ai.api_key],
        [EnvModel, cfg.ai.model],
        [EnvTimeoutMS, cfg.ai.timeout_ms],
        [EnvMaxRetries, cfg.ai.max_retries],
    ]
    for (const [key, value] of pairs) {
        if (value !== null && value !== "") {
            values[key] = String(value)
        }
    }
    return values
}

export function resolve(env: Env, file = "", unitsFlag = ""): Settings {
    const configFile = file || configPath(env)
    const cfg = load(configFile)
    const fromFile = fileValues(cfg)
    const apiKeyEnv = cfg?.ai.api_key_env ?? ""

    const values: Record<string, string> = {}
    const sources: Record<string, string> = {}
    for (const key of ENV_KEYS) {
        const fromEnv = env[key]
        if (fromEnv !== undefined && fromEnv !== "") {
            values[key] = fromEnv
            sources[key] = SourceEnv
        } else if (key === EnvAPIKey && apiKeyEnv !== "") {
            const referenced = env[apiKeyEnv] ?? ""
            if (referenced !== "") {
                values[key] = referenced
            }
            sources[key] = `env ${apiKeyEnv}`
        } else if (fromFile[key] !== undefined) {
            values[key] = fromFile[key]
            sources[key] = SourceFile
        }
    }

    const fileUnits = cfg?.units.default ?? ""
    let unitsSource: Source = SourceDefault
    if (unitsFlag !== "") {
        unitsSource = SourceFlag
    } else if (fileUnits !== "") {
        unitsSource = SourceFile
    }

    const units = unitsFlag || fileUnits || Metric
    if (units !== Metric && units !== Imperial) {
        throw new Error(`invalid units.default "${fileUnits}" in ${configFile}: expected metric or imperial`)
    }

    return {
        file: configFile,
        loaded: cfg !== null,
        values,
        sources,
        apiKeyEnv,
        units,
        unitsSource,
    }
}

/** Problems worth reporting on every run, without failing it. */
export function warnings(settings: Settings): string[] {
    if (settings.apiKeyEnv === "" || (settings.values[EnvAPIKey] ?? "") !== "") return []
    return [`${settings.apiKeyEnv} is not set; export it or change api_key_env in ${settings.file}`]
}

export function environment(): Env {
    const env: Env = {}
    for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined) {
            env[key] = value
        }
    }
    return env
}
