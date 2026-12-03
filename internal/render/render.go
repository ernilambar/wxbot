// Package render draws weather cards for the terminal.
package render

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/charmbracelet/x/ansi"
	"github.com/fatih/color"

	"github.com/ernilambar/wxbot/internal/weather"
)

var wmo = map[int]string{
	0: "☀️", 1: "🌤️", 2: "⛅", 3: "☁️", 45: "🌫️", 48: "🌫️",
	51: "🌦️", 53: "🌦️", 55: "🌦️", 56: "🌧️", 57: "🌧️",
	61: "🌧️", 63: "🌧️", 65: "🌧️", 66: "🌧️", 67: "🌧️",
	71: "🌨️", 73: "🌨️", 75: "🌨️", 77: "🌨️",
	80: "🌦️", 81: "🌧️", 82: "⛈️", 85: "🌨️", 86: "🌨️",
	95: "⛈️", 96: "⛈️", 99: "⛈️",
}

var wmoLabels = map[int]string{
	0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
	45: "Foggy", 48: "Foggy",
	51: "Drizzle", 53: "Drizzle", 55: "Drizzle",
	56: "Freezing drizzle", 57: "Freezing drizzle",
	61: "Light rain", 63: "Rain", 65: "Heavy rain",
	66: "Freezing rain", 67: "Freezing rain",
	71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
	80: "Rain showers", 81: "Rain showers", 82: "Violent showers",
	85: "Snow showers", 86: "Snow showers",
	95: "Thunderstorm", 96: "Thunderstorm, hail", 99: "Thunderstorm, hail",
}

// WMOIcon maps a WMO weather code to an emoji.
func WMOIcon(code, isDay int) string {
	if code == 0 && isDay == 0 {
		return "🌙"
	}
	if icon, ok := wmo[code]; ok {
		return icon
	}
	return "🌡️"
}

func weatherLabel(code int) string {
	if label, ok := wmoLabels[code]; ok {
		return label
	}
	return "Unknown"
}

var sparkGlyphs = []rune("▁▂▃▄▅▆▇█")

// Sparkline renders values as a bar chart.
func Sparkline(values []float64) string {
	if len(values) == 0 {
		return ""
	}
	lo, hi := values[0], values[0]
	for _, v := range values[1:] {
		lo = math.Min(lo, v)
		hi = math.Max(hi, v)
	}
	span := hi - lo
	if span == 0 {
		span = 1
	}
	var b strings.Builder
	for _, v := range values {
		idx := int(math.Round((v - lo) / span * 7))
		idx = min(7, max(0, idx))
		b.WriteRune(sparkGlyphs[idx])
	}
	return b.String()
}

func num(f *float64) float64 {
	if f == nil {
		return math.NaN()
	}
	return *f
}

// ColorTemp colors a temperature by its Celsius band, with a degree suffix.
func ColorTemp(temperature float64, units string) string {
	celsius := temperature
	if units == weather.Imperial {
		celsius = (temperature - 32) * 5 / 9
	}
	text := strconv.FormatFloat(temperature, 'f', -1, 64) + "°"
	var attr color.Attribute
	switch {
	case celsius <= -10:
		attr = color.FgBlue
	case celsius < 0:
		attr = color.FgCyan
	case celsius < 10:
		attr = color.FgGreen
	case celsius < 20:
		attr = color.FgYellow
	case celsius < 30:
		attr = color.FgMagenta
	default:
		attr = color.FgRed
	}
	return color.New(attr).Sprint(text)
}

func tempLabel(temp *float64, units string) string {
	if temp == nil {
		return "–"
	}
	value := strconv.FormatFloat(*temp, 'f', -1, 64)
	if units == weather.Imperial {
		return value + "°F"
	}
	return value + "°C"
}

func tempLabelColored(temp *float64, units string) string {
	if temp == nil {
		return "–"
	}
	suffix := "C"
	if units == weather.Imperial {
		suffix = "F"
	}
	return ColorTemp(*temp, units) + suffix
}

func windLabel(speed *float64, units string) string {
	if speed == nil {
		return "–"
	}
	value := fmtNum(speed)
	if units == weather.Imperial {
		return value + " mph"
	}
	return value + " km/h"
}

