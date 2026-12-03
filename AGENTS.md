# AGENTS.md

## Overview
wxbot is a conversational weather assistant CLI that talks to any OpenAI-compatible backend. Core stack: Go, the OpenAI Go SDK (`github.com/openai/openai-go/v3`), Open-Meteo for weather data, TOML config (`github.com/BurntSushi/toml`), and golangci-lint for linting.

## Setup
```bash
go mod download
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
| Build | `go build -o dist/wxbot ./cmd/wxbot` |
| Test | `go test ./...` |
| Test (race) | `go test -race ./...` |
| Lint | `golangci-lint run` |
| Format | `gofmt -w .` |
| Vet | `go vet ./...` |
| Changelog | `npx @nilambar/flatlog bullet "<Prefix: text>"` |
| Changelog validate | `npx @nilambar/flatlog validate` |
| Run | `go run ./cmd/wxbot` |

## Conventions
- **Layout** — `cmd/wxbot/main.go` is the entry point; packages live in `internal/` (`config`, `llm`, `weather`, `assistant`, `render`, `status`, `cli`).
- **Version** — injected at build time: `-ldflags "-X main.version=0.2.0"`; the default is `dev`.
- **Platforms** — macOS 15+ on Apple Silicon only; releases are built with GoReleaser (`.goreleaser.yml`).
- **Changelog** — `CHANGELOG.md` is managed by `@nilambar/flatlog`, never edited by hand: add entries with `npx @nilambar/flatlog bullet "Added: ..."` (prefixes: `Added:`, `Changed:`, `Fixed:`), keep unreleased work under the `X.X.X - YYYY-MM-DD` header, and promote it with `npx @nilambar/flatlog release <version>`.
- **Linting** — golangci-lint v2; config lives in `.golangci.yml`.

## Quality gate
Run these in order — all must exit 0 before declaring a task complete:
```bash
go mod verify && test -z "$(gofmt -l .)" && go vet ./... && golangci-lint run && go test -race ./... && npx @nilambar/flatlog validate
```
