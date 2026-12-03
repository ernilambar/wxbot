package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const sample = `
[ai]
base_url = "http://localhost:11434/v1"
api_key = "file-key"
model = "file-model"
timeout_ms = 45000
max_retries = 5

[units]
default = "imperial"
`

func writeTemp(t *testing.T, name, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestPathPrecedence(t *testing.T) {
	if got := Path(map[string]string{"WXBOT_CONFIG": "/tmp/custom.toml", "XDG_CONFIG_HOME": "/tmp/xdg"}); got != "/tmp/custom.toml" {
		t.Errorf("WXBOT_CONFIG: got %q", got)
	}
	if got := Path(map[string]string{"XDG_CONFIG_HOME": "/tmp/xdg"}); got != "/tmp/xdg/wxbot/config.toml" {
		t.Errorf("XDG: got %q", got)
	}
	if got := Path(map[string]string{"HOME": "/home/user"}); got != "/home/user/.config/wxbot/config.toml" {
		t.Errorf("home: got %q", got)
	}
}

func TestMissingFileIsNotAnError(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "nope.toml")
	f, err := Load(missing)
	if err != nil || f != nil {
		t.Fatalf("Load = %v, %v", f, err)
	}
	s, err := Resolve(map[string]string{}, missing, "")
	if err != nil {
		t.Fatal(err)
	}
	if s.Loaded {
		t.Error("expected Loaded false")
	}
	if len(s.Values) != 0 {
		t.Errorf("Values = %v", s.Values)
	}
}

func TestFileValuesFillUnsetSettings(t *testing.T) {
	file := writeTemp(t, "config.toml", sample)
	s, err := Resolve(map[string]string{}, file, "")
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		EnvBaseURL:    "http://localhost:11434/v1",
		EnvAPIKey:     "file-key",
		EnvModel:      "file-model",
		EnvTimeoutMS:  "45000",
		EnvMaxRetries: "5",
	}
	for k, v := range want {
		if s.Values[k] != v {
			t.Errorf("%s = %q, want %q", k, s.Values[k], v)
		}
	}
	if s.Units != Imperial {
		t.Errorf("Units = %q", s.Units)
	}
}

func TestEnvironmentOverridesFile(t *testing.T) {
	file := writeTemp(t, "config.toml", sample)
	s, err := Resolve(map[string]string{
		EnvModel:   "env-model",
		EnvBaseURL: "https://api.example.com/v1",
	}, file, "")
	if err != nil {
		t.Fatal(err)
	}
	if s.Values[EnvModel] != "env-model" || s.Values[EnvBaseURL] != "https://api.example.com/v1" {
		t.Errorf("Values = %v", s.Values)
	}
	if s.Values[EnvAPIKey] != "file-key" {
		t.Errorf("API key = %q", s.Values[EnvAPIKey])
	}
	want := map[string]string{
		EnvBaseURL:    SourceEnv,
		EnvAPIKey:     SourceFile,
		EnvModel:      SourceEnv,
		EnvTimeoutMS:  SourceFile,
		EnvMaxRetries: SourceFile,
	}
	for k, v := range want {
		if s.Sources[k] != v {
			t.Errorf("source %s = %q, want %q", k, s.Sources[k], v)
		}
	}
}

func TestUnitsPrecedence(t *testing.T) {
	file := writeTemp(t, "config.toml", sample)
	if s, _ := Resolve(map[string]string{}, file, Metric); s.Units != Metric || s.UnitsSource != SourceFlag {
		t.Errorf("flag: %q from %q", s.Units, s.UnitsSource)
	}
	if s, _ := Resolve(map[string]string{}, file, ""); s.Units != Imperial || s.UnitsSource != SourceFile {
		t.Errorf("file: %q from %q", s.Units, s.UnitsSource)
	}
	if s, _ := Resolve(map[string]string{}, "", ""); s.Units != Metric || s.UnitsSource != SourceDefault {
		t.Errorf("default: %q from %q", s.Units, s.UnitsSource)
	}
}

func TestMalformedTOMLNamesPath(t *testing.T) {
	bad := writeTemp(t, "bad.toml", "[ai\nbase_url = ")
	_, err := Load(bad)
	if err == nil {
		t.Fatal("expected error")
	}
	msg := err.Error()
	if !strings.Contains(msg, bad) || !strings.Contains(strings.ToLower(msg), "toml") {
		t.Errorf("error %q should name the path and TOML", msg)
	}
}

func TestInvalidUnitsDefaultRejected(t *testing.T) {
	bad := writeTemp(t, "units.toml", "[units]\ndefault = \"fahrenheit\"\n")
	_, err := Resolve(map[string]string{}, bad, "")
	if err == nil || !strings.Contains(err.Error(), `units.default "fahrenheit"`) {
		t.Fatalf("err = %v", err)
	}
}

func TestUnitsFlagOverridesInvalidDefault(t *testing.T) {
	bad := writeTemp(t, "units.toml", "[units]\ndefault = \"fahrenheit\"\n")
	s, err := Resolve(map[string]string{}, bad, Imperial)
	if err != nil {
		t.Fatal(err)
	}
	if s.Units != Imperial || s.UnitsSource != SourceFlag {
		t.Errorf("units = %q (%s)", s.Units, s.UnitsSource)
	}
}
