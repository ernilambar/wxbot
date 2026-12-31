# Contributing

Thanks for helping improve wxbot.

## Setup

Requires [Node.js](https://nodejs.org) 24 and, for native builds, macOS on Apple Silicon with the Xcode Command Line Tools.

```sh
git clone https://github.com/ernilambar/wxbot.git
cd wxbot
npm ci
```

## Build from source

```sh
git clone https://github.com/ernilambar/wxbot.git && cd wxbot
npm ci
npm run build    # native binary at dist/wxbot
```

The binary is standalone; Node.js is needed only to build it.

## Commands

| Task      | Command             |
| --------- | ------------------- |
| Run       | `npm run dev`       |
| Test      | `npm test`          |
| Typecheck | `npm run typecheck` |
| Coverage  | `npm run coverage`  |
| Build     | `npm run build`     |

## Quality gate

Run these in order before opening a pull request; all must exit 0:

```sh
npm ci && npm run typecheck && npm test && npm run coverage && npm run build
```

`npm run coverage` fails if any code would run on untyped dynamic slots; validate
parsed JSON before casting it. CI runs the same checks on every push and pull
request to `main`.

## Manual testing

An OpenAI-compatible backend is required. Locally with Ollama:

```sh
ollama pull qwen3
export WXBOT_AI_BASE_URL="http://localhost:11434/v1"
export WXBOT_AI_API_KEY="not-needed"
export WXBOT_AI_MODEL="qwen3"
npm run dev
```

Check your backend setup at any time with `npm run dev -- status`.

## Code guidelines

- `src/main.ts` is the entry point; modules live under `src/`, tests under `test/`.
- Do not use `Intl` or locale-dependent APIs: the native runtime has no ICU.
- Reuse existing patterns rather than adding a second convention.
- Keep edits surgical: preserve comments and doc comments.
- Never hardcode secrets; read configuration from environment variables.
- Add or update tests for behavior you change.

## Commits and pull requests

- Keep commits focused, with a plain imperative subject (e.g. `Add status command`). No conventional-commit prefixes.
- Describe what changed and why in the pull request; link related issues.
- Add a changelog entry for user-visible changes with `npx --yes @nilambar/flatlog@3.3.0 bullet "Added: ..."`.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
