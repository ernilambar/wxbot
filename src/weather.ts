// Fetches current conditions and forecasts from Open-Meteo.
import { Imperial, type Units } from "./units.ts"

export const GeocodeURL = "https://geocoding-api.open-meteo.com/v1/search"
export const ForecastURL = "https://api.open-meteo.com/v1/forecast"
export const RequestTimeoutMS = 10000

export interface Coords {
    lat: number
    lon: number
    tz: string
    city: string
}

export type GeocodeResult =
    | { kind: "ok"; coords: Coords }
    | { kind: "not_found"; query: string; candidates: string[] }
    | { kind: "ambiguous"; query: string; candidates: string[] }

// GeocodeCount is how many matches to fetch per lookup.
const GeocodeCount = "10"
// MaxCandidates caps the alternatives listed in a location error.
const MaxCandidates = 5
// AmbiguityRatio is how many times more populous an unqualified top match must
// be than every match in another country to be picked without asking.
const AmbiguityRatio = 2

export interface Current {
    city: string
    temperature: number | null
    apparent_temperature: number | null
    humidity_pct: number | null
    wind_speed: number | null
    wind_direction: number | null
    wind_gusts: number | null
    precipitation: number | null
    rain: number | null
    showers: number | null
    snowfall: number | null
    weather_code: number | null
    cloud_cover_pct: number | null
    pressure_hpa: number | null
    uv_index: number | null
    is_day: number | null
    sunrise?: string
    sunset?: string
    units: Units
}

export interface Day {
    date: string
    high: number | null
    low: number | null
    apparent_high: number | null
    apparent_low: number | null
    rain_chance_pct: number | null
    precipitation: number | null
    rain: number | null
    showers: number | null
    snowfall: number | null
    weather_code: number | null
    wind_speed: number | null
    wind_gusts: number | null
    uv_index: number | null
    sunrise?: string
    sunset?: string
}

export interface Forecast {
    city: string
    units: Units
    forecast: Day[]
}

// Error is a tool error, returned to the model as JSON {"error": ...}.
export interface WeatherError {
    error: string
}

export type Result = Current | Forecast | WeatherError

export function isWeatherError(result: Result): result is WeatherError {
    return "error" in result
}

export interface WeatherClientOptions {
    fetcher?: typeof fetch
    geocodeURL?: string
    forecastURL?: string
    timeoutMS?: number
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function floatField(table: Record<string, unknown>, key: string): number | null {
    const value = table[key]
    return typeof value === "number" ? value : null
}

function intField(table: Record<string, unknown>, key: string): number | null {
    const value = floatField(table, key)
    return value === null ? null : Math.trunc(value)
}

function stringField(table: Record<string, unknown>, key: string): string {
    const value = table[key]
    return typeof value === "string" ? value : ""
}

function dailyString(daily: Record<string, unknown>, key: string, index: number): string {
    const values = daily[key]
    if (!Array.isArray(values)) return ""
    const value = values[index]
    return typeof value === "string" ? value : ""
}

function dailyFloat(daily: Record<string, unknown>, key: string, index: number): number | null {
    const values = daily[key]
    if (!Array.isArray(values)) return null
    const value = values[index]
    return typeof value === "number" ? value : null
}

function dailyInt(daily: Record<string, unknown>, key: string, index: number): number | null {
    const value = dailyFloat(daily, key, index)
    return value === null ? null : Math.trunc(value)
}

function locationLabel(loc: Record<string, unknown>): string {
    const parts: string[] = []
    for (const key of ["name", "admin1", "country"]) {
        const value = stringField(loc, key)
        if (value !== "") parts.push(value)
    }
    return parts.join(", ")
}

function matchesQualifier(loc: Record<string, unknown>, qualifier: string): boolean {
    const query = qualifier.toLowerCase()
    if (stringField(loc, "country_code").toLowerCase() === query) {
        return true
    }
    if (Array.from(query).length <= 2) {
        return false
    }
    for (const key of ["admin1", "country"]) {
        if (stringField(loc, key).toLowerCase().includes(query)) {
            return true
        }
    }
    return false
}

function candidateLabels(locations: Record<string, unknown>[]): string[] {
    const labels: string[] = []
    for (const loc of locations) {
        const label = locationLabel(loc)
        if (label !== "" && !labels.includes(label)) labels.push(label)
        if (labels.length === MaxCandidates) break
    }
    return labels
}

// isAmbiguous reports whether a match in another country is too close in
// population to the top match to pick the top one silently.
function isAmbiguous(locations: Record<string, unknown>[]): boolean {
    const top = locations[0]
    const country = stringField(top, "country_code")
    const population = floatField(top, "population") ?? 0
    for (const other of locations.slice(1)) {
        if (stringField(other, "country_code") === country) continue
        if ((floatField(other, "population") ?? 0) * AmbiguityRatio >= population) return true
    }
    return false
}

function geocodeError(result: Exclude<GeocodeResult, { kind: "ok" }>): string {
    const options = result.candidates.join("; ")
    if (result.kind === "ambiguous") {
        return `ambiguous location: ${result.query}. Matches: ${options}`
    }
    const message = `could not find location: ${result.query}`
    return options === "" ? message : `${message}. Similar names: ${options}`
}

export function normalizeDays(raw: unknown): number {
    let days = 3
    if (typeof raw === "number" && Number.isInteger(raw)) {
        days = raw
    } else if (typeof raw === "string") {
        const trimmed = raw.trim()
        if (/^[+-]?\d+$/.test(trimmed)) {
            days = Number.parseInt(trimmed, 10)
        }
    }
    return Math.min(7, Math.max(1, days))
}

function setUnitParams(params: URLSearchParams, units: Units): void {
    if (units === Imperial) {
        params.set("temperature_unit", "fahrenheit")
        params.set("wind_speed_unit", "mph")
        params.set("precipitation_unit", "inch")
    }
}

export class WeatherClient {
    private readonly fetcher: typeof fetch
    private readonly geocodeURL: string
    private readonly forecastURL: string
    private readonly timeoutMS: number

