# wxbot

AI weather assistant in your terminal.

## Features

- Current weather + multi-day forecast via [Open-Meteo](https://open-meteo.com)
- Real-time data via tool calling — never guesses numbers
- Weather data always shown as a card, with short advice from the model
- Full-screen chat: scrollable transcript, streamed Markdown replies, sparklines
- Slash commands: `/help`, `/clear`, `/units`; Ctrl+C cancels a reply

## Install / Upgrade

wxbot supports macOS 15+ on Apple Silicon only.

**Homebrew** — recommended:

```bash
brew tap ernilambar/tap
brew trust ernilambar/tap
brew install ernilambar/tap/wxbot
```

Upgrade later with `brew upgrade wxbot`.

**Prebuilt binary** — without Homebrew:

```bash
curl -fL -o wxbot https://github.com/ernilambar/wxbot/releases/latest/download/wxbot-darwin-arm64
sudo xattr -d com.apple.quarantine wxbot 2>/dev/null || true
chmod +x wxbot
sudo mv wxbot /usr/local/bin/
wxbot --version
```

**Build from source** (requires [Node.js](https://nodejs.org) 24 and the Xcode Command Line Tools):

```bash
git clone https://github.com/ernilambar/wxbot.git && cd wxbot
npm ci
npm run build    # native binary at dist/wxbot
```

The binary is standalone; Node.js is needed only to build it.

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
wxbot                                         # full-screen chat
wxbot "weather in Tokyo?"                     # chat, first turn from the prompt
wxbot status                                  # check backend config and connectivity

wxbot -p "weather in Tokyo?"                  # one-shot: print the answer and exit
wxbot -p "forecast for Tokyo 5 days"
wxbot -p "weather in Tokyo?" --units imperial
echo "weather in Tokyo?" | wxbot -p           # prompt from stdin
```

A positional prompt starts an interactive chat with that prompt as the first
turn; `-p`/`--print` is the only one-shot path. In the chat, `/clear` resets the
conversation, `/units` toggles metric/imperial, and `quit`/`exit` (or Esc)
leaves. Ctrl+C cancels a reply in progress and exits when idle. The chat uses
the terminal's alternate screen, so it is not left in shell scrollback; when
stdin is not a terminal, wxbot falls back to a plain line-based chat. Add a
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
npm run dev
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, commands, and the quality gate.

## License

[MIT](LICENSE) © [Nilambar Sharma](https://www.nilambar.net). Bundled third-party
software is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
