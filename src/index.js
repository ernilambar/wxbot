#!/usr/bin/env bun
/**
 * Weather AI Assistant — Bun CLI
 *
 * One path for every turn: the model calls weather tools, code renders each
 * tool result as a card, and the model adds short advice around it.
 */

import readline from 'readline'
import { pathToFileURL } from 'url'
import chalk from 'chalk'
import ora from 'ora'
import yargs from 'yargs'

import pkg from '../package.json'
import { validateEnv } from './lib/client.js'
import { resolveSettings } from './lib/config.js'
import { WeatherAssistant } from './lib/assistant.js'
import { runStatus } from './lib/status.js'
import {
  renderCurrent,
  renderForecast,
  renderCurrentCompact,
  renderForecastCompact
} from './lib/render.js'

const HELP = [
  'Commands:',
  `  ${chalk.cyan('/help')}                  show this help`,
  `  ${chalk.cyan('/clear')}                start a fresh conversation (keeps your units)`,
  `  ${chalk.cyan('/units')}                toggle between metric (°C) and imperial (°F)`,
  '',
  `Ask about the weather in plain words, e.g. ${chalk.cyan('weather in Tokyo')} or ${chalk.cyan('will I need an umbrella?')}.`,
  `Type ${chalk.yellow('quit')} or ${chalk.yellow('exit')} to leave.`
].join('\n')

const CLI_HELP = [
  `${chalk.bold('wxbot')} ${chalk.dim(pkg.version || '')} — AI weather assistant in your terminal`,
  '',
  chalk.bold('Usage:'),
  `  ${chalk.cyan('wxbot')} status                   check backend configuration and connectivity`,
  `  ${chalk.cyan('wxbot')} "${chalk.yellow('<prompt>')}" [${chalk.yellow('-u <units>')}]  one-shot mode, prints one answer and exits`,
  '',
  chalk.bold('Options:'),
  `  ${chalk.cyan('-h, --help')}             show this help`,
  `  ${chalk.cyan('-v, --version')}          show version`,
  `  ${chalk.cyan('-u, --units <units>')}    set units: ${chalk.yellow('imperial')} or ${chalk.yellow('metric')} (default: metric)`,
  '',
  chalk.bold('Examples:'),
  `  ${chalk.cyan('wxbot')} "weather in Tokyo?"`,
  `  ${chalk.cyan('wxbot')} "forecast for Tokyo 5 days"`,
  `  ${chalk.cyan('wxbot')} "Will I need an umbrella this week?" ${chalk.yellow('--units imperial')}`,
  `  ${chalk.cyan('wxbot')} status`,
  '',
  chalk.bold('Configuration:'),
  `  ${chalk.cyan('~/.config/wxbot/config.toml')}  TOML config (${chalk.cyan('$WXBOT_CONFIG')} / ${chalk.cyan('$XDG_CONFIG_HOME')} override the path)`,
  '',
  chalk.bold('Environment:'),
  `  ${chalk.cyan('WXBOT_AI_BASE_URL')}  OpenAI-compatible API endpoint`,
  `  ${chalk.cyan('WXBOT_AI_API_KEY')}   API key (optional for local backends)`,
  `  ${chalk.cyan('WXBOT_AI_MODEL')}     Model name to use`,
  `  ${chalk.cyan('WXBOT_TIMEOUT_MS')}   Request timeout in milliseconds`,
  `  ${chalk.cyan('WXBOT_MAX_RETRIES')}  Retries for failed requests`,
  '',
  chalk.dim('  Environment variables override the config file.')
].join('\n')

// Chat labels: distinct colors so turns are easy to scan.
const YOU_LABEL = chalk.bold.cyan('You:')
const ASSISTANT_LABEL = chalk.bold.green('Assistant:')

export function parseArgs (argv) {
  const parsed = yargs(argv)
    .usage('$0 "[prompt]" [options]')
    .option('units', {
      alias: 'u',
      type: 'string',
      choices: ['imperial', 'metric'],
      describe: 'set units: imperial or metric'
    })
    .exitProcess(false)
    .help(false)
    .version(false)
    .fail((msg) => {
      throw new Error(msg)
    })
    .parse()

  const positional = parsed._
  if (positional.length > 1) {
    throw new Error('Prompt must be supplied as a single quoted string.')
  }

  return {
    units: parsed.units ?? undefined,
    prompt: positional[0] ?? ''
  }
}

