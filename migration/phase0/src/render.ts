// Phase 0 renderer: semantic card lines shared by the TUI and plain output.
import { widthOf, type Line, type StyleInput, type Styles, type Theme } from "tui"

import type { CurrentWeather } from "./weather.ts"
import type { Units } from "./config.ts"

const WMO_ICONS: Record<number, string> = {
    0: "☀️",
    1: "🌤️",
    2: "⛅",
    3: "☁️",
    45: "🌫️",
    48: "🌫️",
    51: "🌦️",
    53: "🌦️",
    55: "🌦️",
    61: "🌧️",
    63: "🌧️",
    65: "🌧️",
    71: "🌨️",
    73: "🌨️",
    75: "🌨️",
    80: "🌦️",
    81: "🌧️",
    82: "⛈️",
    95: "⛈️",
    96: "⛈️",
    99: "⛈️",
}

const WMO_LABELS: Record<number, string> = {
    0: "Clear",
    1: "Mostly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Foggy",
    48: "Foggy",
    51: "Drizzle",
    53: "Drizzle",
    55: "Drizzle",
    61: "Light rain",
    63: "Rain",
    65: "Heavy rain",
    71: "Light snow",
    73: "Snow",
    75: "Heavy snow",
    80: "Rain showers",
    81: "Rain showers",
    82: "Violent showers",
    95: "Thunderstorm",
    96: "Thunderstorm, hail",
    99: "Thunderstorm, hail",
}

function weatherIcon(code: number, isDay: number): string {
    if (code === 0 && isDay === 0) {
        return "🌙"
    }
    return WMO_ICONS[code] ?? "🌡️"
}

function temperatureText(value: number): string {
    return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

export function formatTemperature(celsius: number, units: Units): string {
    const value = units === "imperial" ? (celsius * 9) / 5 + 32 : celsius
    return `${temperatureText(value)}°${units === "imperial" ? "F" : "C"}`
}

export function formatWind(kph: number, units: Units): string {
    const value = units === "imperial" ? kph * 0.621371 : kph
    return `${temperatureText(value)} ${units === "imperial" ? "mph" : "km/h"}`
}

function temperatureStyle(celsius: number): StyleInput {
    if (celsius <= -10) return { fg: "#60a5fa" }
    if (celsius < 0) return { fg: "#22d3ee" }
    if (celsius < 10) return { fg: "#4ade80" }
    if (celsius < 20) return { fg: "#facc15" }
    if (celsius < 30) return { fg: "#e879f9" }
    return { fg: "#f87171" }
}

function lineWidth(line: Line): number {
    let width = 0
    for (const span of line) {
        width += widthOf(span.text)
    }
    return width
}

function padLine(line: Line, width: number, style: number): void {
    const missing = width - lineWidth(line)
    if (missing > 0) {
        line.push({ text: " ".repeat(missing), style })
    }
}

function boxed(rows: Line[], styles: Styles, theme: Theme): Line[] {
    const border = styles.style(theme.border)
    let contentWidth = 0
    for (const row of rows) {
        contentWidth = Math.max(contentWidth, lineWidth(row))
    }
    const inner = contentWidth + 2
    const lines: Line[] = [[{ text: `┌${"─".repeat(inner)}┐`, style: border }]]
    for (const row of rows) {
        const line: Line = [{ text: "│ ", style: border }]
        for (const span of row) {
            line.push(span)
        }
        padLine(line, inner + 1, border)
        line.push({ text: "│", style: border })
        lines.push(line)
    }
    lines.push([{ text: `└${"─".repeat(inner)}┘`, style: border }])
    return lines
}

export function weatherCard(weather: CurrentWeather, units: Units, styles: Styles, theme: Theme): Line[] {
    const heading = styles.style(theme.heading)
    const muted = styles.style(theme.muted)
    const temperature = styles.style(temperatureStyle(weather.temperatureC))

    const title: Line = [
        { text: `${weatherIcon(weather.weatherCode, weather.isDay)}  `, style: 0 },
        { text: weather.city, style: heading },
        { text: ` — ${WMO_LABELS[weather.weatherCode] ?? "Unknown"}`, style: muted },
    ]
    const temperatureLine: Line = [
        { text: formatTemperature(weather.temperatureC, units), style: temperature },
        { text: ` (feels like ${formatTemperature(weather.apparentC, units)})`, style: muted },
    ]
    const detailLine: Line = [
        {
            text: `Humidity ${weather.humidityPct}% · Wind ${formatWind(weather.windKph, units)}`,
            style: muted,
        },
    ]

    return boxed([title, temperatureLine, detailLine], styles, theme)
}