    constructor(options: WeatherClientOptions = {}) {
        this.fetcher = options.fetcher ?? fetch
        this.geocodeURL = options.geocodeURL ?? GeocodeURL
        this.forecastURL = options.forecastURL ?? ForecastURL
        this.timeoutMS = options.timeoutMS ?? RequestTimeoutMS
    }

    private async fetchJSON(rawURL: string): Promise<Record<string, unknown>> {
        const controller = new AbortController()
        const timer = setTimeout(() => {
            controller.abort()
        }, this.timeoutMS)
        try {
            const response = await this.fetcher(rawURL, { signal: controller.signal })
            if (!response.ok) {
                throw new Error(`weather service request failed (HTTP ${response.status})`)
            }
            let data: unknown
            try {
                data = await response.json()
            } catch {
                throw new Error("weather service returned an invalid response")
            }
            if (typeof data !== "object" || data === null || Array.isArray(data)) {
                throw new Error("weather service returned an invalid response")
            }
            return data as Record<string, unknown>
        } catch (error) {
            if (controller.signal.aborted) {
                throw new Error("weather service request timed out")
            }
            if (error instanceof Error && error.message.startsWith("weather service")) {
                throw error
            }
            throw new Error(`weather service request failed: ${errorText(error)}`)
        } finally {
            clearTimeout(timer)
        }
    }

    async geocode(city: string): Promise<GeocodeResult> {
        const input = city.trim()
        if (input === "") {
            throw new Error("a non-empty city name is required")
        }
        const parts = input.split(",")
        const name = parts[0].trim()
        const qualifiers: string[] = []
        for (const part of parts.slice(1)) {
            const qualifier = part.trim()
            if (qualifier !== "") qualifiers.push(qualifier)
        }

        const url = new URL(this.geocodeURL)
        url.searchParams.set("name", name)
        url.searchParams.set("count", GeocodeCount)
        for (const qualifier of qualifiers) {
            if (/^[A-Za-z]{2}$/.test(qualifier)) url.searchParams.set("countryCode", qualifier.toUpperCase())
        }

        const data = await this.fetchJSON(url.toString())
        const resultsValue = data.results
        const locations: Record<string, unknown>[] = []
        for (const value of Array.isArray(resultsValue) ? resultsValue : []) {
            if (typeof value === "object" && value !== null && !Array.isArray(value)) {
                locations.push(value as Record<string, unknown>)
            }
        }
        if (locations.length === 0) {
            return { kind: "not_found", query: input, candidates: [] }
        }

        let loc: Record<string, unknown> | null = null
        if (qualifiers.length > 0) {
            for (const candidate of locations) {
                let all = true
                for (const qualifier of qualifiers) {
                    if (!matchesQualifier(candidate, qualifier)) {
                        all = false
                        break
                    }
                }
                if (all) {
                    loc = candidate
                    break
                }
            }
            if (loc === null) {
                return { kind: "not_found", query: input, candidates: candidateLabels(locations) }
            }
        } else {
            if (isAmbiguous(locations)) {
                return { kind: "ambiguous", query: input, candidates: candidateLabels(locations) }
            }
            loc = locations[0]
        }

        const label = locationLabel(loc)
        return {
            kind: "ok",
            coords: {
                lat: floatField(loc, "latitude") ?? 0,
                lon: floatField(loc, "longitude") ?? 0,
                tz: stringField(loc, "timezone") || "auto",
                city: label === "" ? input : label,
            },
        }
    }