function show (obj, compact = false) {
  if (obj.forecast) {
    return compact ? renderForecastCompact(obj) : renderForecast(obj)
  }
  return compact ? renderCurrentCompact(obj) : renderCurrent(obj)
}

/**
 * Buffers complete lines while the ora spinner is active and prints them as
 * soon as it stops, so cards never interleave with the spinner or with
 * streamed text.
 *
 * The spinner writes to stderr; streaming deltas and cards go to stdout, and
 * ora hooks stdout while spinning (clear line, write, re-render). Partial
 * streamed text written during a spinner is therefore visually clobbered, so
 * we never write to stdout while the spinner is up: text chunks are queued
 * too, and flushed in order once the spinner is down.
 */
function createPrintQueue (getSpinner) {
  let queue = []
  let flushing = false
  const lastChar = () => {
    for (let i = queue.length - 1; i >= 0; i--) {
      const s = queue[i]
      if (s.length > 0) return s[s.length - 1]
    }
    return null
  }
  const flush = () => {
    if (flushing) return false
    if (queue.length > 0 && !getSpinner()?.isSpinning) {
      flushing = true
      try {
        // Trim trailing newlines (pushBlock ends blocks with one) so the
        // terminator is exactly a single newline, never a blank line.
        const out = queue.join('').replace(/\n+$/, '')
        queue = []
        if (out.length === 0) return false
        process.stdout.write(out + '\n')
        return true
      } finally {
        flushing = false
      }
    }
    return false
  }
  return {
    push (text) {
      queue.push(text)
      flush()
    },
    /** Push a standalone block (e.g. a weather card): own line before and after. */
    pushBlock (text) {
      queue.push((queue.length > 0 && lastChar() !== '\n' ? '\n' : '') + text + '\n')
      flush()
    },
    /** True when queued content would continue mid-line. */
    midLine () {
      return queue.length > 0 && lastChar() !== '\n'
    },
    flush
  }
}

async function oneShot (prompt, units, env) {
  const assistant = new WeatherAssistant({ units, env })

  let spinner = null
  const printQueue = createPrintQueue(() => spinner)

  spinner = ora({ text: 'Thinking…', discardStdin: false }).start()
  if (!process.stdout.isTTY) process.stdout.write('\n')

  assistant.onDelta = (chunk) => {
    // No "Assistant:" label in one-shot mode — the output is the answer.
    printQueue.push(chunk)
  }
  assistant.onToolResult = ({ name, result }) => {
    if (name === 'getCurrentWeather' || name === 'getForecast') {
      printQueue.pushBlock(show(JSON.parse(result)))
    }
  }

  try {
    const reply = await assistant.askStream(prompt)
    spinner.stop()
    spinner = null
    if (!printQueue.flush() && reply) process.stdout.write('\n')
  } catch (err) {
    spinner?.stop()
    spinner = null
    printQueue.flush()
    console.error('Error:', err.message)
    process.exit(1)
  }
}

