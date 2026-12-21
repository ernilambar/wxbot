# Changelog

## 0.3.4 - 2026-12-21
- Added: Config key api_key_env to read the API key from a named environment variable
- Changed: Missing-config error now points to config.toml first, with env vars shown as per-run overrides

## 0.3.3 - 2026-12-10
- Fixed: Send the OpenCode session header so status and chat requests are routed
- Fixed: Let wxbot status pass when the backend has no models endpoint

## 0.3.2 - 2026-12-07
- Changed: Show a tool pill while weather loads, tint forecast sparklines and rebalance temperature colors

## 0.3.1 - 2026-12-05
- Changed: Weather cards use a tinted left bar, aligned columns and blank rows around them instead of horizontal rules
- Changed: List similar place names when a location is not found
- Fixed: Ask which place is meant when a name matches places in several countries, instead of picking the first

## 0.3.0 - 2026-12-05
- Added: Full-screen chat with a scrollable transcript, streamed Markdown replies, and Ctrl+C to cancel a reply
- Added: Ctrl+P/Ctrl+N recall earlier prompts in the chat
- Added: Typing / in the chat lists the slash commands to pick from
- Added: /quit and /exit commands
- Changed: Rewritten in TypeScript and compiled to a standalone native binary with scriptc
- Changed: Bare quit and exit are sent as prompts; leave with /quit or /exit

## 0.2.0 - 2026-12-03

- Added: `wxbot status` shows the backend config and checks connectivity
- Added: TOML config file at `~/.config/wxbot/config.toml`, including `[units] default`
- Added: -p/--print flag for one-shot mode, with the prompt read from stdin when none is given
- Changed: The AI backend is now required; every answer goes through the model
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
