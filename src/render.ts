// Draws weather cards and compact summaries as semantic lines.
import { widthOf } from "tui"

import type { Line, Span, Style } from "./ansi.ts"
import { Imperial, type Units } from "./units.ts"
import { isWeatherError, type Current, type Forecast, type Result } from "./weather.ts"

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
    56: "🌧️",
    57: "🌧️",
    61: "🌧️",
    63: "🌧️",
    65: "🌧️",
    66: "🌧️",
    67: "🌧️",
    71: "🌨️",
    73: "🌨️",
    75: "🌨️",
    77: "🌨️",
    80: "🌦️",
    81: "🌧️",
    82: "⛈️",
    85: "🌨️",
    86: "🌨️",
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
    56: "Freezing drizzle",
    57: "Freezing drizzle",
    61: "Light rain",
    63: "Rain",
    65: "Heavy rain",
    66: "Freezing rain",
    67: "Freezing rain",
    71: "Light snow",
    73: "Snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Rain showers",
    81: "Rain showers",
    82: "Violent showers",
    85: "Snow showers",
    86: "Snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm, hail",
    99: "Thunderstorm, hail",
}

const SPARK_GLYPHS = Array.from("▁▂▃▄▅▆▇█")
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function wmoIcon(code: number, isDay: number): string {
    if (code === 0 && isDay === 0) return "🌙"
    return WMO_ICONS[code] ?? "🌡️"
}

export function sparkline(values: number[]): string {
    if (values.length === 0) return ""
    const finite = values.filter((value) => Number.isFinite(value))
    if (finite.length === 0) return SPARK_GLYPHS[0].repeat(values.length)
    let low = finite[0]
    let high = finite[0]
    for (const value of finite.slice(1)) {
        low = Math.min(low, value)
        high = Math.max(high, value)
    }
    const span = high - low === 0 ? 1 : high - low
    let out = ""
    for (const value of values) {
        if (!Number.isFinite(value)) {
            out += SPARK_GLYPHS[0]
            continue
        }
        let index = Math.round(((value - low) / span) * 7)
        index = Math.min(7, Math.max(0, index))
        out += SPARK_GLYPHS[index]
    }
    return out
}

function temperatureStyle(celsius: number): Style {
    if (celsius <= 0) return { fg: "blue" }
    if (celsius < 10) return { fg: "cyan" }
    if (celsius < 20) return { fg: "green" }
    if (celsius < 28) return { fg: "yellow" }
    return { fg: "red" }
}

function toCelsius(temperature: number, units: Units): number {
    return units === Imperial ? ((temperature - 32) * 5) / 9 : temperature
}

export function colorTemperature(temperature: number, units: Units): Span {
    return { text: `${formatValue(temperature)}°`, style: temperatureStyle(toCelsius(temperature, units)) }
}

/** A sparkline with each glyph tinted by the temperature it stands for. */
export function temperatureSparkline(values: number[], units: Units): Span[] {
    const spans: Span[] = []
    Array.from(sparkline(values)).forEach((glyph, index) => {
        const value = values[index]
        const style: Style = Number.isFinite(value) ? temperatureStyle(toCelsius(value, units)) : { dim: true }
        spans.push({ text: glyph, style })
    })
    return spans
}

export function formatNumber(value: number | null): string {
    if (value === null || Number.isNaN(value)) return "—"
    return formatValue(value)
}

