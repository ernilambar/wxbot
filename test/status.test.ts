import assert from "node:assert/strict"
import { test } from "node:test"

import { EnvAPIKey, EnvBaseURL, EnvModel, SourceDefault, type Settings } from "../src/config.ts"
import { BackendError } from "../src/openai.ts"
import { Metric } from "../src/units.ts"
import {
    maskAPIKey,
    probe,
    renderStatus,
    runStatus,
    type Backend,
    type Checks,
    type Output,
} from "../src/status.ts"

const env: Record<string, string> = {
    [EnvBaseURL]: "https://api.groq.com/openai/v1",
    [EnvModel]: "openai/gpt-oss-120b",
    [EnvAPIKey]: "gsk_abcdefghijklmnopqrstuvwxyzPTAH",
}

class BufferOutput implements Output {
    text = ""

    write(value: string): void {
        this.text += value
    }
}

class FakeBackend implements Backend {
    models: string[]
    listError?: Error
    chatError?: Error

    constructor(options: { models?: string[]; listError?: Error; chatError?: Error } = {}) {
        this.models = options.models ?? []
        this.listError = options.listError
        this.chatError = options.chatError
    }

    async listModels(): Promise<string[]> {
        if (this.listError !== undefined) throw this.listError
        return this.models
    }

    async complete(): Promise<void> {
        if (this.chatError !== undefined) throw this.chatError
    }
}

function settings(values: Record<string, string>, loaded = false): Settings {
    return {
        file: "/tmp/wxbot/config.toml",
        loaded,
        values,
        sources: {},
        apiKeyEnv: "",
        units: Metric,
        unitsSource: SourceDefault,
    }
}

test("mask API key", () => {
    assert.equal(maskAPIKey("gsk_abcdefghijklmnopqrstuvwxyzPTAH"), "gsk…PTAH")
    assert.equal(maskAPIKey("short-key"), "…")
    assert.equal(maskAPIKey(""), null)
})

test("render status", () => {
    const out = renderStatus(env, undefined, "", undefined)
    for (const want of [
        "Base URL   https://api.groq.com/openai/v1",
        "Model      openai/gpt-oss-120b",
        "API key    set (gsk…PTAH)",
    ]) {
        assert.ok(out.includes(want), `missing ${want}\n${out}`)
    }
})

test("render source tags", () => {
    const out = renderStatus(
        env,
        { [EnvBaseURL]: "env", [EnvModel]: "file" },
        "/tmp/wxbot/config.toml (found)",
        undefined,
    )
    for (const want of [
        "Config     /tmp/wxbot/config.toml (found)",
        "https://api.groq.com/openai/v1 (env)",
        "openai/gpt-oss-120b (file)",
        "set (gsk…PTAH)",
    ]) {
        assert.ok(out.includes(want), `missing ${want}\n${out}`)
    }
    assert.ok(!out.includes("set (gsk…PTAH) ("))
})

test("render checks", () => {
    const checks: Checks = {
        server: { ok: true, ms: 336 },
        model: { ok: true },
        generation: { ok: false, error: "boom" },
    }
    const out = renderStatus(env, undefined, "", checks)
    for (const want of ["✓ Server reachable", "336ms", "✓ Model available", "✗ Generation works", "boom"]) {
        assert.ok(out.includes(want), `missing ${want}\n${out}`)
    }
})

test("render skipped checks", () => {
    const out = renderStatus(env, undefined, "", { server: { ok: false, error: "down" } })
    for (const want of ["✗ Server reachable", "down", "– Model available skipped", "– Generation works skipped"]) {
        assert.ok(out.includes(want), `missing ${want}\n${out}`)
    }
})

test("render local backend without key", () => {
    const out = renderStatus(
        { [EnvBaseURL]: "http://localhost:11434/v1", [EnvModel]: "qwen3" },
        undefined,
        "",
        undefined,
    )
    assert.ok(out.includes("API key    not set (local backend)"))
})

test("probe all pass", async () => {
    const checks = await probe(new FakeBackend({ models: [env[EnvModel]] }), env[EnvModel])
    assert.equal(checks.server?.ok, true)
    assert.equal(checks.model?.ok, true)
    assert.equal(checks.generation?.ok, true)
})

