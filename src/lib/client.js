import OpenAI from 'openai'

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_RETRIES = 2

const REQUIRED_ENV = ['WXBOT_AI_BASE_URL', 'WXBOT_AI_API_KEY', 'WXBOT_AI_MODEL']

function positiveInt (value, fallback) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function createClient (env = process.env) {
  return new OpenAI({
    baseURL: env.WXBOT_AI_BASE_URL,
    // Local servers ignore auth, but the SDK still requires a non-empty key.
    apiKey: env.WXBOT_AI_API_KEY || (isLocalBackend(env.WXBOT_AI_BASE_URL) ? 'not-needed' : undefined),
    timeout: positiveInt(env.WXBOT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    maxRetries: positiveInt(env.WXBOT_MAX_RETRIES, DEFAULT_MAX_RETRIES)
  })
}

/** Env vars the model needs that are not set. The key is optional for local backends. */
function missingEnv (env = process.env) {
  // Local OpenAI-compatible servers (Ollama, LM Studio, vLLM) ignore auth.
  const required = isLocalBackend(env.WXBOT_AI_BASE_URL)
    ? REQUIRED_ENV.filter((v) => v !== 'WXBOT_AI_API_KEY')
    : REQUIRED_ENV
  return required.filter((v) => !env[v])
}

/**
 * Local OpenAI-compatible servers (Ollama, LM Studio, vLLM) ignore auth,
 * so the API key is optional when the backend runs on this machine.
 */
export function isLocalBackend (baseUrl = process.env.WXBOT_AI_BASE_URL) {
  if (!baseUrl) return false
  let host
  try {
    host = new URL(baseUrl).hostname
  } catch {
    return false
  }
  return ['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]'].includes(host)
}

export function validateEnv (env = process.env) {
  const missing = missingEnv(env)
  if (missing.length > 0) {
    throw new Error(
      `Missing required configuration: ${missing.join(', ')}.\n` +
        'Set them as environment variables or in ~/.config/wxbot/config.toml, e.g.:\n' +
        '  export WXBOT_AI_BASE_URL="http://localhost:11434/v1"\n' +
        '  export WXBOT_AI_API_KEY="your-api-key"\n' +
        '  export WXBOT_AI_MODEL="qwen3"'
    )
  }
}
