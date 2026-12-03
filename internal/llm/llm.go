// Package llm builds the OpenAI-compatible client from wxbot settings.
package llm

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/option"

	"github.com/ernilambar/wxbot/internal/config"
)

// Defaults when the environment carries no (valid) value.
const (
	DefaultTimeoutMS  = 30000
	DefaultMaxRetries = 2
)

// PlaceholderKey is sent when a local backend needs no API key. The SDK
// requires a non-empty key.
const PlaceholderKey = "not-needed"

// localHosts are hosts where OpenAI-compatible servers (Ollama, LM Studio,
// vLLM) run and ignore auth.
var localHosts = map[string]bool{
	"localhost": true,
	"127.0.0.1": true,
	"0.0.0.0":   true,
	"::1":       true,
}

// IsLocalBackend reports whether baseURL points at this machine.
func IsLocalBackend(baseURL string) bool {
	if baseURL == "" {
		return false
	}
	u, err := url.Parse(baseURL)
	if err != nil {
		return false
	}
	return localHosts[u.Hostname()]
}

// PositiveInt parses value as a positive integer, else returns fallback.
func PositiveInt(value string, fallback int) int {
	n, err := strconv.Atoi(value)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}

// TimeoutMS returns the effective request timeout.
func TimeoutMS(values map[string]string) int {
	return PositiveInt(values[config.EnvTimeoutMS], DefaultTimeoutMS)
}

// MaxRetries returns the effective retry count. Zero disables retries.
func MaxRetries(values map[string]string) int {
	n, err := strconv.Atoi(values[config.EnvMaxRetries])
	if err != nil || n < 0 {
		return DefaultMaxRetries
	}
	return n
}

// New builds the client. Base URL and key are always set explicitly so the
// SDK never falls back to OPENAI_API_KEY/OPENAI_BASE_URL.
func New(values map[string]string) openai.Client {
	key := values[config.EnvAPIKey]
	if key == "" && IsLocalBackend(values[config.EnvBaseURL]) {
		key = PlaceholderKey
	}
	return openai.NewClient(
		option.WithBaseURL(values[config.EnvBaseURL]),
		option.WithAPIKey(key),
		option.WithRequestTimeout(time.Duration(TimeoutMS(values))*time.Millisecond),
		option.WithMaxRetries(MaxRetries(values)),
	)
}

// Missing lists the env vars the model needs that are not set. The key is
// optional for local backends.
func Missing(values map[string]string) []string {
	required := []string{config.EnvBaseURL, config.EnvModel}
	if !IsLocalBackend(values[config.EnvBaseURL]) {
		required = append(required, config.EnvAPIKey)
	}
	var missing []string
	for _, name := range required {
		if values[name] == "" {
			missing = append(missing, name)
		}
	}
	return missing
}

// Validate returns the missing-configuration error, if any.
func Validate(values map[string]string) error {
	missing := Missing(values)
	if len(missing) == 0 {
		return nil
	}
	return fmt.Errorf(
		"missing required configuration: %s.\n"+
			"Set them as environment variables or in ~/.config/wxbot/config.toml, e.g.:\n"+
			"  export WXBOT_AI_BASE_URL=\"http://localhost:11434/v1\"\n"+
			"  export WXBOT_AI_API_KEY=\"your-api-key\"\n"+
			"  export WXBOT_AI_MODEL=\"qwen3\"",
		strings.Join(missing, ", "),
	)
}
