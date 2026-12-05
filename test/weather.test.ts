import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { test } from "node:test"

import { Imperial, Metric } from "../src/units.ts"
import { type Coords, type GeocodeResult, WeatherClient, isWeatherError, normalizeDays } from "../src/weather.ts"

const geocodeResponse = {
    results: [
        {
            name: "Tokyo",
            admin1: "Tokyo",
            country: "Japan",
            latitude: 35.6895,
            longitude: 139.6917,
            timezone: "Asia/Tokyo",
        },
    ],
}

const currentResponse = {
    current: {
        temperature_2m: 21.5,
        relative_humidity_2m: 60.0,
        apparent_temperature: 22.1,
        is_day: 1.0,
        precipitation: 0.2,
        rain: 0.1,
        showers: 0.1,
        snowfall: 0.0,
        weather_code: 2.0,
        cloud_cover_pct: 45.0,
        pressure_msl: 1012.0,
        surface_pressure: 1010.0,
        wind_speed_10m: 12.3,
        wind_direction_10m: 220.0,
        wind_gusts_10m: 18.9,
        uv_index: 4.5,
    },
    daily: {
        sunrise: ["2026-08-23T04:30:00"],
        sunset: ["2026-08-23T18:15:00"],
    },
}

const forecastResponse = {
    daily: {
        time: ["2026-08-24", "2026-08-25"],
        temperature_2m_max: [30.0, 28.0],
        temperature_2m_min: [22.0, 21.0],
        apparent_temperature_max: [31.0, 29.0],
        apparent_temperature_min: [23.0, 22.0],
        precipitation_probability_max: [10.0, 80.0],
        precipitation_sum: [0.2, 5.5],
        rain_sum: [0.2, 5.5],
        showers_sum: [0.0, 0.0],
        snowfall_sum: [0.0, 0.0],
        weather_code: [0.0, 61.0],
        wind_speed_10m_max: [15.0, 25.0],
        wind_gusts_10m_max: [20.0, 35.0],
        uv_index_max: [8.0, 3.0],
        sunrise: ["2026-08-24T04:30:00", "2026-08-25T04:31:00"],
        sunset: ["2026-08-24T18:14:00", "2026-08-25T18:12:00"],
    },
}

interface TestServer {
    geocodeQueries: URLSearchParams[]
    forecastQueries: URLSearchParams[]
    setGeocode(value: unknown): void
    setStatus(value: number): void
    client(): WeatherClient
    close(): Promise<void>
}

async function newServer(): Promise<TestServer> {
    let geocode: unknown = geocodeResponse
    let status = 0
    const geocodeQueries: URLSearchParams[] = []
    const forecastQueries: URLSearchParams[] = []

    const server = createServer((request, response) => {
        if (status !== 0) {
            response.writeHead(status).end()
            return
        }
        const url = new URL(request.url ?? "/", "http://localhost")
        switch (url.pathname) {
            case "/v1/search":
                geocodeQueries.push(url.searchParams)
                response.setHeader("content-type", "application/json")
                response.end(JSON.stringify(geocode))
                return
            case "/v1/forecast": {
                forecastQueries.push(url.searchParams)
                const body = url.searchParams.get("daily") === "sunrise,sunset" ? currentResponse : forecastResponse
                response.setHeader("content-type", "application/json")
                response.end(JSON.stringify(body))
                return
            }
            default:
                response.writeHead(404).end()
        }
    })

    const listening = Promise.withResolvers<void>()
    server.listen(0, "127.0.0.1", listening.resolve)
    await listening.promise
    const address = server.address()
    if (address === null || typeof address === "string") {
        throw new Error("test server did not bind a TCP port")
    }
    const base = `http://127.0.0.1:${(address as AddressInfo).port}`

    return {
        geocodeQueries,
        forecastQueries,
        setGeocode(value) {
            geocode = value
        },
        setStatus(value) {
            status = value
        },
        client() {
            return new WeatherClient({
                geocodeURL: `${base}/v1/search`,
                forecastURL: `${base}/v1/forecast`,
            })
        },
        async close() {
            const closed = Promise.withResolvers<void>()
            server.close(() => closed.resolve())
            await closed.promise
        },
    }
}

