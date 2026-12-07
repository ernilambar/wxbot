import assert from "node:assert/strict"
import { test } from "node:test"

import { widthOf } from "tui"

import { linesText, plainLine, serializeLine } from "../src/ansi.ts"
import {
    colorTemperature,
    currentCard,
    currentCompact,
    errorLines,
    forecastCard,
    forecastCompact,
    formatDate,
    formatNumber,
    formatTime,
    renderResult,
    sparkline,
    temperatureSparkline,
    wmoIcon,
} from "../src/render.ts"
import { Imperial, Metric } from "../src/units.ts"
import type { Current, Forecast } from "../src/weather.ts"

function strip(lines: ReturnType<typeof currentCard>): string {
    return linesText(lines)
}

function sampleCurrent(): Current {
    return {
        city: "Tokyo",
        temperature: 21.5,
        apparent_temperature: 22.1,
        humidity_pct: 60,
        wind_speed: 12.3,
        wind_direction: 220,
        wind_gusts: 18.9,
        precipitation: 0.2,
        rain: 0.1,
        showers: 0.1,
        snowfall: 0,
        weather_code: 2,
        cloud_cover_pct: 45,
        pressure_hpa: 1012,
        uv_index: 4.5,
        is_day: 1,
        sunrise: "2026-08-23T04:30:00",
        sunset: "2026-08-23T18:15:00",
        units: Metric,
    }
}

function sampleForecast(): Forecast {
    return {
        city: "Tokyo",
        units: Metric,
        forecast: [
            {
                date: "2026-08-24",
                high: 30,
                low: 22,
                apparent_high: 31,
                apparent_low: 23,
                rain_chance_pct: 10,
                precipitation: 0.2,
                rain: 0.2,
                showers: 0,
                snowfall: 0,
                weather_code: 0,
                wind_speed: 15,
                wind_gusts: 20,
                uv_index: 8,
            },
            {
                date: "2026-08-25",
                high: 28,
                low: 21,
                apparent_high: 29,
                apparent_low: 22,
                rain_chance_pct: 80,
                precipitation: 5.5,
                rain: 5.5,
                showers: 0,
                snowfall: 0,
                weather_code: 61,
                wind_speed: 25,
                wind_gusts: 35,
                uv_index: 3,
            },
        ],
    }
}

test("WMO icons", () => {
    assert.equal(wmoIcon(0, 1), "☀️")
    assert.equal(wmoIcon(2, 1), "⛅")
    assert.equal(wmoIcon(61, 1), "🌧️")
    assert.equal(wmoIcon(95, 1), "⛈️")
    assert.equal(wmoIcon(0, 0), "🌙")
    assert.equal(wmoIcon(999, 1), "🌡️")
})

test("sparkline", () => {
    const out = sparkline([1, 5, 3, 8, 2])
    assert.equal(Array.from(out).length, 5)
    assert.ok(out.includes("▁"))
    assert.ok(out.includes("█"))
    assert.equal(sparkline([3, 3, 3]), "▁▁▁")
    assert.equal(sparkline([]), "")
})

test("temperature sparkline tints each glyph", () => {
    const spans = temperatureSparkline([-5, 5, Number.NaN, 35], Metric)
    assert.deepEqual(
        spans.map((span) => span.style),
        [{ fg: "blue" }, { fg: "cyan" }, { dim: true }, { fg: "red" }],
    )
    assert.equal(plainLine(spans), sparkline([-5, 5, Number.NaN, 35]))
    assert.equal(temperatureSparkline([95], Imperial)[0].style?.fg, "red")
})

test("temperature colour bands", () => {
    assert.equal(serializeLine([colorTemperature(-15, Metric)], true), "\x1b[34m-15°\x1b[0m")
    assert.equal(serializeLine([colorTemperature(0, Metric)], true), "\x1b[34m0°\x1b[0m")
    assert.equal(serializeLine([colorTemperature(15, Metric)], true), "\x1b[32m15°\x1b[0m")
    assert.equal(serializeLine([colorTemperature(25, Metric)], true), "\x1b[33m25°\x1b[0m")
    assert.equal(serializeLine([colorTemperature(35, Metric)], true), "\x1b[31m35°\x1b[0m")
    assert.equal(plainLine([colorTemperature(95, Imperial)]), "95°")
})

