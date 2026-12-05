# Phase 0 spike — tui + scriptc

Scope: prove the migration toolchain, not build the app. This directory is a
throwaway harness that exercises the exact stack the port will use.

See `~/Downloads/migration-plan.md` for the full plan.

## What this proves

- `tui` components compile to a native executable with `scriptc`.
- A custom weather card, emoji/wide text, a scrollable transcript, and a
  controlled `Input` render through `tui`.
- Native `fetch` consumes a chunked SSE completion stream.
- The wxbot config shape parses natively with `smol-toml`.
- Unit-level and UI-level tests run under Node with `node:test` and
  `createTestApp`.
- The compiled binary runs without Node.

## Commands

```sh
cd migration/phase0
npm ci
npm run typecheck
npm test
npm run coverage
npm run build
./dist/wxbot-spike --selftest

# Interactive mock (no network):
node src/main.ts

# Interactive live backend:
WXBOT_SPIKE_MODE=live \
WXBOT_AI_BASE_URL="http://localhost:11434/v1" \
WXBOT_AI_MODEL="qwen3" \
node src/main.ts
```

`scriptc` has a postinstall native download. npm 11 requires an explicit
allowlist; `package.json` carries `allowScripts: { "scriptc@0.5.0": true }` so
`npm ci` works unattended.

## Results (2026-12-05, macOS 27 arm64)

Toolchain: Node 24.22.2, npm 11.19.1, clang 21, tui 0.2.0, scriptc 0.5.0,
smol-toml 1.9.1.

| Check | Result |
|---|---|
| `tsc --noEmit` | pass |
| `node --test` | 7/7 pass |
| `scriptc coverage` | 4,560 / 4,565 statements static (99.9%) |
| `scriptc coverage --fail-on=dynamic-slots` | exit 0 |
| `scriptc build` | 4.3 MB Mach-O arm64 in ~7 s |
| `--selftest` from the native binary | pass |
| Startup, native | 6.4 ms median (15 runs) |
| Startup, Node | 155.3 ms median (15 runs) |

The 5 non-static statements are all in `smol-toml`'s unused `stringify` path;
the app imports `parse` only, and they never run. `tui` compiles from its
`scriptc` export condition, i.e. its TypeScript source.

The other 283 dynamic-tier statements are concentrated in `tui` internals
(clipboard/terminal capability probes, typeahead, component indexing). App code
narrows config and SSE data with `typeof` / `in` checks.

Native selftest output:

```text
┌────────────────────────────────────────┐
│ 🌤️  Tokyo, Tokyo, Japan — Mostly clear │
│ 22°C (feels like 21°C)                 │
│ Humidity 54% · Wind 12 km/h            │
└────────────────────────────────────────┘
selftest ok 0.0.0-phase0
```

## Findings that change the plan

- **Use the hand-written SSE client.** The official `openai` package compiles
  but requires a libnode Node island; this spike's `fetch` + `TextDecoder`
  path is fully native.
- **`smol-toml` is safe for parsing only.** Its `stringify` path has deferred
  `instanceof` sites; never import or call it.
- **Test apps need an explicit dirty mark.** `createTestApp().settle()` only
  draws pending changes. External state changes must call
  `app.frame.redraw()` first. All future TUI tests need this helper.
- **No `Intl`.** Darwin runtime packs have no ICU; dates stay manual.
- **The TUI is alternate-screen.** `-p`, piped stdin, and `status` must remain
  plain-output paths; add `--plain` for scrollback parity if needed.

## Open checks

- Real-terminal Enter/Ctrl+C verification belongs to Phase 4. `createTestApp`
  covers submit and cancellation; a local pseudo-terminal run rendered the app,
  accepted typed text, and exited on Ctrl+C, but injected `newline` instead of
  `enter`, so it could not exercise submit.
- Release signing/notarization is unchanged from the Go binary and remains out
  of scope.

## Next

Phase 1: port `internal/config` and `internal/weather` with the Go test fixtures.
