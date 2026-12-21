// Entry point for the AI weather assistant CLI.
import { readFileSync } from "node:fs"
import { createInterface, type Interface } from "node:readline"
import { runApp } from "tui"

import { AppView, type AppHandle } from "./app.ts"
import { parse, type Args } from "./args.ts"
import { Assistant } from "./assistant.ts"
import { AssistantChat } from "./chat.ts"
import { environment, resolve, warnings, EnvModel, type Settings } from "./config.ts"
import { usageText } from "./help.ts"
import { validate } from "./llm.ts"
import { OpenAIClient } from "./openai.ts"
import { runPrint, runREPL, type LinesInput, type Options, type Output } from "./plain.ts"
import { runStatus } from "./status.ts"
import { wxbotTheme } from "./theme.ts"

const version = process.env.WXBOT_VERSION ?? "dev"

interface TerminalOutput extends Output {
    isTTY?: boolean
}

interface Streams {
    input: { isTTY?: boolean }
    output: TerminalOutput
    error: TerminalOutput
}

function readlineInput(rl: Interface): LinesInput {
    return {
        subscribe(onData, onEnd, onError) {
            const onLine = (line: string): void => {
                onData(`${line}\n`)
            }
            const onClose = (): void => {
                onEnd()
            }
            const onFailure = (error: unknown): void => {
                onError(error)
            }
            rl.on("line", onLine)
            rl.on("close", onClose)
            rl.on("error", onFailure)
            return () => {
                rl.removeListener("line", onLine)
                rl.removeListener("close", onClose)
                rl.removeListener("error", onFailure)
            }
        },
    }
}

function warn(settings: Settings, streams: Streams): void {
    for (const message of warnings(settings)) {
        streams.error.write(`Warning: ${message}\n`)
    }
}

function report(error: unknown, streams: Streams): void {
    const message = error instanceof Error ? error.message : String(error)
    streams.error.write(`Error: ${message}\n`)
}

export async function run(argv: string[], streams: Streams): Promise<number> {
    const output: Output = { write: (text) => streams.output.write(text) }
    const error: Output = { write: (text) => streams.error.write(text) }
    const colorOut = streams.output.isTTY === true && process.env.NO_COLOR === undefined
    if (argv.includes("-v") || argv.includes("--version")) {
        streams.output.write(`${version}\n`)
        return 0
    }
    if (argv.includes("-h") || argv.includes("--help")) {
        streams.output.write(`${usageText(version, colorOut)}\n`)
        return 0
    }

    const env = environment()
    if (argv[0] === "status") {
        let settings: Settings
        try {
            settings = resolve(env, "", "")
        } catch (error) {
            report(error, streams)
            return 1
        }
        warn(settings, streams)
        return runStatus(settings, output, undefined, colorOut)
    }

    let args: Args
    try {
        args = parse(argv)
    } catch (error) {
        report(error, streams)
        return 1
    }

    let settings: Settings
    try {
        settings = resolve(env, "", args.units)
    } catch (error) {
        report(error, streams)
        return 1
    }

    warn(settings, streams)
    try {
        validate(settings.values, settings.apiKeyEnv)
    } catch (error) {
        report(error, streams)
        return 1
    }

    const assistant = new Assistant(
        OpenAIClient.fromValues(settings.values),
        settings.values[EnvModel] ?? "",
        settings.units,
    )
    const options: Options = {
        out: output,
        err: error,
        chat: new AssistantChat(assistant),
        inTTY: streams.input.isTTY === true,
        colorOut,
        colorErr: streams.error.isTTY === true && process.env.NO_COLOR === undefined,
    }

    if (args.print) {
        let prompt = args.prompt
        if (prompt === "" && !options.inTTY) {
            prompt = readFileSync(0, "utf8").trim()
        }
        if (prompt === "") {
            streams.error.write("Error: No prompt provided.\n")
            return 1
        }
        try {
            await runPrint(options, prompt)
        } catch (error) {
            report(error, streams)
            return 1
        }
        return 0
    }

    const chat = options.chat
    const initialPrompt = args.prompt
    if (!options.inTTY) {
        streams.output.write(
            'Weather assistant ready. Try "weather in Tokyo?" or "will I need an umbrella this weekend?" — /help for commands, /quit to exit.\n\n',
        )
        const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false })
        options.input = readlineInput(rl)
        try {
            await runREPL(options, initialPrompt)
        } catch (error) {
            report(error, streams)
            return 1
        } finally {
            rl.close()
        }
        return 0
    }

    let app: AppHandle | null = null
    const view = new AppView({
        chat,
        version,
        redraw: () => app?.redraw(),
        ask: (message, events, signal) => chat.askStream(message, events, signal),
        onQuit: () => app?.stop(),
    })
    app = runApp({ view: view.view, keys: view.keys, theme: wxbotTheme, mouse: true })
    if (initialPrompt !== "") {
        app.type(initialPrompt)
        app.press("enter")
    }
    return 0
}

process.exitCode = await run(process.argv.slice(2), {
    input: process.stdin,
    output: process.stdout,
    error: process.stderr,
})