test("current card", () => {
    const out = strip(currentCard(sampleCurrent()))
    for (const want of ["Tokyo", "⛅", "feels like", "Humidity 60%", "gusts", "Sunrise", "04:30", "Sunset", "18:15"]) {
        assert.ok(out.includes(want), `missing ${want}\n${out}`)
    }
})

test("current error card", () => {
    const out = linesText(errorLines({ error: "Could not find location: X" }, true))
    assert.ok(out.includes("⚠️"))
    assert.ok(out.includes("Could not find location"))
})

test("current card imperial", () => {
    const current = sampleCurrent()
    current.temperature = 68
    current.apparent_temperature = 66
    current.units = Imperial
    const out = strip(currentCard(current))
    assert.ok(out.includes("68°F"))
    assert.ok(out.includes("66°F"))
    assert.ok(out.includes("Precip   0.2 in"))
    assert.ok(out.includes("12.3 mph"))
})

test("forecast card", () => {
    const out = strip(forecastCard(sampleForecast()))
    for (const want of ["Tokyo", "Temps", "🌧️ 80%", "☀️", "30°", "22°", "Mon Aug 24"]) {
        assert.ok(out.includes(want), `missing ${want}\n${out}`)
    }
    assert.ok(!out.includes("Sun Aug 23"))
})

test("forecast imperial", () => {
    const forecast = sampleForecast()
    forecast.units = Imperial
    forecast.forecast = [
        {
            ...forecast.forecast[0],
            high: 86,
            low: 72,
        },
    ]
    const out = strip(forecastCard(forecast))
    assert.ok(out.includes("86°F"))
    assert.ok(out.includes("72°F"))
})

test("compact renderers", () => {
    const current = sampleCurrent()
    current.precipitation = null
    current.cloud_cover_pct = null
    current.pressure_hpa = null
    current.sunrise = undefined
    current.sunset = undefined
    const out = plainLine(currentCompact(current))
    for (const want of ["Tokyo", "⛅", "21.5°C", "feels 22.1°C", "💧 60%"]) {
        assert.ok(out.includes(want), `missing ${want} in ${out}`)
    }
    assert.ok(!out.includes("\n"))
    assert.ok(!out.includes("─"))

    assert.ok(linesText(errorLines({ error: "nope" }, false)).includes("nope"))

    const forecastOut = plainLine(forecastCompact(sampleForecast()))
    assert.ok(forecastOut.includes("Tokyo"))
    assert.ok(forecastOut.includes("30°C/22°C"))
    assert.ok(!forecastOut.includes("\n"))
    assert.ok(!forecastOut.includes("─"))
})

test("number formatting", () => {
    assert.equal(formatNumber(1012), "1012")
    assert.equal(formatNumber(4.53), "4.5")
    assert.equal(formatNumber(null), "—")
})

test("date and time formatting", () => {
    assert.equal(formatDate("2026-12-03"), "Thu Dec 3")
    assert.equal(formatDate("bogus"), "bogus")
    assert.equal(formatTime("2026-08-23T04:30:00"), "04:30")
    assert.equal(formatTime(""), "—")
    assert.equal(formatTime("2026-12-03T06:33"), "06:33")
    assert.equal(formatTime("2026-12-03T06:33:00"), "06:33")
    assert.equal(formatTime("2026-12-03T06:33:00Z"), "06:33")
})

test("cards have no frame and align their fields", () => {
    const lines = renderResult(sampleCurrent(), false)
    assert.ok(!linesText(lines).includes("─"))
    const fields = lines.slice(2).map(plainLine)
    const column = fields[0].indexOf("Wind")
    assert.ok(column > 0)
    for (const want of ["Clouds", "UV", "Sunset"]) {
        assert.ok(fields.some((row) => row.indexOf(want) === column), `${want} not aligned\n${fields.join("\n")}`)
    }
    const label = lines[2][0]
    assert.equal(label.style?.dim, true)
    assert.equal(lines[2].find((span) => span.text === "60%")?.style?.bold, true)

    const days = forecastCard(sampleForecast()).slice(3).map(plainLine)
    assert.equal(widthOf(days[0].slice(0, days[0].indexOf("L "))), widthOf(days[1].slice(0, days[1].indexOf("L "))))
})
