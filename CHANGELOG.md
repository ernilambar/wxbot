# Changelog

## 0.2.0 - 2026-12-03

- Added: `wxbot status` reports the configured backend, model and masked API key, then probes the backend
- Added: TOML config file at `~/.config/wxbot/config.toml` (`$WXBOT_CONFIG`/`$XDG_CONFIG_HOME` override the path)
- Added: `[units] default` sets the starting units, overridden by `--units`
- Added: The AI backend is now required, so every answer goes through the model
- Added: -p/--print flag for non-interactive mode, with stdin support
- Changed: Weather data is always shown as a card and the model adds advice only
- Changed: Every lookup is now one or two model round-trips, so plain lookups are slower
- Changed: Remove the zero-LLM direct path, `--ai`, `/now` and `/forecast`
- Changed: Positional prompt now starts an interactive session; use -p for one-shot
- Changed: Rewrite in Go
- Changed: Forecast and tool payload keys are unit-neutral
- Changed: Streaming is visible while the reply arrives
- Changed: macOS 15+ on Apple Silicon is the only supported platform
- Fixed: Forecast dates shown a day early west of UTC

## 0.1.5 - 2026-10-30
- Added: Zero-LLM fast path — `weather in <city>`, `/now`, `/forecast <city>`, plus `--ai auto|always|never`
- Added: Natural phrasing for dates and places — "tomorrow", "in N days", "this weekend", `Paris, Texas`
- Changed: Direct lookups are remembered across turns and fall back to the model when a place can't be found
- Changed: AI credentials are optional at startup; direct lookups work with no backend configured
- Fixed: Re-prompting a closed readline interface crashed piped sessions (`ERR_USE_AFTER_CLOSE`)

## 0.1.4 - 2026-10-30
- Changed: Homebrew is now the primary installation method
- Changed: Update dependencies

## 0.1.3 - 2026-09-11
- Fixed: Duplicated tool name when a backend resends the full name in every streaming delta

## 0.1.2 - 2026-09-10
- Changed: Replace boxen with dynamic dash bars

## 0.1.1 - 2026-09-10
- Changed: Update openai dependency from v4 to v7.13.0

## 0.1.0 - 2026-08-25
- Added: Initial release
