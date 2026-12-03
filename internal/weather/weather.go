// Package weather fetches current conditions and forecasts from Open-Meteo.
package weather

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Default endpoints.
const (
	GeocodeURL  = "https://geocoding-api.open-meteo.com/v1/search"
	ForecastURL = "https://api.open-meteo.com/v1/forecast"
)

// RequestTimeout bounds a single Open-Meteo request.
const RequestTimeout = 10 * time.Second

// Units values accepted from the model.
const (
	Metric   = "metric"
	Imperial = "imperial"
)

// Client calls Open-Meteo. Zero-value fields fall back to the defaults, so
// tests point it at an httptest.Server.
type Client struct {
	HTTP        *http.Client
	GeocodeURL  string
	ForecastURL string
}

// NewClient returns a Client with a 10s timeout and the real endpoints.
func NewClient() *Client {
	return &Client{HTTP: &http.Client{Timeout: RequestTimeout}}
}

func (c *Client) http() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return &http.Client{Timeout: RequestTimeout}
}

func (c *Client) geocodeURL() string {
	if c.GeocodeURL != "" {
		return c.GeocodeURL
	}
	return GeocodeURL
}

func (c *Client) forecastURL() string {
	if c.ForecastURL != "" {
		return c.ForecastURL
	}
	return ForecastURL
}

// Coords is a geocoded location.
type Coords struct {
	Lat  float64
	Lon  float64
	TZ   string
	City string
}

// Current is current conditions. Pointer fields are null-able in the API.
type Current struct {
	City                string   `json:"city"`
	Temperature         *float64 `json:"temperature"`
	ApparentTemperature *float64 `json:"apparent_temperature"`
	HumidityPct         *float64 `json:"humidity_pct"`
	WindSpeed           *float64 `json:"wind_speed"`
	WindDirection       *float64 `json:"wind_direction"`
	WindGusts           *float64 `json:"wind_gusts"`
	Precipitation       *float64 `json:"precipitation"`
	Rain                *float64 `json:"rain"`
	Showers             *float64 `json:"showers"`
	Snowfall            *float64 `json:"snowfall"`
	WeatherCode         *int     `json:"weather_code"`
	CloudCoverPct       *float64 `json:"cloud_cover_pct"`
	PressureHPa         *float64 `json:"pressure_hpa"`
	UVIndex             *float64 `json:"uv_index"`
	IsDay               *int     `json:"is_day"`
	Sunrise             string   `json:"sunrise,omitempty"`
	Sunset              string   `json:"sunset,omitempty"`
	Units               string   `json:"units"`
}

// Day is one forecast day.
type Day struct {
	Date          string   `json:"date"`
	High          *float64 `json:"high"`
	Low           *float64 `json:"low"`
	ApparentHigh  *float64 `json:"apparent_high"`
	ApparentLow   *float64 `json:"apparent_low"`
	RainChancePct *float64 `json:"rain_chance_pct"`
	Precipitation *float64 `json:"precipitation"`
	Rain          *float64 `json:"rain"`
	Showers       *float64 `json:"showers"`
	Snowfall      *float64 `json:"snowfall"`
	WeatherCode   *int     `json:"weather_code"`
	WindSpeed     *float64 `json:"wind_speed"`
	WindGusts     *float64 `json:"wind_gusts"`
	UVIndex       *float64 `json:"uv_index"`
	Sunrise       string   `json:"sunrise,omitempty"`
	Sunset        string   `json:"sunset,omitempty"`
}

// Forecast is a multi-day forecast.
type Forecast struct {
	City  string `json:"city"`
	Units string `json:"units"`
	Days  []Day  `json:"forecast"`
}

// Error is a tool error, returned to the model as JSON {"error": ...}.
type Error struct {
	Message string `json:"error"`
}

// Result is what a weather tool produced.
type Result = any

// fetchJSON GETs url and decodes the JSON body.
func (c *Client) fetchJSON(ctx context.Context, rawURL string) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(ctx, RequestTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, fmt.Errorf("weather service request failed: %w", err)
	}
	res, err := c.http().Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return nil, errors.New("weather service request timed out")
		}
		return nil, fmt.Errorf("weather service request failed: %w", err)
	}
	defer func() { _ = res.Body.Close() }()

	if res.StatusCode < 200 || res.StatusCode > 299 {
		return nil, fmt.Errorf("weather service request failed (HTTP %d)", res.StatusCode)
	}

	body, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, fmt.Errorf("weather service request failed: %w", err)
	}
	var data map[string]any
	if err := json.Unmarshal(body, &data); err != nil {
		return nil, errors.New("weather service returned an invalid response")
	}
	return data, nil
}

func locationLabel(loc map[string]any) string {
	var parts []string
	for _, key := range []string{"name", "admin1", "country"} {
		if s, ok := loc[key].(string); ok && s != "" {
			parts = append(parts, s)
		}
	}
	return strings.Join(parts, ", ")
}

