package render

import (
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"
	"github.com/fatih/color"

	"github.com/ernilambar/wxbot/internal/weather"
)

func strip(s string) string { return ansi.Strip(s) }

func TestWMOIcon(t *testing.T) {
	cases := map[int]string{0: "☀️", 2: "⛅", 61: "🌧️", 95: "⛈️"}
	for code, want := range cases {
		if got := WMOIcon(code, 1); got != want {
			t.Errorf("WMOIcon(%d) = %q, want %q", code, got, want)
		}
	}
	if WMOIcon(0, 0) != "🌙" {
		t.Error("clear night should be a moon")
	}
	if WMOIcon(999, 1) != "🌡️" {
		t.Error("unknown code should fall back")
	}
}

func TestSparkline(t *testing.T) {
	out := Sparkline([]float64{1, 5, 3, 8, 2})
	if len([]rune(out)) != 5 || !strings.Contains(out, "▁") || !strings.Contains(out, "█") {
		t.Errorf("sparkline = %q", out)
	}
	if Sparkline([]float64{3, 3, 3}) != "▁▁▁" {
		t.Error("flat data should map to the lowest glyph")
	}
	if Sparkline(nil) != "" {
		t.Error("empty input should be empty")
	}
}

func TestColorTemp(t *testing.T) {
	t.Setenv("NO_COLOR", "")
	t.Setenv("TERM", "xterm")
	color.NoColor = false
	defer func() { color.NoColor = true }()
	if got := ColorTemp(-15, "metric"); got != "\x1b[34m-15°\x1b[0m" {
		t.Errorf("cold = %q", got)
	}
	if got := ColorTemp(25, "metric"); got != "\x1b[35m25°\x1b[0m" {
		t.Errorf("warm = %q", got)
	}
	if got := ColorTemp(35, "metric"); got != "\x1b[31m35°\x1b[0m" {
		t.Errorf("hot = %q", got)
	}
	// Bands are computed in Celsius even for imperial input.
	if strip(ColorTemp(95, "imperial")) != "95°" {
		t.Error("imperial should convert for the band")
	}
}

func sampleCurrent() *weather.Current {
	return &weather.Current{
		City:                "Tokyo",
		Temperature:         new(float64(21.5)),
		ApparentTemperature: new(float64(22.1)),
		HumidityPct:         new(float64(60)),
		WindSpeed:           new(float64(12.3)),
		WindGusts:           new(float64(18.9)),
		Precipitation:       new(float64(0.2)),
		WeatherCode:         new(int(2)),
		CloudCoverPct:       new(float64(45)),
		PressureHPa:         new(float64(1012)),
		UVIndex:             new(float64(4.5)),
		IsDay:               new(int(1)),
		Sunrise:             "2026-08-23T04:30:00",
		Sunset:              "2026-08-23T18:15:00",
		Units:               "metric",
	}
}