test("probe unreachable skips dependent checks", async () => {
    const checks = await probe(new FakeBackend({ listError: new Error("ECONNREFUSED") }), "qwen3")
    assert.equal(checks.server?.ok, false)
    assert.match(checks.server?.error ?? "", /ECONNREFUSED/)
    assert.equal(checks.model, undefined)
    assert.equal(checks.generation, undefined)
})

test("probe skips the model check when listing is unsupported", async () => {
    for (const status of [403, 404, 405]) {
        const checks = await probe(new FakeBackend({ listError: new BackendError(status, "") }), "qwen3")
        assert.equal(checks.server?.ok, true, `status ${status}`)
        assert.equal(checks.model, undefined, `status ${status}`)
        assert.equal(checks.generation?.ok, true, `status ${status}`)
    }
})

test("probe still fails on auth and server listing errors", async () => {
    for (const error of [new BackendError(401, "invalid key"), new BackendError(500, "boom"), new Error("down")]) {
        const checks = await probe(new FakeBackend({ listError: error }), "qwen3")
        assert.equal(checks.server?.ok, false, error.message)
        assert.equal(checks.generation, undefined, error.message)
    }
})

test("probe missing model still generates", async () => {
    const checks = await probe(new FakeBackend({ models: ["other"] }), "qwen3")
    assert.equal(checks.model?.ok, false)
    assert.match(checks.model?.error ?? "", /not listed/)
    assert.equal(checks.generation?.ok, true)
})

test("probe generation error", async () => {
    const checks = await probe(
        new FakeBackend({ models: ["qwen3"], chatError: new Error("model overloaded") }),
        "qwen3",
    )
    assert.equal(checks.generation?.ok, false)
    assert.match(checks.generation?.error ?? "", /model overloaded/)
})

test("run missing config", async () => {
    const output = new BufferOutput()
    const code = await runStatus(settings({}), output, () => {
        assert.fail("backend must not be created")
    })
    assert.equal(code, 1)
    assert.match(output.text, /Missing configuration: set /)
    assert.match(output.text, /WXBOT_AI_BASE_URL/)
    assert.match(output.text, /\/tmp\/wxbot\/config\.toml \(not found\)/)
})

test("run passes without a model listing when generation works", async () => {
    const output = new BufferOutput()
    const code = await runStatus(
        settings(env, true),
        output,
        () => new FakeBackend({ listError: new BackendError(404, "not found") }),
    )
    assert.equal(code, 0)
    assert.match(output.text, /– Model available skipped/)
    assert.match(output.text, /✓ Generation works/)
})

test("run fails without a model listing when generation fails", async () => {
    const output = new BufferOutput()
    const code = await runStatus(
        settings(env, true),
        output,
        () => new FakeBackend({ listError: new BackendError(404, ""), chatError: new Error("nope") }),
    )
    assert.equal(code, 1)
    assert.match(output.text, /✗ Generation works/)
})

test("run healthy and failing", async () => {
    const output = new BufferOutput()
    const healthySettings = settings(env, true)
    const code = await runStatus(
        healthySettings,
        output,
        () => new FakeBackend({ models: [env[EnvModel]] }),
    )
    assert.equal(code, 0)
    assert.match(output.text, /✓ Generation works/)
    assert.match(output.text, /\/tmp\/wxbot\/config\.toml \(found\)/)

    const failingOutput = new BufferOutput()
    const failing = await runStatus(
        healthySettings,
        failingOutput,
        () => new FakeBackend({ listError: new Error("down") }),
    )
    assert.equal(failing, 1)
})

test("run missing key names the api_key_env variable", async () => {
    const output = new BufferOutput()
    const values = { [EnvBaseURL]: env[EnvBaseURL], [EnvModel]: env[EnvModel] }
    const code = await runStatus(
        { ...settings(values), apiKeyEnv: "GROQ_API_KEY", sources: { [EnvAPIKey]: "env GROQ_API_KEY" } },
        output,
        () => {
            assert.fail("backend must not be created")
        },
    )
    assert.equal(code, 1)
    assert.match(output.text, /API key\s+not set \(env GROQ_API_KEY\)/)
    assert.match(output.text, /Missing configuration: set GROQ_API_KEY\./)
    assert.doesNotMatch(output.text, /set WXBOT_AI_API_KEY/)
})
