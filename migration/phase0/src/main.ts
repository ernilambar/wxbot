// Command wxbot phase 0 spike: native build + TUI + streaming transport gate.
import { createStyles, defaultTheme, matchesShortcut, runApp } from "tui"

import { createSpike } from "./app.ts"
import { loadSettings } from "./config.ts"
import { weatherCard } from "./render.ts"
import { sampleWeather } from "./weather.ts"

const VERSION = "0.0.0-phase0"

interface AppHandle {
    redraw: () => void
    stop: () => void
}

function selftest(): void {
    const card = weatherCard(sampleWeather(), "metric", createStyles(), defaultTheme)
    const rendered = card.map((line) => line.map((span) => span.text).join("")).join("\n")
    console.log(rendered)
    console.log(`selftest ok ${VERSION}`)
}

function run(): void {
    const live = process.env.WXBOT_SPIKE_MODE === "live" ? loadSettings(process.env) : null
    let app: AppHandle | null = null
    const spike = createSpike({
        live,
        units: live?.units,
        onUpdate: () => app?.redraw(),
        onQuit: () => app?.stop(),
    })
    app = runApp({
        view: spike.view,
        keys: (key) => {
            if (spike.handleKey(key)) return true
            if (matchesShortcut(key, "ctrl+c")) {
                app?.stop()
                return true
            }
            return false
        },
    })
}

if (process.argv.includes("--selftest")) {
    selftest()
} else {
    run()
}
