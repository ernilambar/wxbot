# Contributing

Thanks for helping improve wxbot.

## Setup

Requires [Go](https://go.dev) ≥ 1.27.

```sh
git clone https://github.com/ernilambar/wxbot.git
cd wxbot
go mod download
```

## Commands

| Task   | Command                            |
| ------ | ---------------------------------- |
| Run    | `go run ./cmd/wxbot`               |
| Test   | `go test ./...`                    |
| Lint   | `golangci-lint run`                 |
| Format | `gofmt -w .`                       |
| Build  | `go build -o dist/wxbot ./cmd/wxbot` |

## Quality gate

Run these in order before opening a pull request; all must exit 0:

```sh
go mod verify && test -z "$(gofmt -l .)" && go vet ./... && golangci-lint run && go test -race ./...
```

CI runs formatting, vet, lint and tests on every push and pull request to `main`.

## Manual testing

An OpenAI-compatible backend is required. Locally with Ollama:

```sh
ollama pull qwen3
export WXBOT_AI_BASE_URL="http://localhost:11434/v1"
export WXBOT_AI_API_KEY="not-needed"
export WXBOT_AI_MODEL="qwen3"
go run ./cmd/wxbot
```

Check your backend setup at any time with `go run ./cmd/wxbot status`.

## Code guidelines

- Standard Go layout: `cmd/wxbot` is the entry point, packages live under `internal/`.
- Reuse existing patterns rather than adding a second convention.
- Keep edits surgical: preserve comments and doc comments.
- Never hardcode secrets; read configuration from environment variables.
- Add or update tests for behavior you change.

## Commits and pull requests

- Keep commits focused, with a plain imperative subject (e.g. `Add status command`). No conventional-commit prefixes.
- Describe what changed and why in the pull request; link related issues.
- Update `CHANGELOG.md` for user-visible changes.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
