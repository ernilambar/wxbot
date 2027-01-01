# AGENTS.md

## Overview
wxbot is a conversational weather assistant CLI that talks to any OpenAI-compatible backend. Core stack: TypeScript compiled to a native binary by `scriptc`, the `tui` library for the full-screen chat, a hand-written OpenAI-compatible client (`fetch` + SSE), Open-Meteo for weather data, and TOML config (`smol-toml`).

## Setup
Requires Node.js 24 (Xcode Command Line Tools for native builds).
```bash
git clone https://github.com/ernilambar/wxbot.git
cd wxbot
npm ci
```

Required environment variables:
```bash
export WXBOT_AI_BASE_URL="http://localhost:11434/v1"
export WXBOT_AI_API_KEY="your-api-key"
export WXBOT_AI_MODEL="qwen3"
```

## Commands
| Task | Command |
|---|---|
| Build | `npm run build` |
| Test | `npm test` |
| Typecheck | `npm run typecheck` |
| Coverage | `npm run coverage` |
| Changelog | `npx --yes @nilambar/flatlog@3.3.0 bullet "<Prefix: text>"` |
| Changelog validate | `npx --yes @nilambar/flatlog@3.3.0 validate` |
| Run | `npm run dev` |

## Conventions
- **Layout** — `src/main.ts` is the entry point; modules live in `src/` (`config`, `openai`, `assistant`, `weather`, `render`, `plain`, `status`, `app`), tests in `test/`.
- **Version** — injected at build time: `--define='process.env.WXBOT_VERSION="0.3.0"'`; the default is `dev`.
- **Platforms** — macOS 15+ on Apple Silicon only; the binary is standalone, so Node.js is needed only to build it; releases are built by `scriptc` in `.github/workflows/release.yml`.
- **Native runtime** — no `Intl`/ICU; validate `unknown` JSON before casting; `npm run coverage` must stay clean.
- **Changelog** — `CHANGELOG.md` is managed by `@nilambar/flatlog`, never edited by hand: add entries with `npx --yes @nilambar/flatlog@3.3.0 bullet "Added: ..."` (prefixes: `Added:`, `Changed:`, `Fixed:`), keep unreleased work under the `X.X.X - YYYY-MM-DD` header, and promote it with `npx --yes @nilambar/flatlog@3.3.0 release <version>`.
- **Notices** — `NOTICES.md` lists the licenses bundled into the binary; update it by hand when `tui`, `smol-toml` or `scriptc` versions change.
- **Tests** — add or update tests for behavior you change.

## Gotchas

- Manual testing needs an OpenAI-compatible backend; locally with Ollama: `ollama pull qwen3`, export the variables above, then `npm run dev`. Check the backend setup with `npm run dev -- status`.

## Quality gate
Run these in order — all must exit 0 before declaring a task complete:
```bash
npm ci && npm run typecheck && npm test && npm run coverage && npm run build && npx --yes @nilambar/flatlog@3.3.0 validate
```