func precipitationLabel(amount *float64, units string) string {
	unit := "mm"
	if units == weather.Imperial {
		unit = "in"
	}
	return fmtNum(amount) + " " + unit
}

func uvLabel(uv *float64) string {
	if uv == nil {
		return ""
	}
	v := *uv
	label := "Extreme"
	switch {
	case v < 3:
		label = "Low"
	case v < 6:
		label = "Moderate"
	case v < 8:
		label = "High"
	case v < 11:
		label = "Very high"
	}
	return fmt.Sprintf("%s (%s)", label, fmtNum(uv))
}

// Fmt renders a number: integers as is, others with one decimal, nil as an
// em dash.
func Fmt(num *float64) string {
	return fmtNum(num)
}

func fmtNum(num *float64) string {
	if num == nil || math.IsNaN(*num) {
		return "—"
	}
	if *num == math.Trunc(*num) {
		return strconv.FormatInt(int64(*num), 10)
	}
	return strconv.FormatFloat(*num, 'f', 1, 64)
}

// FmtDate formats an ISO date as "Mon Jan 2". No timezone conversion: the
// date is a local calendar date from Open-Meteo.
func FmtDate(iso string) string {
	if iso == "" {
		return ""
	}
	d, err := time.Parse("2006-01-02", iso)
	if err != nil {
		return iso
	}
	return d.Format("Mon Jan 2")
}

// FmtTime formats an ISO datetime as "15:04".
func FmtTime(iso string) string {
	if iso == "" {
		return "—"
	}
	for _, layout := range []string{"2006-01-02T15:04:05", "2006-01-02T15:04", time.RFC3339} {
		if d, err := time.Parse(layout, iso); err == nil {
			return d.Format("15:04")
		}
	}
	return iso
}

func box(text string) string {
	lines := strings.Split(text, "\n")
	width := 0
	for i, line := range lines {
		lines[i] = "  " + line
		width = max(width, ansi.StringWidth(lines[i]))
	}
	bar := strings.Repeat("─", width)
	return bar + "\n" + strings.Join(lines, "\n") + "\n" + bar
}

func errorBox(err *weather.Error) string {
	return box(color.New(color.FgRed).Sprint("⚠️  " + err.Message))
}

func dayCode(code *int) int {
	if code == nil {
		return -1
	}
	return *code
}

// Current renders the full current-conditions card.
func Current(c *weather.Current) string {
	icon := WMOIcon(dayCode(c.WeatherCode), dayIsDay(c.IsDay))
	title := fmt.Sprintf("%s %s — %s", icon, color.New(color.Bold).Sprint(c.City), weatherLabel(dayCode(c.WeatherCode)))
	tempLine := tempLabelColored(c.Temperature, c.Units)
	if c.ApparentTemperature != nil {
		tempLine += fmt.Sprintf(" (feels like %s)", tempLabel(c.ApparentTemperature, c.Units))
	}
	humidity := "—"
	if c.HumidityPct != nil {
		humidity = fmtNum(c.HumidityPct)
	}
	lines := []string{
		title,
		tempLine,
		fmt.Sprintf("Humidity %s%% · Wind %s", humidity, windLabel(c.WindSpeed, c.Units)) +
			gusts(c.WindGusts, c.Units),
	}
	if c.Precipitation != nil {
		lines = append(lines, "Precipitation "+precipitationLabel(c.Precipitation, c.Units))
	}
	if c.CloudCoverPct != nil {
		lines = append(lines, fmt.Sprintf("Cloud cover %s%%", fmtNum(c.CloudCoverPct)))
	}
	if c.PressureHPa != nil {
		lines = append(lines, "Pressure "+fmtNum(c.PressureHPa)+" hPa")
	}
	if c.UVIndex != nil {
		lines = append(lines, "UV "+uvLabel(c.UVIndex))
	}
	if c.Sunrise != "" || c.Sunset != "" {
		lines = append(lines, fmt.Sprintf("🌅 %s  🌇 %s", FmtTime(c.Sunrise), FmtTime(c.Sunset)))
	}
	return box(strings.Join(lines, "\n"))
}

