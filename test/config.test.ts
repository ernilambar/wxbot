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
    warnings,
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

const keyEnvSample = `
[ai]
base_url = "https://api.example.com/v1"
api_key_env = "PROVIDER_KEY"
model = "file-model"
`

test("api_key_env reads the named variable", () => {
    const file = writeTemp(keyEnvSample)
    try {
        const settings = resolve({ PROVIDER_KEY: "provider-secret" }, file, "")
        assert.equal(settings.values[EnvAPIKey], "provider-secret")
        assert.equal(settings.sources[EnvAPIKey], "env PROVIDER_KEY")
        assert.equal(settings.apiKeyEnv, "PROVIDER_KEY")
        assert.deepEqual(warnings(settings), [])
    } finally {
        rmSync(dirname(file), { recursive: true, force: true })
    }
})

test("api_key_env with an empty variable warns", () => {
    const file = writeTemp(keyEnvSample)
    try {
        for (const env of [{}, { PROVIDER_KEY: "" }]) {
            const settings = resolve(env, file, "")
            assert.equal(settings.values[EnvAPIKey], undefined)
            assert.equal(settings.sources[EnvAPIKey], "env PROVIDER_KEY")
            assert.deepEqual(warnings(settings), [
                `PROVIDER_KEY is not set; export it or change api_key_env in ${file}`,
            ])
        }
    } finally {
        rmSync(dirname(file), { recursive: true, force: true })
    }
})

test("WXBOT_AI_API_KEY overrides api_key_env", () => {
    const file = writeTemp(keyEnvSample)
    try {
        const both = resolve({ [EnvAPIKey]: "override", PROVIDER_KEY: "provider-secret" }, file, "")
        assert.equal(both.values[EnvAPIKey], "override")
        assert.equal(both.sources[EnvAPIKey], SourceEnv)

        const overrideOnly = resolve({ [EnvAPIKey]: "override" }, file, "")
        assert.equal(overrideOnly.values[EnvAPIKey], "override")
        assert.deepEqual(warnings(overrideOnly), [])
    } finally {
        rmSync(dirname(file), { recursive: true, force: true })
    }
})

test("api_key and api_key_env together are rejected", () => {
    const bad = writeTemp('[ai]\napi_key = "inline"\napi_key_env = "PROVIDER_KEY"\n')
    try {
        assert.throws(() => resolve({ PROVIDER_KEY: "x" }, bad, ""), /set api_key or api_key_env, not both/)
    } finally {
        rmSync(dirname(bad), { recursive: true, force: true })
    }
})

test("invalid api_key_env name is rejected", () => {
    for (const name of ["$PROVIDER_KEY", "PROVIDER KEY", " PROVIDER_KEY", "1KEY"]) {
        const bad = writeTemp(`[ai]\napi_key_env = "${name}"\n`)
        try {
            assert.throws(() => load(bad), /api_key_env ".*" is not a variable name/)
        } finally {
            rmSync(dirname(bad), { recursive: true, force: true })
        }
    }
})

test("inline api_key needs no warning", () => {
    const file = writeTemp(sample)
    try {
        assert.deepEqual(warnings(resolve({}, file, "")), [])
    } finally {
        rmSync(dirname(file), { recursive: true, force: true })
    }
})
