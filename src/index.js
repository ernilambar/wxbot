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
  `  ${chalk.cyan('wxbot')} "${chalk.yellow('<prompt>')}" [${chalk.yellow('-u <units>')}]  start a chat with an initial prompt`,
  `  ${chalk.cyan('wxbot')} ${chalk.yellow('-p')} "${chalk.yellow('<prompt>')}" [${chalk.yellow('-u <units>')}]  one-shot mode, prints one answer and exits`,
  '',
  chalk.bold('Options:'),
  `  ${chalk.cyan('-h, --help')}             show this help`,
  `  ${chalk.cyan('-v, --version')}          show version`,
  `  ${chalk.cyan('-u, --units <units>')}    set units: ${chalk.yellow('imperial')} or ${chalk.yellow('metric')} (default: metric)`,
  `  ${chalk.cyan('-p, --print')}            non-interactive mode, process prompt and exit`,
  '',
  chalk.bold('Examples:'),
  `  ${chalk.cyan('wxbot')} "weather in Tokyo?"`,
  `  ${chalk.cyan('wxbot')} -p "forecast for Tokyo 5 days"`,
  `  ${chalk.cyan('wxbot')} -p "Will I need an umbrella this week?" ${chalk.yellow('--units imperial')}`,
  `  ${chalk.cyan('echo "weather in Tokyo" | wxbot -p')}`,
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
    .option('print', {
      alias: 'p',
      type: 'boolean',
      default: false,
      describe: 'non-interactive mode: process prompt and exit'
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
    prompt: positional[0] ?? '',
    print: parsed.print
  }
}

function show (obj, compact = false) {
  if (obj.forecast) {
    return compact ? renderForecastCompact(obj) : renderForecast(obj)
  }
  return compact ? renderCurrentCompact(obj) : renderCurrent(obj)
}

/**
 * Buffers streamed text and cards while the ora spinner is active, so cards
 * never interleave with the spinner or with streamed text.
 *
 * The spinner writes to stderr and hooks stdout while spinning (clear line,
 * write, re-render): writing to stdout then clobbers the partial line, so
 * text chunks are queued too and flushed in order once the spinner is down.
 * Without a spinning spinner (piped output: ora reports isSpinning false)
 * there is nothing to clobber, so text streams straight through and only
 * blocks are kept whole.
 */
function createPrintQueue (getSpinner) {
  let queue = []
  let flushing = false
  const spinning = () => getSpinner()?.isSpinning === true
  const lastChar = () => {
    for (let i = queue.length - 1; i >= 0; i--) {
      const s = queue[i]
      if (s.length > 0) return s[s.length - 1]
    }
    return null
  }
  let lastWritten = null
  const write = (text) => {
    process.stdout.write(text)
    if (text.length > 0) lastWritten = text[text.length - 1]
  }
  const endsMidLine = () =>
    queue.length > 0 ? lastChar() !== '\n' : lastWritten !== null && lastWritten !== '\n'
  const flush = () => {
    if (flushing) return false
    if (queue.length > 0 && !spinning()) {
      flushing = true
      try {
        // Trim trailing newlines (pushBlock ends blocks with one) so the
        // terminator is exactly a single newline, never a blank line.
        const out = queue.join('').replace(/\n+$/, '')
        queue = []
        if (out.length === 0) return false
        write(out + '\n')
        return true
      } finally {
        flushing = false
      }
    }
    return false
  }
  return {
    push (text) {
      if (spinning()) {
        queue.push(text)
        return
      }
      // Nothing to clobber: write in place, after any buffered content.
      if (queue.length > 0) flush()
      write(text)
    },
    /** Push a standalone block (e.g. a weather card): own line before and after. */
    pushBlock (text) {
      queue.push((endsMidLine() ? '\n' : '') + text + '\n')
      flush()
    },
    /** True when the last written content continues mid-line. */
    midLine: endsMidLine,
    flush
  }
}

async function oneShot (prompt, units, env) {
  const assistant = new WeatherAssistant({ units, env })

  // No spinner in one-shot mode: the queue streams text straight through
  // (nothing to clobber), keeping cards on their own line.
  const printQueue = createPrintQueue(() => null)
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
    await assistant.askStream(prompt)
    if (printQueue.midLine()) process.stdout.write('\n')
  } catch (err) {
    if (printQueue.midLine()) process.stdout.write('\n')
    console.error('Error:', err.message)
    process.exit(1)
  }
}

async function readStdin () {
  if (process.stdin.isTTY) return ''

  let text = ''
  for await (const chunk of process.stdin) text += chunk
  return text.trim()
}

async function repl (assistant, initialPrompt = '') {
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

  const runTurn = async (text) => {
    try {
      spinner = ora({ text: 'Thinking…', discardStdin: false }).start()
      // In a TTY the spinner overwrites its line; when piped, put it on its
      // own line so it doesn't append to the prompt.
      if (!process.stdout.isTTY) process.stdout.write('\n')

      let labeled = false
      assistant.onDelta = (chunk) => {
        // Label the assistant's first streamed chunk. While the spinner is
        // up the queue buffers everything and flushes it in order once the
        // spinner stops; without one (piped output) text streams straight
        // through. Start on a fresh line when the previous content ended
        // mid-line (e.g. a tool card or partial text).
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
      await assistant.askStream(text)
      spinner.stop()
      spinner = null
      // The spinner is down, so flush() prints any queued streamed text and
      // tool-result cards now. If the turn ended mid-line (streamed text
      // without a trailing newline, or only tool cards), close the line so
      // the next prompt starts fresh.
      printQueue.flush()
      if (printQueue.midLine()) process.stdout.write('\n')
    } catch (err) {
      spinner?.stop()
      spinner = null
      printQueue.flush()
      console.error(chalk.red(`Error: ${err.message}`))
    }
  }

  // An initial prompt is always sent to the model, never treated as a
  // slash command; commands only apply to typed REPL input.
  if (initialPrompt) {
    console.log(`${YOU_LABEL} ${initialPrompt}`)
    await runTurn(initialPrompt)
  }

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

    await runTurn(trimmed)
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

  // CLI flag > config file ([units].default) > metric.
  const units = parsed.units ?? settings.units

  try {
    validateEnv(settings.env)
  } catch (err) {
    console.error(`Error: ${err.message}`)
    process.exitCode = 1
    return
  }

  if (parsed.print) {
    const stdin = await readStdin()
    const prompt = [parsed.prompt, stdin].filter(Boolean).join('\n\n')
    if (!prompt) {
      console.error('Error: No prompt provided.')
      process.exitCode = 1
      return
    }
    await oneShot(prompt, units, settings.env)
    return
  }

  const assistant = new WeatherAssistant({ units, env: settings.env })
  const ready = 'Weather assistant ready. Try "weather in Tokyo?" or "will I need an umbrella this weekend?" — /help for commands, quit to exit.'
  console.log(`${ready}\n`)

  await repl(assistant, parsed.prompt)
}

// Only run the CLI when executed directly (bun src/index.js),
// not when imported by tests or other modules.
const isDirectRun =
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href

if (isDirectRun) {
  main()
}
