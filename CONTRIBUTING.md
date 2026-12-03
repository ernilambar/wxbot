# Contributing

Thanks for helping improve wxbot.

## Setup

Requires [Bun](https://bun.sh) ≥ 1.2 (Node.js ≥ 22.13 also works for running, but the scripts use Bun).

```sh
git clone https://github.com/ernilambar/wxbot.git
cd wxbot
bun install --frozen-lockfile
```

## Commands

| Task   | Command        |
| ------ | -------------- |
| Run    | `bun src/index.js` |
| Test   | `bun test`     |
| Lint   | `bun run lint` |
| Format | `bun run format` |
| Build  | `bun run build` |

## Quality gate

Run these in order before opening a pull request; all must exit 0:

```sh
bun install --frozen-lockfile && bun run lint && bun test
```

CI runs the same lint and test steps on every push and pull request to `main`.

## Manual testing

An OpenAI-compatible backend is required. Locally with Ollama:

```sh
ollama pull qwen3
export WXBOT_AI_BASE_URL="http://localhost:11434/v1"
export WXBOT_AI_API_KEY="not-needed"
export WXBOT_AI_MODEL="qwen3"
bun src/index.js
```

Check your backend setup at any time with `bun src/index.js status`.

## Code guidelines

- ES modules with explicit `.js` extensions; source lives in `src/`, tests in `test/`.
- Reuse existing patterns in `src/lib/` rather than adding a second convention.
- Keep edits surgical: preserve comments, docblocks, and file headers.
- Never hardcode secrets; read configuration from environment variables.
- Add or update tests for behavior you change.

## Commits and pull requests

- Keep commits focused, with a plain imperative subject (e.g. `Add status command`). No conventional-commit prefixes.
- Describe what changed and why in the pull request; link related issues.
- Update `CHANGELOG.md` for user-visible changes.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
