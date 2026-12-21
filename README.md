# wxbot

AI weather assistant in your terminal.

[![Latest release](https://img.shields.io/github/v/release/ernilambar/wxbot?style=flat&logo=github&label=release&color=007ec6)](https://github.com/ernilambar/wxbot/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/ernilambar/wxbot/ci.yml?branch=main&style=flat&logo=github&label=CI)](https://github.com/ernilambar/wxbot/actions/workflows/ci.yml)
[![macOS 15 or later, Apple Silicon](https://img.shields.io/badge/macOS%2015%2B-Apple%20Silicon-007ec6?style=flat&logo=apple)](#install)
[![License](https://img.shields.io/github/license/ernilambar/wxbot?style=flat&label=License&color=007ec6)](LICENSE)

## Features

- Current weather + multi-day forecast via [Open-Meteo](https://open-meteo.com)
- Real-time data via tool calling — never guesses numbers
- Weather data always shown as a card, with short advice from the model
- Full-screen chat: scrollable transcript, streamed Markdown replies, sparklines
- Slash commands: `/help`, `/clear`, `/units`, `/quit`; type `/` to list them

## Install

macOS 15+ on Apple Silicon only.

```bash
brew tap ernilambar/tap
brew trust ernilambar/tap
brew install ernilambar/tap/wxbot
```

Upgrade with `brew upgrade wxbot`. Other options:

### Prebuilt binary

```bash
curl -fL -o wxbot https://github.com/ernilambar/wxbot/releases/latest/download/wxbot-darwin-arm64
sudo xattr -d com.apple.quarantine wxbot 2>/dev/null || true
chmod +x wxbot
sudo mv wxbot /usr/local/bin/
wxbot --version
```

Each release also lists `checksums.txt` (SHA-256) and `NOTICES.md`.

To build the binary yourself, see [Build from source](CONTRIBUTING.md#build-from-source).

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

`WXBOT_AI_BASE_URL`, `WXBOT_AI_API_KEY` and `WXBOT_AI_MODEL` override the file;
CLI flags override both.

To keep the key out of the file, name the environment variable that holds it
instead of `api_key` (setting both is an error):

```toml
[ai]
base_url    = "https://openrouter.ai/api/v1"
api_key_env = "OPENROUTER_API_KEY"
model       = "openai/gpt-oss-120b"
```

`WXBOT_AI_API_KEY` still overrides it. `wxbot status` shows where the key came from.

## Usage

```sh
wxbot                                    # full-screen chat
wxbot "weather in Tokyo?"                # chat, first turn from the prompt
wxbot -p "forecast for Tokyo 5 days"     # one-shot: print the answer and exit
wxbot -p "weather in Tokyo?" -u imperial
echo "weather in Tokyo?" | wxbot -p      # prompt from stdin
wxbot status                             # check backend config and connectivity
```

In the chat, `/clear` resets the conversation, `/units` toggles
metric/imperial, and `/quit` (or `/exit`, or Esc) leaves. Typing `/`
lists the commands: ↑/↓ picks one and Enter runs it. Ctrl+C cancels a reply and
exits when idle; Ctrl+P/Ctrl+N recall earlier prompts. Add a region after a
comma to pick among same-named places: `weather in Paris, Texas`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © [Nilambar Sharma](https://www.nilambar.net). Bundled third-party
software is listed in [NOTICES.md](NOTICES.md).