function lastQuery(queries: URLSearchParams[]): URLSearchParams {
    const query = queries.at(-1)
    if (query === undefined) assert.fail("no request recorded")
    return query
}

function coordsOf(result: GeocodeResult): Coords {
    if (result.kind !== "ok") assert.fail(`expected a location, got ${result.kind}`)
    return result.coords
}

test("geocode", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    const coords = coordsOf(await server.client().geocode("Tokyo"))
    assert.equal(coords.lat, 35.6895)
    assert.equal(coords.lon, 139.6917)
    assert.equal(coords.tz, "Asia/Tokyo")
    assert.equal(coords.city, "Tokyo, Tokyo, Japan")
})

test("geocode timezone fallback", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    server.setGeocode({ results: [{ name: "Nowhere", latitude: 1.0, longitude: 2.0 }] })
    const coords = coordsOf(await server.client().geocode("Nowhere"))
    assert.equal(coords.tz, "auto")
})

test("geocode not found", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    server.setGeocode({ results: [] })
    assert.deepEqual(await server.client().geocode("Atlantis"), {
        kind: "not_found",
        query: "Atlantis",
        candidates: [],
    })
})

test("geocode qualifier", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    server.setGeocode({
        results: [
            {
                name: "Paris",
                admin1: "Île-de-France",
                country: "France",
                country_code: "FR",
                latitude: 48.85,
                longitude: 2.35,
            },
            {
                name: "Paris",
                admin1: "Texas",
                country: "United States",
                country_code: "US",
                latitude: 33.66,
                longitude: -95.55,
            },
        ],
    })
    const client = server.client()

    const texas = coordsOf(await client.geocode("Paris, Texas"))
    assert.equal(texas.city, "Paris, Texas, United States")
    assert.equal(server.geocodeQueries[0].get("name"), "Paris")
    assert.equal(server.geocodeQueries[0].get("count"), "10")
    assert.equal(server.geocodeQueries[0].get("countryCode"), null)

    const us = coordsOf(await client.geocode("Paris, us"))
    assert.equal(us.lat, 33.66)
    assert.equal(server.geocodeQueries[1].get("countryCode"), "US")

    assert.deepEqual(await client.geocode("Paris, Japan"), {
        kind: "not_found",
        query: "Paris, Japan",
        candidates: ["Paris, Île-de-France, France", "Paris, Texas, United States"],
    })
})

test("geocode ambiguity", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    const client = server.client()
    const paris = {
        name: "Paris",
        admin1: "Île-de-France",
        country: "France",
        country_code: "FR",
        population: 2138551,
        latitude: 48.85,
        longitude: 2.35,
    }
    const texas = {
        name: "Paris",
        admin1: "Texas",
        country: "United States",
        country_code: "US",
        population: 24782,
        latitude: 33.66,
        longitude: -95.55,
    }

    server.setGeocode({ results: [paris, texas] })
    assert.equal(coordsOf(await client.geocode("Paris")).lat, 48.85)
    assert.equal(server.geocodeQueries[0].get("count"), "10")

    server.setGeocode({ results: [paris, { ...texas, population: 1500000 }] })
    assert.deepEqual(await client.geocode("Paris"), {
        kind: "ambiguous",
        query: "Paris",
        candidates: ["Paris, Île-de-France, France", "Paris, Texas, United States"],
    })

    server.setGeocode({ results: [texas, { ...texas, admin1: "Tennessee", population: 10150 }] })
    assert.equal(coordsOf(await client.geocode("Paris")).lat, 33.66)

    server.setGeocode({
        results: [
            { name: "Chitwān", admin1: "Madhya Pradesh", country: "India", country_code: "IN" },
            { name: "Chitwangule", admin1: "Mtwara", country: "Tanzania", country_code: "TZ" },
        ],
    })
    const chitwan = await client.geocode("Chitwan")
    assert.equal(chitwan.kind, "ambiguous")
})