func gusts(g *float64, units string) string {
	if g == nil {
		return ""
	}
	return " (gusts " + windLabel(g, units) + ")"
}

func dayIsDay(isDay *int) int {
	if isDay == nil {
		return 1
	}
	return *isDay
}

// CurrentCompact renders a one-line current summary.
func CurrentCompact(c *weather.Current) string {
	feels := ""
	if c.ApparentTemperature != nil {
		feels = " (feels " + tempLabel(c.ApparentTemperature, c.Units) + ")"
	}
	parts := []string{
		"📍 " + c.City,
		fmt.Sprintf("%s %s%s", WMOIcon(dayCode(c.WeatherCode), dayIsDay(c.IsDay)), tempLabel(c.Temperature, c.Units), feels),
	}
	if c.HumidityPct != nil {
		parts = append(parts, "💧 "+fmtNum(c.HumidityPct)+"%")
	}
	if c.WindSpeed != nil {
		parts = append(parts, "💨 "+windLabel(c.WindSpeed, c.Units))
	}
	if c.UVIndex != nil {
		parts = append(parts, "☀️ UV "+fmtNum(c.UVIndex))
	}
	return color.New(color.Faint).Sprint(strings.Join(parts, " · "))
}

// Forecast renders the full forecast card.
func Forecast(f *weather.Forecast) string {
	high := make([]float64, len(f.Days))
	low := make([]float64, len(f.Days))
	for i, d := range f.Days {
		high[i] = num(d.High)
		low[i] = num(d.Low)
	}
	rows := []string{
		fmt.Sprintf("%s — %d-day forecast", color.New(color.Bold).Sprint(f.City), len(f.Days)),
		fmt.Sprintf("Temps   %s%s%s",
			color.New(color.Faint).Sprint(Sparkline(low)),
			strings.Repeat(" ", max(0, 10-len(low))),
			color.New(color.Faint).Sprint(Sparkline(high))),
		"",
	}
	for _, d := range f.Days {
		icon := WMOIcon(dayCode(d.WeatherCode), 1)
		rangeText := fmt.Sprintf("H %s · L %s", tempLabelColored(d.High, f.Units), tempLabelColored(d.Low, f.Units))
		rain := ""
		if d.RainChancePct != nil {
			rain = " · 🌧️ " + fmtNum(d.RainChancePct) + "%"
		}
		wind := ""
		if d.WindSpeed != nil {
			wind = " · 💨 " + windLabel(d.WindSpeed, f.Units)
		}
		rows = append(rows, fmt.Sprintf("%s %s  %s%s%s", icon, FmtDate(d.Date), rangeText, rain, wind))
	}
	return box(strings.Join(rows, "\n"))
}

// ForecastCompact renders a one-line forecast summary.
func ForecastCompact(f *weather.Forecast) string {
	days := make([]string, 0, len(f.Days))
	for _, d := range f.Days {
		days = append(days,
			fmt.Sprintf("%s %s %s/%s", FmtDate(d.Date), WMOIcon(dayCode(d.WeatherCode), 1), tempLabel(d.High, f.Units), tempLabel(d.Low, f.Units)))
	}
	return color.New(color.Faint).Sprintf("📍 %s — %d-day · %s", f.City, len(f.Days), strings.Join(days, "  "))
}

// Error renders a tool error. full chooses the red box over a dim line.
func Error(e *weather.Error, full bool) string {
	if full {
		return errorBox(e)
	}
	return color.New(color.Faint).Sprint("⚠️  " + e.Message)
}

// Result renders any weather result. compact picks the one-line forms.
func Result(result weather.Result, compact bool) string {
	switch r := result.(type) {
	case *weather.Current:
		if compact {
			return CurrentCompact(r)
		}
		return Current(r)
	case *weather.Forecast:
		if compact {
			return ForecastCompact(r)
		}
		return Forecast(r)
	case weather.Error:
		return Error(&r, !compact)
	case *weather.Error:
		return Error(r, !compact)
	}
	return fmt.Sprint(result)
}
