import { paint } from "./ansi.ts"

export interface SlashCommand {
    name: string
    aliases: string[]
    description: string
}

/** Every slash command, in the order help and the TUI menu list them. */
export const slashCommands: SlashCommand[] = [
    { name: "/help", aliases: [], description: "show this help" },
    { name: "/clear", aliases: [], description: "start a fresh conversation (keeps your units)" },
    { name: "/units", aliases: [], description: "toggle between metric (°C) and imperial (°F)" },
    { name: "/quit", aliases: ["/exit"], description: "leave wxbot" },
]

/** The command a typed name or alias stands for, or null. */
export function findCommand(typed: string): SlashCommand | null {
    const lowered = typed.toLowerCase()
    return slashCommands.find((command) => command.name === lowered || command.aliases.includes(lowered)) ?? null
}

/**
 * Commands whose name or alias starts with `typed`, each with the spelling that
 * matched: typing "/ex" offers "/exit", not "/quit".
 */
export function matchCommands(typed: string): { label: string; command: SlashCommand }[] {
    const lowered = typed.toLowerCase()
    const matches: { label: string; command: SlashCommand }[] = []
    for (const command of slashCommands) {
        const label = [command.name, ...command.aliases].find((spelling) => spelling.startsWith(lowered))
        if (label !== undefined) matches.push({ label, command })
    }
    return matches
}

export function helpText(color: boolean): string {
    const cyan = (text: string): string => paint(text, { fg: "cyan" }, color)
    const yellow = (text: string): string => paint(text, { fg: "yellow" }, color)
    const rows = slashCommands.map((command) => {
        const names = [command.name, ...command.aliases].join(", ")
        return `  ${cyan(names)}${" ".repeat(Math.max(2, 22 - names.length))}${command.description}`
    })
    return [
        "Commands:",
        ...rows,
        "",
        `Ask about the weather in plain words, e.g. ${cyan("weather in Tokyo")} or ${cyan("will I need an umbrella?")}.`,
        `Type ${yellow("/quit")} or ${yellow("/exit")} to leave.`,
    ].join("\n")
}

export function usageText(version: string, color: boolean): string {
    const bold = (text: string): string => paint(text, { bold: true }, color)
    const dim = (text: string): string => paint(text, { dim: true }, color)
    const cyan = (text: string): string => paint(text, { fg: "cyan" }, color)
    const yellow = (text: string): string => paint(text, { fg: "yellow" }, color)
    return [
        `${bold("wxbot")} ${dim(version)} — AI weather assistant in your terminal`,
        "",
        bold("Usage:"),
        `  ${cyan("wxbot")} status                   check backend configuration and connectivity`,
        `  ${cyan("wxbot")} ${yellow("<prompt>")} [${yellow("-u <units>")}]  start a chat with an initial prompt`,
        `  ${cyan("wxbot")} ${yellow("-p")} ${yellow("<prompt>")} [${yellow("-u <units>")}]  one-shot mode, prints one answer and exits`,
        "",
        bold("Options:"),
        `  ${cyan("-h, --help")}             show this help`,
        `  ${cyan("-v, --version")}          show version`,
        `  ${cyan("-u, --units <units>")}    set units: ${yellow("imperial")} or ${yellow("metric")} (default: config, else metric)`,
        `  ${cyan("-p, --print")}            non-interactive mode, process prompt and exit`,
        "",
        bold("Examples:"),
        `  ${cyan("wxbot")} ${JSON.stringify("weather in Tokyo?")}`,
        `  ${cyan("wxbot")} ${yellow("-p")} ${JSON.stringify("forecast for Tokyo 5 days")}`,
        `  ${cyan("wxbot")} ${yellow("-p")} ${JSON.stringify("Will I need an umbrella this week?")} ${yellow("--units imperial")}`,
        `  ${cyan('echo "weather in Tokyo" | wxbot -p')}`,
        `  ${cyan("wxbot")} status`,
        "",
        bold("Configuration:"),
        `  ${cyan("~/.config/wxbot/config.toml")}  TOML config (${cyan("$WXBOT_CONFIG")} / ${cyan("$XDG_CONFIG_HOME")} override the path)`,
        "",
        bold("Environment:"),
        `  ${cyan("WXBOT_AI_BASE_URL")}  OpenAI-compatible API endpoint`,
        `  ${cyan("WXBOT_AI_API_KEY")}   API key (optional for local backends)`,
        `  ${cyan("WXBOT_AI_MODEL")}     Model name to use`,
        `  ${cyan("WXBOT_TIMEOUT_MS")}   Request timeout in milliseconds`,
        `  ${cyan("WXBOT_MAX_RETRIES")}  Retries for failed requests`,
        "",
        dim("  Environment variables override the config file."),
    ].join("\n")
}
