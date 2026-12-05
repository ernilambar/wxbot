import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"

import {
    EnvAPIKey,
    EnvBaseURL,
    EnvMaxRetries,
    EnvModel,
    EnvTimeoutMS,
    SourceDefault,
    SourceEnv,
    SourceFile,
    SourceFlag,
    configPath,
    load,
    resolve,
} from "../src/config.ts"
import { Imperial, Metric } from "../src/units.ts"

const sample = `
[ai]
base_url = "http://localhost:11434/v1"
api_key = "file-key"
model = "file-model"
timeout_ms = 45000
max_retries = 5

[units]
default = "imperial"
`

function writeTemp(content: string, name = "config.toml"): string {
    const dir = mkdtempSync(join(tmpdir(), "wxbot-config-"))
    const path = join(dir, name)
    writeFileSync(path, content)
    return path
}

test("path precedence", () => {
    assert.equal(configPath({ WXBOT_CONFIG: "/tmp/custom.toml", XDG_CONFIG_HOME: "/tmp/xdg" }), "/tmp/custom.toml")
    assert.equal(configPath({ XDG_CONFIG_HOME: "/tmp/xdg" }), "/tmp/xdg/wxbot/config.toml")
    assert.equal(configPath({ HOME: "/home/user" }), "/home/user/.config/wxbot/config.toml")
})

test("missing file is not an error", () => {
    const missing = join(tmpdir(), `wxbot-missing-${Date.now()}.toml`)
    assert.equal(load(missing), null)
    const settings = resolve({}, missing, "")
    assert.equal(settings.loaded, false)
    assert.deepEqual(settings.values, {})
})

test("file values fill unset settings", () => {
    const file = writeTemp(sample)
    try {
        const settings = resolve({}, file, "")
        assert.equal(settings.values[EnvBaseURL], "http://localhost:11434/v1")
        assert.equal(settings.values[EnvAPIKey], "file-key")
        assert.equal(settings.values[EnvModel], "file-model")
        assert.equal(settings.values[EnvTimeoutMS], "45000")
        assert.equal(settings.values[EnvMaxRetries], "5")
        assert.equal(settings.units, Imperial)
    } finally {
        rmSync(dirname(file), { recursive: true, force: true })
    }
})

test("environment overrides file", () => {
    const file = writeTemp(sample)
    try {
        const settings = resolve({ [EnvModel]: "env-model", [EnvBaseURL]: "https://api.example.com/v1" }, file, "")
        assert.equal(settings.values[EnvModel], "env-model")
        assert.equal(settings.values[EnvBaseURL], "https://api.example.com/v1")
        assert.equal(settings.values[EnvAPIKey], "file-key")
        assert.equal(settings.sources[EnvBaseURL], SourceEnv)
        assert.equal(settings.sources[EnvAPIKey], SourceFile)
        assert.equal(settings.sources[EnvModel], SourceEnv)
        assert.equal(settings.sources[EnvTimeoutMS], SourceFile)
        assert.equal(settings.sources[EnvMaxRetries], SourceFile)
    } finally {
        rmSync(dirname(file), { recursive: true, force: true })
    }
})

test("units precedence", () => {
    const file = writeTemp(sample)
    try {
        const flagged = resolve({}, file, Metric)
        assert.equal(flagged.units, Metric)
        assert.equal(flagged.unitsSource, SourceFlag)

        const fromFile = resolve({}, file, "")
        assert.equal(fromFile.units, Imperial)
        assert.equal(fromFile.unitsSource, SourceFile)

        const fromDefault = resolve({}, "", "")
        assert.equal(fromDefault.units, Metric)
        assert.equal(fromDefault.unitsSource, SourceDefault)
    } finally {
        rmSync(dirname(file), { recursive: true, force: true })
    }
})

test("malformed TOML names path", () => {
    const bad = writeTemp("[ai\nbase_url = ")
    try {
        assert.throws(
            () => load(bad),
            (error: unknown) => {
                assert.ok(error instanceof Error)
                assert.match(error.message, /TOML/i)
                assert.ok(error.message.includes(bad))
                return true
            },
        )
    } finally {
        rmSync(dirname(bad), { recursive: true, force: true })
    }
})

test("invalid units default is rejected", () => {
    const bad = writeTemp('[units]\ndefault = "fahrenheit"\n')
    try {
        assert.throws(() => resolve({}, bad, ""), /units\.default "fahrenheit"/)
    } finally {
        rmSync(dirname(bad), { recursive: true, force: true })
    }
})

test("units flag overrides invalid default", () => {
    const bad = writeTemp('[units]\ndefault = "fahrenheit"\n')
    try {
        const settings = resolve({}, bad, Imperial)
        assert.equal(settings.units, Imperial)
        assert.equal(settings.unitsSource, SourceFlag)
    } finally {
        rmSync(dirname(bad), { recursive: true, force: true })
    }
})
