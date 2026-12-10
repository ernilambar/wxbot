// Implements `wxbot status`: configuration summary plus a
// backend probe.
import { paint } from "./ansi.ts"
import { EnvAPIKey, EnvBaseURL, EnvModel, type Settings } from "./config.ts"
import { isLocalBackend } from "./llm.ts"
import { BackendError, OpenAIClient } from "./openai.ts"

const CONFIG_LABEL_WIDTH = 11
const CHECK_LABEL_WIDTH = 24

export interface Check {
    ok: boolean
    ms?: number
    error?: string
}

export interface Checks {
    server?: Check
    model?: Check
    generation?: Check
}

export interface Backend {
    listModels(): Promise<string[]>
    complete(model: string): Promise<void>
}

export interface Output {
    write(text: string): unknown
}

export function maskAPIKey(key: string): string | null {
    if (key === "") return null
    if (key.length < 12) return "…"
    return `${key.slice(0, 3)}…${key.slice(key.length - 4)}`
}

export class ClientBackend implements Backend {
    private readonly client: OpenAIClient

    constructor(client: OpenAIClient) {
        this.client = client
    }

    listModels(): Promise<string[]> {
        return this.client.listModels()
    }

    async complete(model: string): Promise<void> {
        await this.client.complete(model, [{ role: "user", content: "Reply with the single word: ok" }], 16)
    }
}

// Providers without a model-listing endpoint (or that hide it) still serve
// chat completions, so those statuses only skip the model check.
function listingUnsupported(error: unknown): boolean {
    return (
        error instanceof BackendError &&
        (error.status === 403 || error.status === 404 || error.status === 405)
    )
}

export async function probe(backend: Backend, model: string): Promise<Checks> {
    const checks: Checks = {}

    const start = Date.now()
    let ids: string[] | null
    try {
        ids = await backend.listModels()
    } catch (error) {
        if (!listingUnsupported(error)) {
            const message = error instanceof Error ? error.message : String(error)
            checks.server = { ok: false, error: message }
            return checks
        }
        ids = null
    }
    checks.server = { ok: true, ms: Date.now() - start }

    if (ids !== null) {
        checks.model = ids.includes(model) ? { ok: true } : { ok: false, error: "not listed by the server" }
    }

    const generationStart = Date.now()
    try {
        await backend.complete(model)
        checks.generation = { ok: true, ms: Date.now() - generationStart }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        checks.generation = { ok: false, error: message }
    }
    return checks
}

function padRight(value: string, width: number): string {
    return value.length >= width ? value : value + " ".repeat(width - value.length)
}

function configLine(label: string, value: string, color: boolean): string {
    return paint(padRight(label, CONFIG_LABEL_WIDTH), { dim: true }, color) + value
}

function checkLine(label: string, check: Check | undefined, color: boolean): string {
    if (check === undefined) {
        return `${paint("–", { dim: true }, color)} ${label} ${paint("skipped", { dim: true }, color)}`
    }
    const mark = check.ok ? paint("✓", { fg: "green" }, color) : paint("✗", { fg: "red" }, color)
    let line = `${mark} ${padRight(label, CHECK_LABEL_WIDTH)}`
    if (check.ms !== undefined && check.ms > 0) {
        line += paint(`${check.ms}ms`, { dim: true }, color)
    }
    if (!check.ok && check.error !== undefined && check.error !== "") {
        line = `${line.trimEnd()} ${paint(check.error, { fg: "red" }, color)}`
    }
    return line.trimEnd()
}

export function apiKeyLabel(values: Record<string, string>): string {
    const key = values[EnvAPIKey] ?? ""
    if (key === "") {
        return isLocalBackend(values[EnvBaseURL] ?? "") ? "not set (local backend)" : "not set"
    }
    const masked = maskAPIKey(key)
    return `set (${masked ?? "…"})`
}

function sourceTag(source: string | undefined, color: boolean): string {
    if (source === undefined || source === "") return ""
    return ` ${paint(`(${source})`, { dim: true }, color)}`
}

export function renderStatus(
    values: Record<string, string>,
    sources: Record<string, string> | undefined,
    configFile: string,
    checks: Checks | undefined,
    color = false,
): string {
    const notSet = paint("not set", { dim: true }, color)
    const baseURL = (values[EnvBaseURL] ?? "") || notSet
    const model = (values[EnvModel] ?? "") || notSet
    const lines: string[] = []
    if (configFile !== "") {
        lines.push(configLine("Config", configFile, color))
    }
    lines.push(
        configLine("Base URL", baseURL + sourceTag(sources?.[EnvBaseURL], color), color),
        configLine("Model", model + sourceTag(sources?.[EnvModel], color), color),
        configLine("API key", apiKeyLabel(values) + sourceTag(sources?.[EnvAPIKey], color), color),
    )
    if (checks !== undefined) {
        lines.push(
            "",
            checkLine("Server reachable", checks.server, color),
            checkLine("Model available", checks.model, color),
            checkLine("Generation works", checks.generation, color),
        )
    }
    return lines.join("\n")
}

export async function runStatus(
    settings: Settings,
    output: Output,
    makeBackend?: () => Backend,
    color = false,
): Promise<number> {
    const values = settings.values
    const needsKey = !isLocalBackend(values[EnvBaseURL] ?? "")
    const missing: string[] = []
    if ((values[EnvBaseURL] ?? "") === "") missing.push(EnvBaseURL)
    if ((values[EnvModel] ?? "") === "") missing.push(EnvModel)
    if (needsKey && (values[EnvAPIKey] ?? "") === "") missing.push(EnvAPIKey)

    const found = settings.loaded ? paint("(found)", { dim: true }, color) : paint("(not found)", { dim: true }, color)
    const configFile = `${settings.file} ${found}`

    if (missing.length > 0) {
        output.write(`${renderStatus(values, settings.sources, configFile, undefined, color)}\n`)
        output.write("\n")
        output.write(`${paint(`Missing configuration: set ${missing.join(", ")}.`, { fg: "yellow" }, color)}\n`)
        return 1
    }

    const backend = makeBackend?.() ?? new ClientBackend(OpenAIClient.fromValues(values))
    const checks = await probe(backend, values[EnvModel])
    output.write(`${renderStatus(values, settings.sources, configFile, checks, color)}\n`)

    if (checks.server?.ok !== true || checks.model?.ok === false || checks.generation?.ok !== true) {
        return 1
    }
    return 0
}
