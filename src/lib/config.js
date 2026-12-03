/* global Bun */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Config file keys mapped to the environment variable they override.
 * Precedence: CLI flags > environment variables > config file.
 */
const ENV_KEYS = {
  base_url: 'WXBOT_AI_BASE_URL',
  api_key: 'WXBOT_AI_API_KEY',
  model: 'WXBOT_AI_MODEL',
  timeout_ms: 'WXBOT_TIMEOUT_MS',
  max_retries: 'WXBOT_MAX_RETRIES'
}

const UNITS = ['metric', 'imperial']

/** `$WXBOT_CONFIG`, else `$XDG_CONFIG_HOME/wxbot/config.toml`, else `~/.config/wxbot/config.toml`. */
export function configPath (env = process.env) {
  if (env.WXBOT_CONFIG) return env.WXBOT_CONFIG
  const base = env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'wxbot', 'config.toml')
}

/**
 * Parse the TOML config file. Returns null when the file does not exist.
 * A malformed file throws with the path, never silently falls back.
 */
export function loadConfig (file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
    throw err
  }
  try {
    return Bun.TOML.parse(text)
  } catch (err) {
    throw new Error(`Invalid TOML in ${file}: ${err.message}`)
  }
}

function configUnits (config, file) {
  const value = config?.units?.default
  if (value === undefined) return undefined
  if (!UNITS.includes(value)) {
    throw new Error(`Invalid units.default "${value}" in ${file}: expected metric or imperial`)
  }
  return value
}

/**
 * Merge the config file with the environment into the settings the app uses.
 * `env` is the effective environment (only WXBOT_* keys), so callers and the
 * status view can keep treating configuration uniformly.
 */
export function resolveSettings ({ file, env = process.env, units } = {}) {
  const configFile = file ?? configPath(env)
  const config = loadConfig(configFile)
  const ai = config?.ai ?? {}

  const effectiveEnv = {}
  const sources = {}
  for (const [key, name] of Object.entries(ENV_KEYS)) {
    if (env[name]) {
      effectiveEnv[name] = env[name]
      sources[name] = 'env'
    } else if (ai[key] !== undefined) {
      effectiveEnv[name] = String(ai[key])
      sources[name] = 'file'
    }
  }

  const configDefaultUnits = configUnits(config, configFile)
  const unitsSource = units !== undefined ? 'flag' : configDefaultUnits !== undefined ? 'file' : 'default'

  return {
    configFile,
    configLoaded: config !== null,
    env: effectiveEnv,
    sources,
    units: units ?? configDefaultUnits ?? 'metric',
    unitsSource
  }
}
