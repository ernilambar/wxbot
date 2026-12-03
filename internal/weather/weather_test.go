package weather

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
)

var geocodeResponse = map[string]any{
	"results": []any{
		map[string]any{
			"name":      "Tokyo",
			"admin1":    "Tokyo",
			"country":   "Japan",
			"latitude":  35.6895,
			"longitude": 139.6917,
			"timezone":  "Asia/Tokyo",
		},
	},
}

var currentResponse = map[string]any{
	"current": map[string]any{
		"temperature_2m":       21.5,
		"relative_humidity_2m": 60.0,
		"apparent_temperature": 22.1,
		"is_day":               1.0,
		"precipitation":        0.2,
		"rain":                 0.1,
		"showers":              0.1,
		"snowfall":             0.0,
		"weather_code":         2.0,
		"cloud_cover_pct":      45.0,
		"pressure_msl":         1012.0,
		"surface_pressure":     1010.0,
		"wind_speed_10m":       12.3,
		"wind_direction_10m":   220.0,
		"wind_gusts_10m":       18.9,
		"uv_index":             4.5,
	},
	"daily": map[string]any{
		"sunrise": []any{"2026-08-23T04:30:00"},
		"sunset":  []any{"2026-08-23T18:15:00"},
	},
}

var forecastResponse = map[string]any{
	"daily": map[string]any{
		"time":                          []any{"2026-08-24", "2026-08-25"},
		"temperature_2m_max":            []any{30.0, 28.0},
		"temperature_2m_min":            []any{22.0, 21.0},
		"apparent_temperature_max":      []any{31.0, 29.0},
		"apparent_temperature_min":      []any{23.0, 22.0},
		"precipitation_probability_max": []any{10.0, 80.0},
		"precipitation_sum":             []any{0.2, 5.5},
		"rain_sum":                      []any{0.2, 5.5},
		"showers_sum":                   []any{0.0, 0.0},
		"snowfall_sum":                  []any{0.0, 0.0},
		"weather_code":                  []any{0.0, 61.0},
		"wind_speed_10m_max":            []any{15.0, 25.0},
		"wind_gusts_10m_max":            []any{20.0, 35.0},
		"uv_index_max":                  []any{8.0, 3.0},
		"sunrise":                       []any{"2026-08-24T04:30:00", "2026-08-25T04:31:00"},
		"sunset":                        []any{"2026-08-24T18:14:00", "2026-08-25T18:12:00"},
	},
}

// server serves /v1/search and /v1/forecast and records forecast queries.
type server struct {
	*httptest.Server
	mu       sync.Mutex
	queries  []url.Values
	geocode  map[string]any
	forecast map[string]any
	status   int
}

func newServer(t *testing.T) *server {
	t.Helper()
	s := &server{geocode: geocodeResponse, forecast: forecastResponse}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.status != 0 {
			w.WriteHeader(s.status)
			return
		}
		switch r.URL.Path {
		case "/v1/search":
			_ = json.NewEncoder(w).Encode(s.geocode)
		case "/v1/forecast":
			s.mu.Lock()
			s.queries = append(s.queries, r.URL.Query())
			s.mu.Unlock()
			body := s.forecast
			if r.URL.Query().Get("daily") == "sunrise,sunset" {
				body = currentResponse
			}
			_ = json.NewEncoder(w).Encode(body)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *server) client() *Client {
	return &Client{
		HTTP:        http.DefaultClient,
		GeocodeURL:  s.URL + "/v1/search",
		ForecastURL: s.URL + "/v1/forecast",
	}
}

func (s *server) lastForecastQuery(t *testing.T) url.Values {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.queries) == 0 {
		t.Fatal("no forecast request recorded")
	}
	return s.queries[len(s.queries)-1]
}

func TestGeocode(t *testing.T) {
	s := newServer(t)
	coords, err := s.client().Geocode(context.Background(), "Tokyo")
	if err != nil {
		t.Fatal(err)
	}
	if coords.Lat != 35.6895 || coords.Lon != 139.6917 || coords.TZ != "Asia/Tokyo" {
		t.Errorf("coords = %+v", coords)
	}
	if coords.City != "Tokyo, Tokyo, Japan" {
		t.Errorf("city = %q", coords.City)
	}
}

func TestGeocodeTimezoneFallback(t *testing.T) {
	s := newServer(t)
	s.geocode = map[string]any{"results": []any{map[string]any{"name": "Nowhere", "latitude": 1.0, "longitude": 2.0}}}
	coords, err := s.client().Geocode(context.Background(), "Nowhere")
	if err != nil || coords.TZ != "auto" {
		t.Fatalf("coords = %+v, err = %v", coords, err)
	}
}

func TestGeocodeNotFound(t *testing.T) {
	s := newServer(t)
	s.geocode = map[string]any{"results": []any{}}
	coords, err := s.client().Geocode(context.Background(), "Atlantis")
	if err != nil || coords != nil {
		t.Fatalf("coords = %+v, err = %v", coords, err)
	}
}

