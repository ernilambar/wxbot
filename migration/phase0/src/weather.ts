// Phase 0 weather model. Real Open-Meteo calls arrive in Phase 1; this fixes
// the shape the card renders so the rendering gate is meaningful.
export interface CurrentWeather {
    city: string
    temperatureC: number
    apparentC: number
    humidityPct: number
    windKph: number
    weatherCode: number
    isDay: number
}

export function sampleWeather(city = "Tokyo, Tokyo, Japan"): CurrentWeather {
    return {
        city,
        temperatureC: 22,
        apparentC: 21,
        humidityPct: 54,
        windKph: 12,
        weatherCode: 1,
        isDay: 1,
    }
}