async function repl (assistant) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  let spinner = null
  const printQueue = createPrintQueue(() => spinner)
  rl.setPrompt(`${YOU_LABEL} `)

  // stdin can hit EOF while a turn is still running (piped input); re-prompting
  // a closed interface throws ERR_USE_AFTER_CLOSE.
  let closed = false
  rl.on('close', () => { closed = true })
  const prompt = () => {
    if (!closed) rl.prompt()
  }

  process.once('SIGINT', () => {
    console.log('\nBye!')
    process.exit(0)
  })

  // Show the prompt before the user types, and re-arm it after each turn.
  // Calling rl.prompt() when a line arrives (as the async iterator yields it)
  // would only render "You: " after the input is already submitted, so it
  // never appears where the user expects it.
  prompt()

  // Use the async iterator rather than rl.question: question() does not
  // re-arm reliably with piped stdin across async gaps, so follow-up
  // piped lines would be silently dropped.
  for await (const line of rl) {
    const trimmed = line.trim()
    if (['quit', 'exit'].includes(trimmed.toLowerCase())) {
      break
    }
    if (!trimmed) {
      prompt()
      continue
    }

    if (trimmed.startsWith('/')) {
      const [cmd] = trimmed.split(/\s+/)
      if (cmd === '/help') {
        console.log(HELP)
        prompt()
        continue
      }
      if (cmd === '/clear') {
        assistant.reset()
        console.log('Conversation cleared.')
        prompt()
        continue
      }
      if (cmd === '/units') {
        assistant.setUnits(assistant.units === 'metric' ? 'imperial' : 'metric')
        console.log(`Units set to ${assistant.units === 'metric' ? 'metric (°C)' : 'imperial (°F)'}.`)
        prompt()
        continue
      }
      console.log(`Unknown command: ${cmd}. Type /help for a list.`)
      prompt()
      continue
    }

    try {
      spinner = ora({ text: 'Thinking…', discardStdin: false }).start()
      // In a TTY the spinner overwrites its line; when piped, put it on its
      // own line so it doesn't append to the prompt.
      if (!process.stdout.isTTY) process.stdout.write('\n')

      let labeled = false
      assistant.onDelta = (chunk) => {
        // Label the assistant's first streamed chunk, then queue everything
        // while the spinner is up; it's flushed in order once the spinner
        // stops. Writing to stdout while ora is spinning causes the
        // spinner's re-render to clobber the partial line.
        // Start on a fresh line when queued content ends mid-line (e.g. a
        // tool card or partial text was already pushed).
        const prefix = labeled ? '' : `${ASSISTANT_LABEL} `
        const gap = labeled ? '' : printQueue.midLine() ? '\n' : ''
        printQueue.push(gap + prefix + chunk)
        labeled = true
      }
      assistant.onToolResult = ({ name, result }) => {
        if (name === 'getCurrentWeather' || name === 'getForecast') {
          printQueue.pushBlock(show(JSON.parse(result), true))
        }
      }
      const reply = await assistant.askStream(trimmed)
      spinner.stop()
      spinner = null
      // The spinner is down, so flush() prints the queued streamed text and
      // any tool-result cards now. If the model produced no streamed text
      // (e.g. only tool cards), close the line so the next prompt starts fresh.
      if (!printQueue.flush() && reply) process.stdout.write('\n')
    } catch (err) {
      spinner?.stop()
      spinner = null
      printQueue.flush()
      console.error(chalk.red(`Error: ${err.message}`))
    }
    prompt()
  }
  rl.close()
}

export async function main () {
  const args = process.argv.slice(2)

  // -v / --version prints the version and exits without needing env vars.
  if (args.includes('-v') || args.includes('--version')) {
    console.log(pkg.version)
    return
  }

  // -h / --help prints usage and exits without needing env vars.
  if (args.includes('-h') || args.includes('--help')) {
    console.log(CLI_HELP)
    return
  }

  let settings
  try {
    settings = resolveSettings()
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exitCode = 1
    return
  }

  // `wxbot status` reports configuration and backend health, then exits.
  if (args[0] === 'status') {
    process.exitCode = await runStatus({ settings })
    return
  }

  let parsed
  try {
    parsed = parseArgs(args)
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exitCode = 1
    return
  }

  const hasPrompt = parsed.prompt.length > 0
  // CLI flag > config file ([units].default) > metric.
  const units = parsed.units ?? settings.units

  try {
    validateEnv(settings.env)
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exitCode = 1
    return
  }

  if (hasPrompt) {
    await oneShot(parsed.prompt, units, settings.env)
    return
  }

  const assistant = new WeatherAssistant({ units, env: settings.env })
  const ready = 'Weather assistant ready. Try "weather in Tokyo?" or "will I need an umbrella this weekend?" — /help for commands, quit to exit.'
  console.log(`${ready}\n`)

  await repl(assistant)
}

// Only run the CLI when executed directly (bun src/index.js),
// not when imported by tests or other modules.
const isDirectRun =
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href

if (isDirectRun) {
  main()
}
