import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { configPath, loadConfig, resolveSettings } from '../src/lib/config.js'

const CONFIG = `
[ai]
base_url = "http://localhost:11434/v1"
api_key = "file-key"
model = "file-model"
timeout_ms = 45000
max_retries = 5

[units]
default = "imperial"
`

describe('config file', () => {
  let dir
  let file

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'wxbot-config-'))
    file = join(dir, 'config.toml')
    writeFileSync(file, CONFIG)
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  test('WXBOT_CONFIG wins over XDG_CONFIG_HOME and the home default', () => {
    assert.equal(
      configPath({ WXBOT_CONFIG: '/tmp/custom.toml', XDG_CONFIG_HOME: '/tmp/xdg' }),
      '/tmp/custom.toml'
    )
    assert.equal(
      configPath({ XDG_CONFIG_HOME: '/tmp/xdg' }),
      '/tmp/xdg/wxbot/config.toml'
    )
    assert.match(configPath({}), /[/\\]\.config[/\\]wxbot[/\\]config\.toml$/)
  })

  test('a missing file is not an error', () => {
    assert.equal(loadConfig(join(dir, 'nope.toml')), null)
    const settings = resolveSettings({ file: join(dir, 'nope.toml'), env: {} })
    assert.equal(settings.configLoaded, false)
    assert.deepEqual(settings.env, {})
  })

  test('file values fill in unset settings', () => {
    const { env, units } = resolveSettings({ file, env: {} })
    assert.deepEqual(env, {
      WXBOT_AI_BASE_URL: 'http://localhost:11434/v1',
      WXBOT_AI_API_KEY: 'file-key',
      WXBOT_AI_MODEL: 'file-model',
      WXBOT_TIMEOUT_MS: '45000',
      WXBOT_MAX_RETRIES: '5'
    })
    assert.equal(units, 'imperial')
  })

  test('environment variables override the file', () => {
    const { env, sources } = resolveSettings({
      file,
      env: { WXBOT_AI_MODEL: 'env-model', WXBOT_AI_BASE_URL: 'https://api.example.com/v1' }
    })
    assert.equal(env.WXBOT_AI_MODEL, 'env-model')
    assert.equal(env.WXBOT_AI_BASE_URL, 'https://api.example.com/v1')
    assert.equal(env.WXBOT_AI_API_KEY, 'file-key')
    assert.deepEqual(sources, {
      WXBOT_AI_BASE_URL: 'env',
      WXBOT_AI_API_KEY: 'file',
      WXBOT_AI_MODEL: 'env',
      WXBOT_TIMEOUT_MS: 'file',
      WXBOT_MAX_RETRIES: 'file'
    })
  })

  test('a CLI units choice overrides the file default', () => {
    assert.equal(resolveSettings({ file, env: {}, units: 'metric' }).units, 'metric')
    assert.equal(resolveSettings({ file, env: {} }).units, 'imperial')
    assert.equal(resolveSettings({ env: {} }).units, 'metric')
  })

  test('malformed TOML fails with the file path', () => {
    const bad = join(dir, 'bad.toml')
    writeFileSync(bad, '[ai\nbase_url = ')
    assert.throws(() => loadConfig(bad), (err) => err.message.includes(bad) && /TOML/i.test(err.message))
  })

  test('an invalid units default is rejected', () => {
    const bad = join(dir, 'units.toml')
    writeFileSync(bad, '[units]\ndefault = "fahrenheit"\n')
    assert.throws(() => resolveSettings({ file: bad, env: {} }), /units\.default "fahrenheit"/)
  })
})
