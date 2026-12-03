// Package config resolves wxbot settings from the TOML config file and the
// environment. Precedence: CLI flag > environment variable > config file >
// default.
package config

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/BurntSushi/toml"
)

// Env keys the AI backend reads, in display order.
const (
	EnvBaseURL    = "WXBOT_AI_BASE_URL"
	EnvAPIKey     = "WXBOT_AI_API_KEY"
	EnvModel      = "WXBOT_AI_MODEL"
	EnvTimeoutMS  = "WXBOT_TIMEOUT_MS"
	EnvMaxRetries = "WXBOT_MAX_RETRIES"
)

// Source tags say where a setting came from.
const (
	SourceEnv     = "env"
	SourceFile    = "file"
	SourceFlag    = "flag"
	SourceDefault = "default"
)

// Units values.
const (
	Metric   = "metric"
	Imperial = "imperial"
)

// envKeys maps a config file [ai] key to the environment variable it fills.
var envKeys = []struct {
	key string
	env string
}{
	{"base_url", EnvBaseURL},
	{"api_key", EnvAPIKey},
	{"model", EnvModel},
	{"timeout_ms", EnvTimeoutMS},
	{"max_retries", EnvMaxRetries},
}

// File is the parsed TOML config.
type File struct {
	AI struct {
		BaseURL    string `toml:"base_url"`
		APIKey     string `toml:"api_key"`
		Model      string `toml:"model"`
		TimeoutMS  *int64 `toml:"timeout_ms"`
		MaxRetries *int64 `toml:"max_retries"`
	} `toml:"ai"`
	Units struct {
		Default string `toml:"default"`
	} `toml:"units"`
}

// Settings is everything the CLI needs after the config file and environment
// are merged.
type Settings struct {
	// File is the config path that was consulted.
	File string
	// Loaded is true when the config file exists and parsed.
	Loaded bool
	// Values holds the effective WXBOT_* environment (file values included).
	Values map[string]string
	// Sources tags each WXBOT_* key with "env" or "file".
	Sources map[string]string
	// Units is the effective units value.
	Units string
	// UnitsSource tags Units with "flag", "file" or "default".
	UnitsSource string
}

// Path resolves the config file location: $WXBOT_CONFIG, else
// $XDG_CONFIG_HOME/wxbot/config.toml, else ~/.config/wxbot/config.toml.
// env is the process environment; nil means an empty one.
func Path(env map[string]string) string {
	if p := env["WXBOT_CONFIG"]; p != "" {
		return p
	}
	base := env["XDG_CONFIG_HOME"]
	if base == "" {
		home := env["HOME"]
		if home == "" {
			home, _ = os.UserHomeDir()
		}
		base = filepath.Join(home, ".config")
	}
	return filepath.Join(base, "wxbot", "config.toml")
}

// Load parses the TOML config file. It returns (nil, nil) when the file does
// not exist; a malformed file returns an error naming the path.
func Load(path string) (*File, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	var f File
	if _, err := toml.Decode(string(data), &f); err != nil {
		return nil, fmt.Errorf("invalid TOML in %s: %w", path, err)
	}
	return &f, nil
}

// fileValue renders a config value the way the environment would carry it.
func fileValue(v any) string {
	switch value := v.(type) {
	case string:
		return value
	case *int64:
		if value != nil {
			return strconv.FormatInt(*value, 10)
		}
	}
	return ""
}

// hasValue reports whether an optional config value is present.
func hasValue(v any) bool {
	switch value := v.(type) {
	case string:
		return value != ""
	case *int64:
		return value != nil
	}
	return false
}

// fileValues returns the config file's [ai] values keyed by env name.
func fileValues(f *File) map[string]string {
	out := map[string]string{}
	if f == nil {
		return out
	}
	raw := map[string]any{
		"base_url":    f.AI.BaseURL,
		"api_key":     f.AI.APIKey,
		"model":       f.AI.Model,
		"timeout_ms":  f.AI.TimeoutMS,
		"max_retries": f.AI.MaxRetries,
	}
	for _, k := range envKeys {
		if hasValue(raw[k.key]) {
			out[k.env] = fileValue(raw[k.key])
		}
	}
	return out
}

// Resolve merges the config file with the environment. file overrides the
// resolved path; units, when non-empty, is a CLI flag choice.
func Resolve(env map[string]string, file string, units string) (Settings, error) {
	if file == "" {
		file = Path(env)
	}
	cfg, err := Load(file)
	if err != nil {
		return Settings{}, err
	}

	fromFile := fileValues(cfg)
	values := map[string]string{}
	sources := map[string]string{}
	for _, k := range envKeys {
		if v := env[k.env]; v != "" {
			values[k.env] = v
			sources[k.env] = SourceEnv
		} else if v, ok := fromFile[k.env]; ok {
			values[k.env] = v
			sources[k.env] = SourceFile
		}
	}

	fileUnits := ""
	if cfg != nil {
		fileUnits = cfg.Units.Default
	}
	unitsSource := SourceDefault
	switch {
	case units != "":
		unitsSource = SourceFlag
	case fileUnits != "":
		unitsSource = SourceFile
	}
	if units == "" {
		units = fileUnits
	}
	if units == "" {
		units = Metric
	}
	if units != Metric && units != Imperial {
		return Settings{}, fmt.Errorf("invalid units.default %q in %s: expected metric or imperial", fileUnits, file)
	}

	return Settings{
		File:        file,
		Loaded:      cfg != nil,
		Values:      values,
		Sources:     sources,
		Units:       units,
		UnitsSource: unitsSource,
	}, nil
}

// Environment returns the process environment as a map.
func Environment() map[string]string {
	env := map[string]string{}
	for _, kv := range os.Environ() {
		if key, value, ok := strings.Cut(kv, "="); ok {
			env[key] = value
		}
	}
	return env
}
