import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import chalk from 'chalk'

import {
  maskApiKey,
  probeBackend,
  renderStatus,
  runStatus
} from '../src/lib/status.js'

const ENV = {
  WXBOT_AI_BASE_URL: 'https://api.groq.com/openai/v1',
  WXBOT_AI_MODEL: 'openai/gpt-oss-120b',
  WXBOT_AI_API_KEY: 'gsk_abcdefghijklmnopqrstuvwxyzPTAH'
}

function fakeClient ({ models = [], listError, chatError } = {}) {
  return {
    models: {
      list: async () => {
        if (listError) throw new Error(listError)
        return { data: models.map((id) => ({ id })) }
      }
    },
    chat: {
      completions: {
        create: async () => {
          if (chatError) throw new Error(chatError)
          return { choices: [{ message: { content: 'ok' } }] }
        }
      }
    }
  }
}

describe('maskApiKey', () => {
  test('keeps a recognisable prefix and suffix only', () => {
    assert.equal(maskApiKey('gsk_abcdefghijklmnopqrstuvwxyzPTAH'), 'gsk…PTAH')
  })

  test('hides short keys entirely', () => {
    assert.equal(maskApiKey('short-key'), '…')
  })

  test('nothing to mask', () => {
    assert.equal(maskApiKey(''), null)
    assert.equal(maskApiKey(undefined), null)
  })
})

// Assert on plain text: a CI terminal would otherwise enable chalk colors.
const savedChalkLevel = chalk.level
chalk.level = 0

describe('renderStatus', () => {
  test('prints configuration without checks', () => {
    const out = renderStatus({ env: ENV })
    assert.match(out, /Base URL\s+https:\/\/api\.groq\.com\/openai\/v1/)
    assert.match(out, /Model\s+openai\/gpt-oss-120b/)
    assert.match(out, /API key\s+set \(gsk…PTAH\)/)
  })

  test('tags each value with where it came from', () => {
    const out = renderStatus({
      env: ENV,
      configFile: '/tmp/wxbot/config.toml (found)',
      sources: { WXBOT_AI_BASE_URL: 'env', WXBOT_AI_MODEL: 'file' }
    })
    assert.match(out, /Config\s+\/tmp\/wxbot\/config\.toml \(found\)/)
    assert.match(out, /Base URL\s+https:\/\/api\.groq\.com\/openai\/v1 \(env\)/)
    assert.match(out, /Model\s+openai\/gpt-oss-120b \(file\)/)
    assert.match(out, /API key\s+set \(gsk…PTAH\)/)
    assert.doesNotMatch(out, /set \(gsk…PTAH\) \(/)
  })

  test('marks check results and timings', () => {
    const out = renderStatus({
      env: ENV,
      checks: {
        server: { ok: true, ms: 336 },
        model: { ok: true },
        generation: { ok: false, error: 'boom' }
      }
    })
    assert.match(out, /✓ Server reachable\s+336ms/)
    assert.match(out, /✓ Model available/)
    assert.match(out, /✗ Generation works\s+boom/)
  })

  test('skips checks that never ran', () => {
    const out = renderStatus({ env: ENV, checks: { server: { ok: false, error: 'down' } } })
    assert.match(out, /✗ Server reachable\s+down/)
    assert.match(out, /– Model available skipped/)
    assert.match(out, /– Generation works skipped/)
  })

  test('local backend without a key says so', () => {
    const out = renderStatus({
      env: { WXBOT_AI_BASE_URL: 'http://localhost:11434/v1', WXBOT_AI_MODEL: 'qwen3' }
    })
    assert.match(out, /API key\s+not set \(local backend\)/)
  })
})
after(() => { chalk.level = savedChalkLevel })

describe('probeBackend', () => {
  test('all checks pass', async () => {
    const checks = await probeBackend(
      fakeClient({ models: ['openai/gpt-oss-120b'] }),
      'openai/gpt-oss-120b'
    )
    assert.equal(checks.server.ok, true)
    assert.equal(typeof checks.server.ms, 'number')
    assert.equal(checks.model.ok, true)
    assert.equal(checks.generation.ok, true)
    assert.equal(typeof checks.generation.ms, 'number')
  })

  test('unreachable server skips the dependent checks', async () => {
    const checks = await probeBackend(fakeClient({ listError: 'ECONNREFUSED' }), 'qwen3')
    assert.equal(checks.server.ok, false)
    assert.match(checks.server.error, /ECONNREFUSED/)
    assert.equal(checks.model, undefined)
    assert.equal(checks.generation, undefined)
  })

  test('missing model is reported and generation is still tried', async () => {
    const checks = await probeBackend(fakeClient({ models: ['other'] }), 'qwen3')
    assert.equal(checks.model.ok, false)
    assert.match(checks.model.error, /not listed/)
    assert.equal(checks.generation.ok, true)
  })

  test('generation failure carries the error', async () => {
    const checks = await probeBackend(
      fakeClient({ models: ['qwen3'], chatError: 'model overloaded' }),
      'qwen3'
    )
    assert.equal(checks.generation.ok, false)
    assert.match(checks.generation.error, /model overloaded/)
  })
})

describe('runStatus', () => {
  test('missing configuration exits 1 without probing', async () => {
    const lines = []
    const code = await runStatus({
      makeClient: () => assert.fail('client must not be created'),
      log: (line) => lines.push(line),
      settings: { env: {}, configFile: '/tmp/wxbot/config.toml', configLoaded: false, units: 'metric' }
    })
    assert.equal(code, 1)
    assert.match(lines.join('\n'), /Missing configuration: set .*WXBOT_AI_BASE_URL/)
    assert.match(lines.join('\n'), /Config\s+\/tmp\/wxbot\/config\.toml \(not found\)/)
  })

  test('healthy backend exits 0, failing check exits 1', async () => {
    const settings = { env: ENV, configFile: '/tmp/wxbot/config.toml', configLoaded: true, units: 'metric' }
    const lines = []
    const code = await runStatus({
      makeClient: () => fakeClient({ models: [ENV.WXBOT_AI_MODEL] }),
      log: (line) => lines.push(line),
      settings
    })
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /✓ Generation works/)
    assert.match(lines.join('\n'), /Config\s+\/tmp\/wxbot\/config\.toml/)

    const failing = await runStatus({
      makeClient: () => fakeClient({ listError: 'down' }),
      log: () => {},
      settings
    })
    assert.equal(failing, 1)
  })
})