// matchesQualifier reports whether a geocoding result matches a qualifier
// such as "Texas", "Nepal" or "US".
func matchesQualifier(loc map[string]any, qualifier string) bool {
	q := strings.ToLower(qualifier)
	if cc, _ := loc["country_code"].(string); strings.ToLower(cc) == q {
		return true
	}
	if len([]rune(q)) <= 2 {
		return false
	}
	for _, key := range []string{"admin1", "country"} {
		if s, _ := loc[key].(string); strings.Contains(strings.ToLower(s), q) {
			return true
		}
	}
	return false
}

func validateCity(city string) (string, error) {
	city = strings.TrimSpace(city)
	if city == "" {
		return "", errors.New("a non-empty city name is required")
	}
	return city, nil
}

// Geocode resolves a city (optionally with comma qualifiers) to coordinates.
// It returns nil when nothing matches.
func (c *Client) Geocode(ctx context.Context, city string) (*Coords, error) {
	city, err := validateCity(city)
	if err != nil {
		return nil, err
	}
	// Open-Meteo matches on the place name only, so "Paris, Texas" is searched
	// as "Paris" and the qualifiers pick among the same-named results.
	parts := strings.Split(city, ",")
	name := strings.TrimSpace(parts[0])
	var qualifiers []string
	for _, p := range parts[1:] {
		if p = strings.TrimSpace(p); p != "" {
			qualifiers = append(qualifiers, p)
		}
	}

	u, _ := url.Parse(c.geocodeURL())
	q := u.Query()
	q.Set("name", name)
	if len(qualifiers) > 0 {
		q.Set("count", "10")
	} else {
		q.Set("count", "1")
	}
	u.RawQuery = q.Encode()

	data, err := c.fetchJSON(ctx, u.String())
	if err != nil {
		return nil, err
	}
	results, _ := data["results"].([]any)
	if len(results) == 0 {
		return nil, nil
	}

	var loc map[string]any
	if len(qualifiers) > 0 {
		for _, r := range results {
			candidate, ok := r.(map[string]any)
			if !ok {
				continue
			}
			all := true
			for _, qual := range qualifiers {
				if !matchesQualifier(candidate, qual) {
					all = false
					break
				}
			}
			if all {
				loc = candidate
				break
			}
		}
	} else {
		loc, _ = results[0].(map[string]any)
	}
	if loc == nil {
		return nil, nil
	}

	lat, _ := loc["latitude"].(float64)
	lon, _ := loc["longitude"].(float64)
	tz, _ := loc["timezone"].(string)
	if tz == "" {
		tz = "auto"
	}
	label := locationLabel(loc)
	if label == "" {
		label = city
	}
	return &Coords{Lat: lat, Lon: lon, TZ: tz, City: label}, nil
}

// NormalizeUnits validates a model-supplied units value, falling back when it
// is not one of the enum values.
func NormalizeUnits(units, fallback string) string {
	if units == Metric || units == Imperial {
		return units
	}
	return fallback
}

// NormalizeDays clamps days to 1-7, defaulting to 3 when absent. Int-like
// numbers and strings are accepted (weak local models send strings).
func NormalizeDays(raw any) int {
	days := 3
	switch v := raw.(type) {
	case float64:
		if v == float64(int(v)) {
			days = int(v)
		}
	case int:
		days = v
	case string:
		if n, err := strconv.Atoi(strings.TrimSpace(v)); err == nil {
			days = n
		}
	}
	return min(7, max(1, days))
}

// setUnitParams adds the imperial unit overrides when needed.
func setUnitParams(q url.Values, units string) {
	if units == Imperial {
		q.Set("temperature_unit", "fahrenheit")
		q.Set("wind_speed_unit", "mph")
		q.Set("precipitation_unit", "inch")
	}
}

func floatPtr(m map[string]any, key string) *float64 {
	if v, ok := m[key].(float64); ok {
		return &v
	}
	return nil
}

func intPtr(m map[string]any, key string) *int {
	if v, ok := m[key].(float64); ok {
		i := int(v)
		return &i
	}
	return nil
}

func dailyString(daily map[string]any, key string, i int) string {
	arr, _ := daily[key].([]any)
	if i < len(arr) {
		if s, ok := arr[i].(string); ok {
			return s
		}
	}
	return ""
}

func dailyFloat(daily map[string]any, key string, i int) *float64 {
	arr, _ := daily[key].([]any)
	if i < len(arr) {
		if v, ok := arr[i].(float64); ok {
			return &v
		}
	}
	return nil
}

func dailyInt(daily map[string]any, key string, i int) *int {
	if v := dailyFloat(daily, key, i); v != nil {
		n := int(*v)
		return &n
	}
	return nil
}