test("current conditions", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    const result = await server.client().currentConditions("Tokyo", Metric)
    assert.ok(!isWeatherError(result))
    assert.ok("temperature" in result)
    assert.equal(result.city, "Tokyo, Tokyo, Japan")
    assert.equal(result.temperature, 21.5)
    assert.equal(result.humidity_pct, 60)
    assert.equal(result.wind_speed, 12.3)
    assert.equal(result.wind_gusts, 18.9)
    assert.equal(result.precipitation, 0.2)
    assert.equal(result.weather_code, 2)
    assert.equal(result.uv_index, 4.5)
    assert.equal(result.pressure_hpa, 1012)
    assert.equal(result.sunrise, "2026-08-23T04:30:00")
    assert.equal(result.units, Metric)
})

test("current conditions unknown city", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    server.setGeocode({ results: [] })
    const result = await server.client().currentConditions("Atlantis", Metric)
    assert.ok(isWeatherError(result))
    assert.match(result.error, /Atlantis/)
})

test("location error lists matches", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    server.setGeocode({
        results: [
            { name: "Chitwān", admin1: "Madhya Pradesh", country: "India", country_code: "IN" },
            { name: "Chitwangule", admin1: "Mtwara", country: "Tanzania", country_code: "TZ" },
        ],
    })
    const client = server.client()

    const missing = await client.currentConditions("Chitwan, Nepal", Metric)
    assert.ok(isWeatherError(missing))
    assert.equal(
        missing.error,
        "could not find location: Chitwan, Nepal. Similar names: Chitwān, Madhya Pradesh, India; Chitwangule, Mtwara, Tanzania",
    )

    const ambiguous = await client.dailyForecast("Chitwan", 3, Metric)
    assert.ok(isWeatherError(ambiguous))
    assert.equal(
        ambiguous.error,
        "ambiguous location: Chitwan. Matches: Chitwān, Madhya Pradesh, India; Chitwangule, Mtwara, Tanzania",
    )
})

test("HTTP error", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    server.setStatus(503)
    const result = await server.client().currentConditions("Tokyo", Metric)
    assert.ok(isWeatherError(result))
    assert.equal(result.error, "weather service request failed (HTTP 503)")
})

test("forecast", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    const result = await server.client().dailyForecast("Tokyo", 3, Metric)
    assert.ok(!isWeatherError(result))
    assert.ok("forecast" in result)
    assert.equal(result.city, "Tokyo, Tokyo, Japan")
    assert.equal(result.forecast.length, 2)
    const day = result.forecast[1]
    assert.equal(day.date, "2026-08-25")
    assert.equal(day.high, 28)
    assert.equal(day.low, 21)
    assert.equal(day.rain_chance_pct, 80)
    assert.equal(day.wind_speed, 25)
    assert.equal(day.wind_gusts, 35)
    assert.equal(day.weather_code, 61)
    assert.equal(day.sunrise, "2026-08-25T04:31:00")
})

test("forecast days clamp", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    const client = server.client()
    await client.dailyForecast("Tokyo", normalizeDays(99.0), Metric)
    assert.equal(lastQuery(server.forecastQueries).get("forecast_days"), "7")
    await client.dailyForecast("Tokyo", normalizeDays(0.0), Metric)
    assert.equal(lastQuery(server.forecastQueries).get("forecast_days"), "1")
})

test("forecast imperial params", async (t) => {
    const server = await newServer()
    t.after(() => server.close())
    await server.client().dailyForecast("Tokyo", 3, Imperial)
    const query = lastQuery(server.forecastQueries)
    assert.equal(query.get("temperature_unit"), "fahrenheit")
    assert.equal(query.get("wind_speed_unit"), "mph")
    assert.equal(query.get("precipitation_unit"), "inch")
})

test("normalize days", () => {
    const cases: [unknown, number][] = [
        [5.0, 5],
        ["5", 5],
        [5.5, 3],
        ["x", 3],
        [null, 3],
        [99.0, 7],
        [0.0, 1],
    ]
    for (const [input, want] of cases) {
        assert.equal(normalizeDays(input), want)
    }
})
