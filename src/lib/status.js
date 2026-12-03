import chalk from 'chalk'
import { resolveSettings } from './config.js'
import { createClient, isLocalBackend } from './client.js'

const CONFIG_LABEL_WIDTH = 11
const CHECK_LABEL_WIDTH = 24

/** First and last characters of a key, enough to recognize it, not enough to use it. */
export function maskApiKey (key) {
  if (!key) return null
  // Short keys would be almost fully revealed by first-3/last-4.
  if (key.length < 12) return '…'
  return `${key.slice(0, 3)}…${key.slice(-4)}`
}

function elapsedMs (start) {
  return Math.round(performance.now() - start)
}

/**
 * Probes the backend: server reachable (timed), model listed, generation works (timed).
 * A failed server check skips the checks that depend on it.
 */
export async function probeBackend (client, model) {
  const checks = {}

  let modelIds = null
  try {
    const start = performance.now()
    const list = await client.models.list()
    checks.server = { ok: true, ms: elapsedMs(start) }
    modelIds = (list?.data ?? []).map((m) => m.id)
  } catch (err) {
    checks.server = { ok: false, error: err.message }
  }

  if (!checks.server.ok) return checks

  checks.model = modelIds.includes(model)
    ? { ok: true }
    : { ok: false, error: 'not listed by the server' }

  try {
    const start = performance.now()
    await client.chat.completions.create({
      model,
      messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
      max_tokens: 16
    })
    checks.generation = { ok: true, ms: elapsedMs(start) }
  } catch (err) {
    checks.generation = { ok: false, error: err.message }
  }

  return checks
}

function configLine (label, value) {
  return `${chalk.dim(label.padEnd(CONFIG_LABEL_WIDTH))}${value}`
}

function checkLine (label, check) {
  if (!check) return `${chalk.dim('–')} ${label} ${chalk.dim('skipped')}`

  const mark = check.ok ? chalk.green('✓') : chalk.red('✗')
  let line = `${mark} ${label.padEnd(CHECK_LABEL_WIDTH)}`
  if (check.ms !== undefined) line += chalk.dim(`${check.ms}ms`)
  if (!check.ok && check.error) line = `${line.trimEnd()} ${chalk.red(check.error)}`
  return line.trimEnd()
}

export function apiKeyLabel (env = process.env) {
  const key = env.WXBOT_AI_API_KEY
  if (key) return `set (${maskApiKey(key)})`
  if (isLocalBackend(env.WXBOT_AI_BASE_URL)) return 'not set (local backend)'
  return 'not set'
}

/** Origin of a value, e.g. `(env)` or `(file)`, dim so the value stays readable. */
function sourceTag (source) {
  return source ? ` ${chalk.dim(`(${source})`)}` : ''
}

export function renderStatus ({ env = process.env, configFile = null, sources = {}, checks = null } = {}) {
  const tag = (name) => sourceTag(sources[name])
  const lines = [
    configFile && configLine('Config', configFile),
    configLine('Base URL', (env.WXBOT_AI_BASE_URL || chalk.dim('not set')) + tag('WXBOT_AI_BASE_URL')),
    configLine('Model', (env.WXBOT_AI_MODEL || chalk.dim('not set')) + tag('WXBOT_AI_MODEL')),
    configLine('API key', apiKeyLabel(env) + tag('WXBOT_AI_API_KEY'))
  ].filter(Boolean)

  if (checks) {
    lines.push(
      '',
      checkLine('Server reachable', checks.server),
      checkLine('Model available', checks.model),
      checkLine('Generation works', checks.generation)
    )
  }

  return lines.join('\n')
}

/**
 * `wxbot status`: print configuration, probe the backend, and return an exit code.
 * `makeClient` is injectable so the probe can be tested without a live server.
 */
export async function runStatus ({ makeClient, log = console.log, settings = resolveSettings() } = {}) {
  const { env, configFile, configLoaded, sources = {} } = settings
  const make = makeClient ?? (() => createClient(env))
  const needsKey = !isLocalBackend(env.WXBOT_AI_BASE_URL)
  const missing = [
    !env.WXBOT_AI_BASE_URL && 'WXBOT_AI_BASE_URL',
    !env.WXBOT_AI_MODEL && 'WXBOT_AI_MODEL',
    needsKey && !env.WXBOT_AI_API_KEY && 'WXBOT_AI_API_KEY'
  ].filter(Boolean)

  const config = `${configFile} ${chalk.dim(configLoaded ? '(found)' : '(not found)')}`

  if (missing.length > 0) {
    log(renderStatus({ env, configFile: config, sources }))
    log('')
    log(chalk.yellow(`Missing configuration: set ${missing.join(', ')}.`))
    return 1
  }

  const checks = await probeBackend(make(), env.WXBOT_AI_MODEL)
  log(renderStatus({ env, configFile: config, sources, checks }))
  return Object.values(checks).some((check) => !check.ok) ? 1 : 0
}
