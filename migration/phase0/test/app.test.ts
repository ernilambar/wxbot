import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { createTestApp } from "tui"

import { createSpike } from "../src/app.ts"
import { loadSettings } from "../src/config.ts"

test("config resolves file values and units", () => {
    const dir = mkdtempSync(join(tmpdir(), "wxbot-phase0-"))
    try {
        const file = join(dir, "config.toml")
        writeFileSync(
            file,
            '[ai]\nbase_url = "http://localhost:11434/v1"\napi_key = "secret"\nmodel = "qwen3"\n\n[units]\ndefault = "imperial"\n',
        )
        const settings = loadSettings({ WXBOT_CONFIG: file })
        assert.equal(settings.baseURL, "http://localhost:11434/v1")
        assert.equal(settings.model, "qwen3")
        assert.equal(settings.units, "imperial")
        assert.equal(settings.configFile, file)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test("environment overrides config file", () => {
    const dir = mkdtempSync(join(tmpdir(), "wxbot-phase0-"))
    try {
        const file = join(dir, "config.toml")
        writeFileSync(file, '[ai]\nbase_url = "http://file/v1"\nmodel = "file-model"\n')
        const settings = loadSettings({
            WXBOT_CONFIG: file,
            WXBOT_AI_BASE_URL: "http://env/v1",
            WXBOT_AI_MODEL: "env-model",
        })
        assert.equal(settings.baseURL, "http://env/v1")
        assert.equal(settings.model, "env-model")
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test("invalid units and malformed TOML throw", () => {
    const dir = mkdtempSync(join(tmpdir(), "wxbot-phase0-"))
    try {
        const unitsFile = join(dir, "units.toml")
        writeFileSync(unitsFile, '[units]\ndefault = "kelvin"\n')
        assert.throws(() => loadSettings({ WXBOT_CONFIG: unitsFile }), /invalid units\.default/)

        const broken = join(dir, "broken.toml")
        writeFileSync(broken, "[ai\n")
        assert.throws(() => loadSettings({ WXBOT_CONFIG: broken }), /invalid TOML/)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test("missing config falls back to empty settings", () => {
    const settings = loadSettings({ WXBOT_CONFIG: "/nonexistent/wxbot/config.toml" })
    assert.equal(settings.baseURL, "")
    assert.equal(settings.units, "metric")
})

async function tick(ms = 10): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, ms)
    return promise
}

test("TUI streams a mock reply and renders the card", async () => {
    let settle = (): void => {}
    const spike = createSpike({ onUpdate: () => settle() })
    const app = createTestApp({
        columns: 100,
        rows: 30,
        view: spike.view,
        keys: (key) => spike.handleKey(key),
    })
    settle = () => {
        app.frame.redraw()
        app.settle()
    }

    assert.match(app.screen().join("\n"), /wxbot phase 0/)
    app.type("weather in Tokyo")
    app.press("enter")
    await tick()
    await spike.whenIdle()
    app.settle()

    const screen = app.screen().join("\n")
    assert.match(screen, /Tokyo/)
    assert.match(screen, /22°C/)
    assert.match(screen, /umbrella/)
})

test("live mode consumes a chunked SSE response", async () => {
    const server = createServer((request, response) => {
        if (request.method !== "POST" || !request.url?.endsWith("/chat/completions")) {
            response.writeHead(404).end()
            return
        }
        response.writeHead(200, { "content-type": "text/event-stream" })
        response.write('data: {"choices":[{"delta":{"content":"Live "}}]}\n\n')
        setTimeout(() => {
            response.write('data: {"choices":[{"delta":{"content":"stream works."}}]}\n\n')
            response.end("data: [DONE]\n\n")
        }, 20)
    })
    const listening = Promise.withResolvers<void>()
    server.listen(0, "127.0.0.1", listening.resolve)
    await listening.promise
    try {
        const address = server.address()
        if (address === null || typeof address === "string") {
            throw new Error("test server did not bind a TCP port")
        }
        let settle = (): void => {}
        const spike = createSpike({
            live: {
                baseURL: `http://127.0.0.1:${(address as AddressInfo).port}/v1`,
                apiKey: "",
                model: "mock",
                units: "metric",
                configFile: "",
            },
            onUpdate: () => settle(),
        })
        const app = createTestApp({
            columns: 100,
            rows: 30,
            view: spike.view,
            keys: (key) => spike.handleKey(key),
        })
        settle = () => {
            app.frame.redraw()
            app.settle()
        }

        app.type("hello")
        app.press("enter")
        await tick()
        await spike.whenIdle()
        app.settle()

        assert.match(app.screen().join("\n"), /Live stream works\./)
    } finally {
        const closed = Promise.withResolvers<void>()
        server.close(() => closed.resolve())
        await closed.promise
    }
})

test("ctrl+c cancels an active turn", async () => {
    let settle = (): void => {}
    const spike = createSpike({ onUpdate: () => settle() })
    const app = createTestApp({
        columns: 100,
        rows: 30,
        view: spike.view,
        keys: (key) => spike.handleKey(key),
    })
    settle = () => {
        app.frame.redraw()
        app.settle()
    }

    app.type("weather in Tokyo")
    app.press("enter")
    await tick()
    app.press("ctrl+c")
    await spike.whenIdle()
    app.settle()

    assert.match(app.screen().join("\n"), /Turn cancelled/)
})
