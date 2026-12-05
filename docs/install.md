# Install

wxbot supports macOS 15+ on Apple Silicon only. Homebrew is recommended; see
the [README](../README.md#install). Other options:

## Prebuilt binary

```bash
curl -fL -o wxbot https://github.com/ernilambar/wxbot/releases/latest/download/wxbot-darwin-arm64
sudo xattr -d com.apple.quarantine wxbot 2>/dev/null || true
chmod +x wxbot
sudo mv wxbot /usr/local/bin/
wxbot --version
```

Each release also lists `checksums.txt` (SHA-256) and `NOTICES.md`.

## Build from source

Requires [Node.js](https://nodejs.org) 24 and the Xcode Command Line Tools.

```bash
git clone https://github.com/ernilambar/wxbot.git && cd wxbot
npm ci
npm run build    # native binary at dist/wxbot
```

The binary is standalone; Node.js is needed only to build it. For development
setup, see [CONTRIBUTING.md](../CONTRIBUTING.md).