    async currentConditions(city: string, units: Units): Promise<Result> {
        let found: GeocodeResult
        try {
            found = await this.geocode(city)
        } catch (error) {
            return { error: errorText(error) }
        }
        if (found.kind !== "ok") {
            return { error: geocodeError(found) }
        }
        const coords = found.coords

        const url = new URL(this.forecastURL)
        url.searchParams.set("latitude", String(coords.lat))
        url.searchParams.set("longitude", String(coords.lon))
        url.searchParams.set("timezone", coords.tz)
        url.searchParams.set(
            "current",
            "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,snowfall,weather_code,cloud_cover,pressure_msl,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index",
        )
        setUnitParams(url.searchParams, units)
        url.searchParams.set("daily", "sunrise,sunset")
        url.searchParams.set("forecast_days", "1")

        let data: Record<string, unknown>
        try {
            data = await this.fetchJSON(url.toString())
        } catch (error) {
            return { error: errorText(error) }
        }

        const currentValue = data.current
        if (typeof currentValue !== "object" || currentValue === null || Array.isArray(currentValue)) {
            return { error: "weather service did not return current conditions" }
        }
        const current = currentValue as Record<string, unknown>
        const dailyValue = data.daily
        const daily =
            typeof dailyValue === "object" && dailyValue !== null && !Array.isArray(dailyValue)
                ? (dailyValue as Record<string, unknown>)
                : {}

        const pressure = floatField(current, "pressure_msl") ?? floatField(current, "surface_pressure")
        const result: Current = {
            city: coords.city,
            temperature: floatField(current, "temperature_2m"),
            apparent_temperature: floatField(current, "apparent_temperature"),
            humidity_pct: floatField(current, "relative_humidity_2m"),
            wind_speed: floatField(current, "wind_speed_10m"),
            wind_direction: floatField(current, "wind_direction_10m"),
            wind_gusts: floatField(current, "wind_gusts_10m"),
            precipitation: floatField(current, "precipitation"),
            rain: floatField(current, "rain"),
            showers: floatField(current, "showers"),
            snowfall: floatField(current, "snowfall"),
            weather_code: intField(current, "weather_code"),
            cloud_cover_pct: floatField(current, "cloud_cover"),
            pressure_hpa: pressure,
            uv_index: floatField(current, "uv_index"),
            is_day: intField(current, "is_day"),
            units,
        }
        const sunrise = dailyString(daily, "sunrise", 0)
        const sunset = dailyString(daily, "sunset", 0)
        if (sunrise !== "") result.sunrise = sunrise
        if (sunset !== "") result.sunset = sunset
        return result
    }

    async dailyForecast(city: string, days: number, units: Units): Promise<Result> {
        let found: GeocodeResult
        try {
            found = await this.geocode(city)
        } catch (error) {
            return { error: errorText(error) }
        }
        if (found.kind !== "ok") {
            return { error: geocodeError(found) }
        }
        const coords = found.coords

        const url = new URL(this.forecastURL)
        url.searchParams.set("latitude", String(coords.lat))
        url.searchParams.set("longitude", String(coords.lon))
        url.searchParams.set("timezone", coords.tz)
        url.searchParams.set("forecast_days", String(Math.min(7, Math.max(1, days))))
        url.searchParams.set(
            "daily",
            "temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_probability_max,precipitation_sum,rain_sum,showers_sum,snowfall_sum,weather_code,wind_speed_10m_max,wind_gusts_10m_max,uv_index_max,sunrise,sunset",
        )
        setUnitParams(url.searchParams, units)

        let data: Record<string, unknown>
        try {
            data = await this.fetchJSON(url.toString())
        } catch (error) {
            return { error: errorText(error) }
        }

        const dailyValue = data.daily
        const daily =
            typeof dailyValue === "object" && dailyValue !== null && !Array.isArray(dailyValue)
                ? (dailyValue as Record<string, unknown>)
                : {}
        const timeValue = daily.time
        const times = Array.isArray(timeValue) ? timeValue : []
        if (times.length === 0) {
            return { error: "weather service did not return forecast data" }
        }

        const forecast: Forecast = { city: coords.city, units, forecast: [] }
        for (let index = 0; index < times.length; index++) {
            const dateValue = times[index]
            const day: Day = {
                date: typeof dateValue === "string" ? dateValue : "",
                high: dailyFloat(daily, "temperature_2m_max", index),
                low: dailyFloat(daily, "temperature_2m_min", index),
                apparent_high: dailyFloat(daily, "apparent_temperature_max", index),
                apparent_low: dailyFloat(daily, "apparent_temperature_min", index),
                rain_chance_pct: dailyFloat(daily, "precipitation_probability_max", index),
                precipitation: dailyFloat(daily, "precipitation_sum", index),
                rain: dailyFloat(daily, "rain_sum", index),
                showers: dailyFloat(daily, "showers_sum", index),
                snowfall: dailyFloat(daily, "snowfall_sum", index),
                weather_code: dailyInt(daily, "weather_code", index),
                wind_speed: dailyFloat(daily, "wind_speed_10m_max", index),
                wind_gusts: dailyFloat(daily, "wind_gusts_10m_max", index),
                uv_index: dailyFloat(daily, "uv_index_max", index),
            }
            const sunrise = dailyString(daily, "sunrise", index)
            const sunset = dailyString(daily, "sunset", index)
            if (sunrise !== "") day.sunrise = sunrise
            if (sunset !== "") day.sunset = sunset
            forecast.forecast.push(day)
        }
        return forecast
    }
}
