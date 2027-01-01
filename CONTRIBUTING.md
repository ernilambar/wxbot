# Contributing

Thanks for helping improve wxbot.

See [AGENTS.md](AGENTS.md) for setup, commands, conventions and the quality gate.

## Commits and pull requests

- Keep commits focused, with a plain imperative subject (e.g. `Add status command`). No conventional-commit prefixes.
- Describe what changed and why in the pull request; link related issues.
- Add a changelog entry for user-visible changes — see [AGENTS.md](AGENTS.md#conventions).

## Releasing

Releases are cut by pushing a `v*` tag; `.github/workflows/release.yml` validates the changelog against the tag, builds the binary and publishes the release.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

Report bugs through https://github.com/ernilambar/wxbot/issues.