func TestCurrentCard(t *testing.T) {
	out := strip(Current(sampleCurrent()))
	for _, want := range []string{"Tokyo", "⛅", "feels like", "Humidity 60%", "gusts", "🌅", "🌇"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestCurrentError(t *testing.T) {
	out := strip(Result(weather.Error{Message: "Could not find location: X"}, false))
	if !strings.Contains(out, "⚠️") || !strings.Contains(out, "Could not find location") {
		t.Errorf("error card = %q", out)
	}
}

func TestCurrentImperial(t *testing.T) {
	c := sampleCurrent()
	c.Temperature = new(float64(68))
	c.ApparentTemperature = new(float64(66))
	c.Units = "imperial"
	out := strip(Current(c))
	if !strings.Contains(out, "68°F") || !strings.Contains(out, "66°F") {
		t.Errorf("imperial temps missing:\n%s", out)
	}
	if !strings.Contains(out, "Precipitation 0.2 in") {
		t.Errorf("imperial precipitation missing:\n%s", out)
	}
	if !strings.Contains(out, "12.3 mph") {
		t.Errorf("imperial wind missing:\n%s", out)
	}
}

func sampleForecast() *weather.Forecast {
	return &weather.Forecast{
		City:  "Tokyo",
		Units: "metric",
		Days: []weather.Day{
			{Date: "2026-08-24", High: new(float64(30)), Low: new(float64(22)), RainChancePct: new(float64(10)), WindSpeed: new(float64(15)), WeatherCode: new(int(0))},
			{Date: "2026-08-25", High: new(float64(28)), Low: new(float64(21)), RainChancePct: new(float64(80)), WindSpeed: new(float64(25)), WeatherCode: new(int(61))},
		},
	}
}

func TestForecastCard(t *testing.T) {
	out := strip(Forecast(sampleForecast()))
	for _, want := range []string{"Tokyo", "Temps", "🌧️ 80%", "☀️", "30°", "22°", "Mon Aug 24"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestForecastDateNotShifted(t *testing.T) {
	out := strip(Forecast(sampleForecast()))
	if strings.Contains(out, "Sun Aug 23") {
		t.Errorf("forecast date shifted a day:\n%s", out)
	}
}

func TestForecastImperial(t *testing.T) {
	fc := sampleForecast()
	fc.Units = "imperial"
	fc.Days = []weather.Day{{Date: "2026-08-24", High: new(float64(86)), Low: new(float64(72)), WeatherCode: new(int(0))}}
	out := strip(Forecast(fc))
	if !strings.Contains(out, "86°F") || !strings.Contains(out, "72°F") {
		t.Errorf("imperial forecast labels missing:\n%s", out)
	}
}

func TestCompactRenderers(t *testing.T) {
	c := sampleCurrent()
	c.Precipitation = nil
	c.CloudCoverPct = nil
	c.PressureHPa = nil
	c.Sunrise, c.Sunset = "", ""
	out := strip(CurrentCompact(c))
	for _, want := range []string{"Tokyo", "⛅", "21.5°C", "feels 22.1°C", "💧 60%"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in %q", want, out)
		}
	}
	if strings.Contains(out, "\n") || strings.Contains(out, "─") {
		t.Errorf("compact current should be one line: %q", out)
	}

	if got := strip(Result(weather.Error{Message: "nope"}, true)); !strings.Contains(got, "nope") {
		t.Errorf("compact error = %q", got)
	}

	fc := sampleForecast()
	fcOut := strip(ForecastCompact(fc))
	if !strings.Contains(fcOut, "Tokyo") || !strings.Contains(fcOut, "30°C/22°C") {
		t.Errorf("compact forecast = %q", fcOut)
	}
	if strings.Contains(fcOut, "\n") || strings.Contains(fcOut, "─") {
		t.Errorf("compact forecast should be one line: %q", fcOut)
	}
}

func TestFmt(t *testing.T) {
	cases := []struct {
		in   *float64
		want string
	}{
		{new(float64(1012)), "1012"},
		{new(float64(4.53)), "4.5"},
		{nil, "—"},
	}
	for _, c := range cases {
		if got := Fmt(c.in); got != c.want {
			t.Errorf("Fmt(%v) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestFmtDateAndTime(t *testing.T) {
	if got := FmtDate("2026-12-03"); got != "Thu Dec 3" {
		t.Errorf("FmtDate = %q", got)
	}
	if got := FmtDate("bogus"); got != "bogus" {
		t.Errorf("FmtDate fallback = %q", got)
	}
	if got := FmtTime("2026-08-23T04:30:00"); got != "04:30" {
		t.Errorf("FmtTime = %q", got)
	}
	if got := FmtTime(""); got != "—" {
		t.Errorf("FmtTime empty = %q", got)
	}
}

func TestBoxWidthMatchesContent(t *testing.T) {
	out := strip(box("☀️ Clear\nshort"))
	lines := strings.Split(out, "\n")
	barWidth := len([]rune(lines[0]))
	for _, line := range lines[1 : len(lines)-1] {
		if w := ansi.StringWidth(line); w > barWidth {
			t.Errorf("line %q wider than bar %d", line, barWidth)
		}
	}
	if len([]rune(lines[len(lines)-1])) != barWidth {
		t.Error("bars differ in width")
	}
}

func TestFmtTimeVariants(t *testing.T) {
	cases := map[string]string{
		"2026-12-03T06:33":     "06:33",
		"2026-12-03T06:33:00":  "06:33",
		"2026-12-03T06:33:00Z": "06:33",
	}
	for in, want := range cases {
		if got := FmtTime(in); got != want {
			t.Errorf("FmtTime(%q) = %q, want %q", in, got, want)
		}
	}
}