// CurrentConditions fetches current weather for a city.
func (c *Client) CurrentConditions(ctx context.Context, city, units string) (Result, error) {
	coords, err := c.Geocode(ctx, city)
	if err != nil {
		return Error{Message: err.Error()}, nil
	}
	if coords == nil {
		return Error{Message: "could not find location: " + city}, nil
	}

	u, _ := url.Parse(c.forecastURL())
	q := u.Query()
	q.Set("latitude", strconv.FormatFloat(coords.Lat, 'g', -1, 64))
	q.Set("longitude", strconv.FormatFloat(coords.Lon, 'g', -1, 64))
	q.Set("timezone", coords.TZ)
	q.Set("current", "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,snowfall,weather_code,cloud_cover,pressure_msl,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index")
	setUnitParams(q, units)
	q.Set("daily", "sunrise,sunset")
	q.Set("forecast_days", "1")
	u.RawQuery = q.Encode()

	data, err := c.fetchJSON(ctx, u.String())
	if err != nil {
		return Error{Message: err.Error()}, nil
	}
	cur, ok := data["current"].(map[string]any)
	if !ok {
		return Error{Message: "weather service did not return current conditions"}, nil
	}
	daily, _ := data["daily"].(map[string]any)

	pressure := floatPtr(cur, "pressure_msl")
	if pressure == nil {
		pressure = floatPtr(cur, "surface_pressure")
	}
	return &Current{
		City:                coords.City,
		Temperature:         floatPtr(cur, "temperature_2m"),
		ApparentTemperature: floatPtr(cur, "apparent_temperature"),
		HumidityPct:         floatPtr(cur, "relative_humidity_2m"),
		WindSpeed:           floatPtr(cur, "wind_speed_10m"),
		WindDirection:       floatPtr(cur, "wind_direction_10m"),
		WindGusts:           floatPtr(cur, "wind_gusts_10m"),
		Precipitation:       floatPtr(cur, "precipitation"),
		Rain:                floatPtr(cur, "rain"),
		Showers:             floatPtr(cur, "showers"),
		Snowfall:            floatPtr(cur, "snowfall"),
		WeatherCode:         intPtr(cur, "weather_code"),
		CloudCoverPct:       floatPtr(cur, "cloud_cover"),
		PressureHPa:         pressure,
		UVIndex:             floatPtr(cur, "uv_index"),
		IsDay:               intPtr(cur, "is_day"),
		Sunrise:             dailyString(daily, "sunrise", 0),
		Sunset:              dailyString(daily, "sunset", 0),
		Units:               units,
	}, nil
}

// DailyForecast fetches a multi-day forecast for a city.
func (c *Client) DailyForecast(ctx context.Context, city string, days int, units string) (Result, error) {
	coords, err := c.Geocode(ctx, city)
	if err != nil {
		return Error{Message: err.Error()}, nil
	}
	if coords == nil {
		return Error{Message: "could not find location: " + city}, nil
	}

	u, _ := url.Parse(c.forecastURL())
	q := u.Query()
	q.Set("latitude", strconv.FormatFloat(coords.Lat, 'g', -1, 64))
	q.Set("longitude", strconv.FormatFloat(coords.Lon, 'g', -1, 64))
	q.Set("timezone", coords.TZ)
	q.Set("forecast_days", strconv.Itoa(min(7, max(1, days))))
	q.Set("daily", "temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_probability_max,precipitation_sum,rain_sum,showers_sum,snowfall_sum,weather_code,wind_speed_10m_max,wind_gusts_10m_max,uv_index_max,sunrise,sunset")
	setUnitParams(q, units)
	u.RawQuery = q.Encode()

	data, err := c.fetchJSON(ctx, u.String())
	if err != nil {
		return Error{Message: err.Error()}, nil
	}
	daily, _ := data["daily"].(map[string]any)
	times, _ := daily["time"].([]any)
	if len(times) == 0 {
		return Error{Message: "weather service did not return forecast data"}, nil
	}

	forecast := Forecast{City: coords.City, Units: units, Days: make([]Day, 0, len(times))}
	for i := range times {
		date, _ := times[i].(string)
		forecast.Days = append(forecast.Days, Day{
			Date:          date,
			High:          dailyFloat(daily, "temperature_2m_max", i),
			Low:           dailyFloat(daily, "temperature_2m_min", i),
			ApparentHigh:  dailyFloat(daily, "apparent_temperature_max", i),
			ApparentLow:   dailyFloat(daily, "apparent_temperature_min", i),
			RainChancePct: dailyFloat(daily, "precipitation_probability_max", i),
			Precipitation: dailyFloat(daily, "precipitation_sum", i),
			Rain:          dailyFloat(daily, "rain_sum", i),
			Showers:       dailyFloat(daily, "showers_sum", i),
			Snowfall:      dailyFloat(daily, "snowfall_sum", i),
			WeatherCode:   dailyInt(daily, "weather_code", i),
			WindSpeed:     dailyFloat(daily, "wind_speed_10m_max", i),
			WindGusts:     dailyFloat(daily, "wind_gusts_10m_max", i),
			UVIndex:       dailyFloat(daily, "uv_index_max", i),
			Sunrise:       dailyString(daily, "sunrise", i),
			Sunset:        dailyString(daily, "sunset", i),
		})
	}
	return &forecast, nil
}
