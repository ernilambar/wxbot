import { paint } from "./ansi.ts"

export function helpText(color: boolean): string {
    const cyan = (text: string): string => paint(text, { fg: "cyan" }, color)
    const yellow = (text: string): string => paint(text, { fg: "yellow" }, color)
    return [
        "Commands:",
        `  ${cyan("/help")}                  show this help`,
        `  ${cyan("/clear")}                start a fresh conversation (keeps your units)`,
        `  ${cyan("/units")}                toggle between metric (°C) and imperial (°F)`,
        "",
        `Ask about the weather in plain words, e.g. ${cyan("weather in Tokyo")} or ${cyan("will I need an umbrella?")}.`,
        `Type ${yellow("quit")} or ${yellow("exit")} to leave.`,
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
