import assert from "node:assert/strict"
import { test } from "node:test"

import { EnvAPIKey, EnvBaseURL, EnvMaxRetries, EnvModel, EnvTimeoutMS } from "../src/config.ts"
import {
    DefaultMaxRetries,
    DefaultTimeoutMS,
    isLocalBackend,
    maxRetries,
    missing,
    positiveInt,
    timeoutMS,
    validate,
} from "../src/llm.ts"

test("local backend needs no API key", () => {
    assert.doesNotThrow(() =>
        validate({
            [EnvBaseURL]: "http://localhost:11434/v1",
            [EnvModel]: "qwen3",
        }),
    )
})

test("remote backend requires API key", () => {
    assert.throws(
        () =>
            validate({
                [EnvBaseURL]: "https://api.example.com/v1",
                [EnvModel]: "qwen3",
            }),
        (error: unknown) => {
            assert.ok(error instanceof Error)
            assert.match(error.message, new RegExp(EnvAPIKey))
            return true
        },
    )
})

test("missing config hint prefers the config file", () => {
    assert.throws(
        () => validate({}),
        (error: unknown) => {
            assert.ok(error instanceof Error)
            assert.match(error.message, /config\.toml/)
            assert.match(error.message, /api_key\s*=/)
            assert.ok(error.message.indexOf("config.toml") < error.message.indexOf("environment variables"))
            return true
        },
    )
})

test("nothing configured reports base URL", () => {
    assert.throws(
        () => validate({}),
        (error: unknown) => {
            assert.ok(error instanceof Error)
            assert.match(error.message, new RegExp(EnvBaseURL))
            return true
        },
    )
    assert.deepEqual(missing({}), [EnvBaseURL, EnvModel, EnvAPIKey])
})

test("is local backend", () => {
    for (const url of [
        "http://localhost:11434/v1",
        "http://127.0.0.1:1234/v1",
        "http://0.0.0.0:8000/v1",
        "http://[::1]:8080/v1",
    ]) {
        assert.equal(isLocalBackend(url), true, url)
    }
    for (const url of ["", "https://api.example.com/v1", "not a url"]) {
        assert.equal(isLocalBackend(url), false, url)
    }
})

test("positive int fallback", () => {
    const values: Record<string, string> = {
        [EnvTimeoutMS]: "abc",
        [EnvMaxRetries]: "-1",
    }
    assert.equal(timeoutMS(values), DefaultTimeoutMS)
    assert.equal(maxRetries(values), DefaultMaxRetries)
    assert.equal(positiveInt("45000abc", DefaultTimeoutMS), DefaultTimeoutMS)
    assert.equal(maxRetries({ [EnvMaxRetries]: "5x" }), DefaultMaxRetries)
    assert.equal(positiveInt("45000", DefaultTimeoutMS), 45000)
    values[EnvTimeoutMS] = "45000"
    values[EnvMaxRetries] = "5"
    assert.equal(timeoutMS(values), 45000)
    assert.equal(maxRetries(values), 5)
})

test("zero retries disables retries", () => {
    assert.equal(maxRetries({ [EnvMaxRetries]: "0" }), 0)
})

test("missing key is reported under the api_key_env variable", () => {
    const values = { [EnvBaseURL]: "https://api.example.com/v1", [EnvModel]: "qwen3" }
    assert.deepEqual(missing(values, "OPENROUTER_API_KEY"), ["OPENROUTER_API_KEY"])
    assert.throws(
        () => validate(values, "OPENROUTER_API_KEY"),
        (error: unknown) => {
            assert.ok(error instanceof Error)
            assert.match(error.message, /missing required configuration: OPENROUTER_API_KEY\./)
            assert.match(error.message, /api_key_env = "OPENROUTER_API_KEY"/)
            assert.doesNotMatch(error.message, /api_key\s+= "your-api-key"/)
            return true
        },
    )
})
