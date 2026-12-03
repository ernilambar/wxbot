package cli

import (
	"fmt"
	"strings"

	"github.com/fatih/color"
)

var (
	bold   = color.New(color.Bold)
	dim    = color.New(color.Faint)
	cyan   = color.New(color.FgCyan)
	yellow = color.New(color.FgYellow)
	red    = color.New(color.FgRed)
)

// Help is the in-REPL command help.
func Help() string {
	return strings.Join([]string{
		"Commands:",
		fmt.Sprintf("  %s                  show this help", cyan.Sprint("/help")),
		fmt.Sprintf("  %s                start a fresh conversation (keeps your units)", cyan.Sprint("/clear")),
		fmt.Sprintf("  %s                toggle between metric (°C) and imperial (°F)", cyan.Sprint("/units")),
		"",
		fmt.Sprintf("Ask about the weather in plain words, e.g. %s or %s.", cyan.Sprint("weather in Tokyo"), cyan.Sprint("will I need an umbrella?")),
		fmt.Sprintf("Type %s or %s to leave.", yellow.Sprint("quit"), yellow.Sprint("exit")),
	}, "\n")
}

// Usage is the `-h` text.
func Usage(version string) string {
	return strings.Join([]string{
		fmt.Sprintf("%s %s — AI weather assistant in your terminal", bold.Sprint("wxbot"), dim.Sprint(version)),
		"",
		bold.Sprint("Usage:"),
		fmt.Sprintf("  %s status                   check backend configuration and connectivity", cyan.Sprint("wxbot")),
		fmt.Sprintf("  %s %q [%s]  start a chat with an initial prompt", cyan.Sprint("wxbot"), yellow.Sprint("<prompt>"), yellow.Sprint("-u <units>")),
		fmt.Sprintf("  %s %s %q [%s]  one-shot mode, prints one answer and exits", cyan.Sprint("wxbot"), yellow.Sprint("-p"), yellow.Sprint("<prompt>"), yellow.Sprint("-u <units>")),
		"",
		bold.Sprint("Options:"),
		fmt.Sprintf("  %s             show this help", cyan.Sprint("-h, --help")),
		fmt.Sprintf("  %s          show version", cyan.Sprint("-v, --version")),
		fmt.Sprintf("  %s    set units: %s or %s (default: config, else metric)", cyan.Sprint("-u, --units <units>"), yellow.Sprint("imperial"), yellow.Sprint("metric")),
		fmt.Sprintf("  %s            non-interactive mode, process prompt and exit", cyan.Sprint("-p, --print")),
		"",
		bold.Sprint("Examples:"),
		fmt.Sprintf("  %s %q", cyan.Sprint("wxbot"), "weather in Tokyo?"),
		fmt.Sprintf("  %s %s %q", cyan.Sprint("wxbot"), yellow.Sprint("-p"), "forecast for Tokyo 5 days"),
		fmt.Sprintf("  %s %s %q %s", cyan.Sprint("wxbot"), yellow.Sprint("-p"), "Will I need an umbrella this week?", yellow.Sprint("--units imperial")),
		fmt.Sprintf("  %s", cyan.Sprint(`echo "weather in Tokyo" | wxbot -p`)),
		fmt.Sprintf("  %s status", cyan.Sprint("wxbot")),
		"",
		bold.Sprint("Configuration:"),
		fmt.Sprintf("  %s  TOML config (%s / %s override the path)", cyan.Sprint("~/.config/wxbot/config.toml"), cyan.Sprint("$WXBOT_CONFIG"), cyan.Sprint("$XDG_CONFIG_HOME")),
		"",
		bold.Sprint("Environment:"),
		fmt.Sprintf("  %s  OpenAI-compatible API endpoint", cyan.Sprint("WXBOT_AI_BASE_URL")),
		fmt.Sprintf("  %s   API key (optional for local backends)", cyan.Sprint("WXBOT_AI_API_KEY")),
		fmt.Sprintf("  %s     Model name to use", cyan.Sprint("WXBOT_AI_MODEL")),
		fmt.Sprintf("  %s   Request timeout in milliseconds", cyan.Sprint("WXBOT_TIMEOUT_MS")),
		fmt.Sprintf("  %s  Retries for failed requests", cyan.Sprint("WXBOT_MAX_RETRIES")),
		"",
		dim.Sprint("  Environment variables override the config file."),
	}, "\n")
}
