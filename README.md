# wxbot

AI weather assistant in your terminal.

## Features

- Current weather + multi-day forecast via [Open-Meteo](https://open-meteo.com)
- Real-time data via tool calling — never guesses numbers
- Weather data always shown as a card, with short advice from the model
- Conversational memory across turns, streamed replies, sparklines
- Slash commands: `/help`, `/clear`, `/units`

## Install / Upgrade

**Homebrew (macOS, Apple Silicon)** — recommended:

```bash
brew tap ernilambar/tap
brew trust ernilambar/tap
brew install ernilambar/tap/wxbot
```

Upgrade later with `brew upgrade wxbot`.

**Prebuilt binary (macOS, Apple Silicon)** — without Homebrew:

```bash
curl -fL -o wxbot https://github.com/ernilambar/wxbot/releases/latest/download/wxbot-darwin-arm64
sudo xattr -d com.apple.quarantine wxbot 2>/dev/null || true
chmod +x wxbot
sudo mv wxbot /usr/local/bin/
wxbot --version
```

**Other platforms** — build from source (requires [Bun](https://bun.sh) ≥ 1.2):

```bash
git clone https://github.com/ernilambar/wxbot.git
cd wxbot && bun install
bun build --compile --minify ./src/index.js --outfile wxbot
sudo mv wxbot /usr/local/bin/
```

## Configure

An AI backend is required. Put the settings in `~/.config/wxbot/config.toml`
(`$WXBOT_CONFIG` or `$XDG_CONFIG_HOME` change the location):

```toml
[ai]
base_url = "http://localhost:11434/v1"
api_key  = "your-api-key"   # optional for local backends
model    = "qwen3"
# timeout_ms  = 30000
# max_retries = 2

[units]
default = "metric"          # or "imperial"
```

Environment variables override the file, and CLI flags override both:

```sh
export WXBOT_AI_BASE_URL="http://localhost:11434/v1"
export WXBOT_AI_API_KEY="your-api-key"   # optional for local backends
export WXBOT_AI_MODEL="qwen3"
```

A missing file is fine; a malformed one is an error naming the file.

## Usage

```sh
wxbot                                       # REPL
wxbot "weather in Tokyo?"                     # REPL, first turn from the prompt
wxbot status                                  # check backend config and connectivity

wxbot -p "weather in Tokyo?"                  # one-shot: print the answer and exit
wxbot -p "forecast for Tokyo 5 days"
wxbot -p "weather in Tokyo?" --units imperial
echo "weather in Tokyo?" | wxbot -p           # prompt from stdin
```

A positional prompt starts an interactive chat with that prompt as the first
turn; `-p`/`--print` is the only one-shot path. In the REPL, `/clear` resets the
conversation, `/units` toggles metric/imperial, and `quit`/`exit` leaves. Add a
region or country after a comma to pick among same-named places:
`weather in Paris, Texas`.

`wxbot status` prints the configured base URL, model and masked API key, then
probes the backend (server reachable, model available, generation works) and
exits non-zero if any check fails.

## Manual testing

```sh
ollama pull qwen3
export WXBOT_AI_BASE_URL="http://localhost:11434/v1"
export WXBOT_AI_API_KEY="not-needed"
export WXBOT_AI_MODEL="qwen3"
bun src/index.js
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, commands, and the quality gate.

## License

[MIT](LICENSE) © [Nilambar Sharma](https://www.nilambar.net)