func TestGeocodeQualifier(t *testing.T) {
	s := newServer(t)
	s.geocode = map[string]any{"results": []any{
		map[string]any{"name": "Paris", "admin1": "Île-de-France", "country": "France", "country_code": "FR", "latitude": 48.85, "longitude": 2.35},
		map[string]any{"name": "Paris", "admin1": "Texas", "country": "United States", "country_code": "US", "latitude": 33.66, "longitude": -95.55},
	}}
	var names []string
	var counts []string
	s.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		names = append(names, r.URL.Query().Get("name"))
		counts = append(counts, r.URL.Query().Get("count"))
		_ = json.NewEncoder(w).Encode(s.geocode)
	})
	client := s.client()
	coords, err := client.Geocode(context.Background(), "Paris, Texas")
	if err != nil || coords.City != "Paris, Texas, United States" {
		t.Fatalf("coords = %+v, err = %v", coords, err)
	}
	if names[0] != "Paris" || counts[0] != "10" {
		t.Errorf("query name=%q count=%q", names[0], counts[0])
	}
	if coords, _ := client.Geocode(context.Background(), "Paris, US"); coords.Lat != 33.66 {
		t.Errorf("US lat = %v", coords.Lat)
	}
	if coords, _ := client.Geocode(context.Background(), "Paris, Japan"); coords != nil {
		t.Errorf("expected nil, got %+v", coords)
	}
}

func TestCurrentConditions(t *testing.T) {
	s := newServer(t)
	res, err := s.client().CurrentConditions(context.Background(), "Tokyo", Metric)
	if err != nil {
		t.Fatal(err)
	}
	cur, ok := res.(*Current)
	if !ok {
		t.Fatalf("result = %T", res)
	}
	if cur.City != "Tokyo, Tokyo, Japan" || *cur.Temperature != 21.5 || *cur.HumidityPct != 60 {
		t.Errorf("current = %+v", cur)
	}
	if *cur.WindSpeed != 12.3 || *cur.WindGusts != 18.9 || *cur.Precipitation != 0.2 {
		t.Errorf("wind/precip = %+v", cur)
	}
	if *cur.WeatherCode != 2 || *cur.UVIndex != 4.5 || *cur.PressureHPa != 1012 {
		t.Errorf("code/uv/pressure = %+v", cur)
	}
	if cur.Sunrise != "2026-08-23T04:30:00" || cur.Units != Metric {
		t.Errorf("sunrise/units = %q/%q", cur.Sunrise, cur.Units)
	}
}

func TestCurrentUnknownCity(t *testing.T) {
	s := newServer(t)
	s.geocode = map[string]any{"results": []any{}}
	res, _ := s.client().CurrentConditions(context.Background(), "Atlantis", Metric)
	e, ok := res.(Error)
	if !ok || !strings.Contains(e.Message, "Atlantis") {
		t.Fatalf("result = %#v", res)
	}
}

func TestHTTPError(t *testing.T) {
	s := newServer(t)
	s.status = 503
	res, _ := s.client().CurrentConditions(context.Background(), "Tokyo", Metric)
	e, ok := res.(Error)
	if !ok || e.Message != "weather service request failed (HTTP 503)" {
		t.Fatalf("result = %#v", res)
	}
}

func TestForecast(t *testing.T) {
	s := newServer(t)
	res, err := s.client().DailyForecast(context.Background(), "Tokyo", 3, Metric)
	if err != nil {
		t.Fatal(err)
	}
	f, ok := res.(*Forecast)
	if !ok {
		t.Fatalf("result = %T", res)
	}
	if f.City != "Tokyo, Tokyo, Japan" || len(f.Days) != 2 {
		t.Fatalf("forecast = %+v", f)
	}
	d := f.Days[1]
	if d.Date != "2026-08-25" || *d.High != 28 || *d.Low != 21 || *d.RainChancePct != 80 {
		t.Errorf("day = %+v", d)
	}
	if *d.WindSpeed != 25 || *d.WindGusts != 35 || *d.WeatherCode != 61 || d.Sunrise != "2026-08-25T04:31:00" {
		t.Errorf("day extras = %+v", d)
	}
}

func TestForecastDaysClamp(t *testing.T) {
	s := newServer(t)
	c := s.client()
	_, _ = c.DailyForecast(context.Background(), "Tokyo", NormalizeDays(99.0), Metric)
	if got := s.lastForecastQuery(t).Get("forecast_days"); got != "7" {
		t.Errorf("days = %q", got)
	}
	_, _ = c.DailyForecast(context.Background(), "Tokyo", NormalizeDays(0.0), Metric)
	if got := s.lastForecastQuery(t).Get("forecast_days"); got != "1" {
		t.Errorf("days = %q", got)
	}
}

func TestForecastImperialParams(t *testing.T) {
	s := newServer(t)
	_, _ = s.client().DailyForecast(context.Background(), "Tokyo", 3, Imperial)
	q := s.lastForecastQuery(t)
	if q.Get("temperature_unit") != "fahrenheit" || q.Get("wind_speed_unit") != "mph" || q.Get("precipitation_unit") != "inch" {
		t.Errorf("units params = %v", q)
	}
}

func TestNormalizeDays(t *testing.T) {
	cases := []struct {
		in   any
		want int
	}{
		{5.0, 5},
		{"5", 5},
		{5.5, 3},
		{"x", 3},
		{nil, 3},
		{99.0, 7},
		{0.0, 1},
	}
	for _, c := range cases {
		if got := NormalizeDays(c.in); got != c.want {
			t.Errorf("NormalizeDays(%v) = %d, want %d", c.in, got, c.want)
		}
	}
}

func TestNormalizeUnits(t *testing.T) {
	if NormalizeUnits("celsius", Metric) != Metric {
		t.Error("invalid units should fall back")
	}
	if NormalizeUnits(Imperial, Metric) != Imperial {
		t.Error("valid units should pass through")
	}
}