function formatValue(value: number): string {
    return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

export function temperatureLabel(value: number | null, units: Units): string {
    if (value === null) return "–"
    return `${formatValue(value)}°${units === Imperial ? "F" : "C"}`
}

function temperatureSpans(value: number | null, units: Units): Span[] {
    if (value === null) return [{ text: "–" }]
    return [colorTemperature(value, units), { text: units === Imperial ? "F" : "C" }]
}

export function windLabel(speed: number | null, units: Units): string {
    if (speed === null) return "–"
    return `${formatNumber(speed)} ${units === Imperial ? "mph" : "km/h"}`
}

export function precipitationLabel(amount: number | null, units: Units): string {
    return `${formatNumber(amount)} ${units === Imperial ? "in" : "mm"}`
}

export function uvLabel(uv: number | null): string {
    if (uv === null) return ""
    let label = "Extreme"
    if (uv < 3) label = "Low"
    else if (uv < 6) label = "Moderate"
    else if (uv < 8) label = "High"
    else if (uv < 11) label = "Very high"
    return `${label} (${formatNumber(uv)})`
}

export function formatDate(iso: string): string {
    if (iso === "") return ""
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
    if (match === null) return iso
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    if (Number.isNaN(date.getTime())) return iso
    return `${DAY_NAMES[date.getUTCDay()]} ${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCDate()}`
}

export function formatTime(iso: string): string {
    if (iso === "") return "—"
    const match = /T(\d{2}:\d{2})/.exec(iso)
    if (match === null) return iso
    return match[1]
}

function lineWidth(line: Line): number {
    let width = 0
    for (const span of line) width += widthOf(span.text)
    return width
}

const LABEL: Style = { dim: true }
const VALUE: Style = { bold: true }

/** Lays cells out in aligned columns; `gaps[i]` spaces follow column i. */
function columns(rows: Line[][], gaps: number[]): Line[] {
    const widths: number[] = []
    for (const row of rows) {
        row.forEach((cell, index) => {
            widths[index] = Math.max(widths[index] ?? 0, lineWidth(cell))
        })
    }
    return rows.map((row) => {
        const line: Line = []
        row.forEach((cell, index) => {
            line.push(...cell)
            if (index === row.length - 1) return
            line.push({ text: " ".repeat(widths[index] - lineWidth(cell) + (gaps[index] ?? 1)) })
        })
        return line
    })
}

/** Pairs label/value fields two to a row. */
function fieldGrid(fields: [string, string][]): Line[] {
    const rows: Line[][] = []
    for (let index = 0; index < fields.length; index += 2) {
        const row: Line[] = []
        for (const [label, value] of fields.slice(index, index + 2)) {
            row.push([{ text: label, style: LABEL }], [{ text: value, style: VALUE }])
        }
        rows.push(row)
    }
    return columns(rows, [1, 4, 1])
}

function dayCode(code: number | null): number {
    return code ?? -1
}

function dayIsDay(isDay: number | null): number {
    return isDay ?? 1
}

export function currentCard(current: Current): Line[] {
    const icon = wmoIcon(dayCode(current.weather_code), dayIsDay(current.is_day))
    const title: Line = [
        { text: `${icon} ` },
        { text: current.city, style: { bold: true } },
        { text: ` · ${WMO_LABELS[dayCode(current.weather_code)] ?? "Unknown"}` },
    ]

    const temperature: Line = temperatureSpans(current.temperature, current.units)
    for (let index = 0; index < temperature.length; index++) {
        temperature[index] = { text: temperature[index].text, style: { ...temperature[index].style, bold: true } }
    }
    if (current.apparent_temperature !== null) {
        temperature.push({ text: `  feels like ${temperatureLabel(current.apparent_temperature, current.units)}`, style: LABEL })
    }

    let wind = windLabel(current.wind_speed, current.units)
    if (current.wind_gusts !== null) {
        wind += ` (gusts ${windLabel(current.wind_gusts, current.units)})`
    }
    const humidity = current.humidity_pct === null ? "—" : formatNumber(current.humidity_pct)
    const fields: [string, string][] = [
        ["Humidity", `${humidity}%`],
        ["Wind", wind],
    ]
    if (current.precipitation !== null) {
        fields.push(["Precip", precipitationLabel(current.precipitation, current.units)])
    }
    if (current.cloud_cover_pct !== null) {
        fields.push(["Clouds", `${formatNumber(current.cloud_cover_pct)}%`])
    }
    if (current.pressure_hpa !== null) {
        fields.push(["Pressure", `${formatNumber(current.pressure_hpa)} hPa`])
    }
    if (current.uv_index !== null) {
        fields.push(["UV", uvLabel(current.uv_index)])
    }
    if (current.sunrise !== undefined || current.sunset !== undefined) {
        fields.push(["Sunrise", formatTime(current.sunrise ?? "")], ["Sunset", formatTime(current.sunset ?? "")])
    }
    return [title, temperature, ...fieldGrid(fields)]
}

export function currentCompact(current: Current): Line {
    const feels = current.apparent_temperature === null ? "" : ` (feels ${temperatureLabel(current.apparent_temperature, current.units)})`
    const parts = [
        `📍 ${current.city}`,
        `${wmoIcon(dayCode(current.weather_code), dayIsDay(current.is_day))} ${temperatureLabel(current.temperature, current.units)}${feels}`,
    ]
    if (current.humidity_pct !== null) parts.push(`💧 ${formatNumber(current.humidity_pct)}%`)
    if (current.wind_speed !== null) parts.push(`💨 ${windLabel(current.wind_speed, current.units)}`)
    if (current.uv_index !== null) parts.push(`☀️ UV ${formatNumber(current.uv_index)}`)
    return [{ text: parts.join(" · "), style: { dim: true } }]
}

export function forecastCard(forecast: Forecast): Line[] {
    const high = forecast.forecast.map((day) => day.high ?? Number.NaN)
    const low = forecast.forecast.map((day) => day.low ?? Number.NaN)
    const rows: Line[] = [
        [
            { text: forecast.city, style: { bold: true } },
            { text: ` · ${forecast.forecast.length}-day forecast` },
        ],
        [
            { text: "Temps   ", style: LABEL },
            ...temperatureSparkline(low, forecast.units),
            { text: " ".repeat(Math.max(0, 10 - low.length)) },
            ...temperatureSparkline(high, forecast.units),
        ],
        [],
    ]

    const days: Line[][] = []
    for (const day of forecast.forecast) {
        const icon = wmoIcon(dayCode(day.weather_code), 1)
        const cells: Line[] = [
            [{ text: `${icon} ${formatDate(day.date)}` }],
            [{ text: "H ", style: LABEL }, ...temperatureSpans(day.high, forecast.units)],
            [{ text: "L ", style: LABEL }, ...temperatureSpans(day.low, forecast.units)],
        ]
        if (day.rain_chance_pct !== null) {
            cells.push([{ text: `🌧️ ${formatNumber(day.rain_chance_pct)}%` }])
        }
        if (day.wind_speed !== null) {
            cells.push([{ text: `💨 ${windLabel(day.wind_speed, forecast.units)}` }])
        }
        days.push(cells)
    }
    rows.push(...columns(days, [3, 2, 3, 3]))
    return rows
}

export function forecastCompact(forecast: Forecast): Line {
    const days = forecast.forecast.map(
        (day) =>
            `${formatDate(day.date)} ${wmoIcon(dayCode(day.weather_code), 1)} ${temperatureLabel(day.high, forecast.units)}/${temperatureLabel(day.low, forecast.units)}`,
    )
    return [
        {
            text: `📍 ${forecast.city} — ${forecast.forecast.length}-day · ${days.join("  ")}`,
            style: { dim: true },
        },
    ]
}

export function errorLines(error: { error: string }, full: boolean): Line[] {
    return [[{ text: `⚠️  ${error.error}`, style: full ? { fg: "red" } : { dim: true } }]]
}

export function renderResult(result: Result, compact: boolean): Line[] {
    if (isWeatherError(result)) return errorLines(result, !compact)
    if ("forecast" in result) {
        return compact ? [forecastCompact(result)] : forecastCard(result)
    }
    return compact ? [currentCompact(result)] : currentCard(result)
}
