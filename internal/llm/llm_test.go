package llm

import (
	"strings"
	"testing"

	"github.com/ernilambar/wxbot/internal/config"
)

func TestLocalBackendNeedsNoAPIKey(t *testing.T) {
	err := Validate(map[string]string{
		config.EnvBaseURL: "http://localhost:11434/v1",
		config.EnvModel:   "qwen3",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestRemoteBackendRequiresAPIKey(t *testing.T) {
	err := Validate(map[string]string{
		config.EnvBaseURL: "https://api.example.com/v1",
		config.EnvModel:   "qwen3",
	})
	if err == nil || !strings.Contains(err.Error(), config.EnvAPIKey) {
		t.Fatalf("err = %v", err)
	}
}

func TestNothingConfigured(t *testing.T) {
	err := Validate(map[string]string{})
	if err == nil || !strings.Contains(err.Error(), config.EnvBaseURL) {
		t.Fatalf("err = %v", err)
	}
}

func TestIsLocalBackend(t *testing.T) {
	for _, url := range []string{
		"http://localhost:11434/v1",
		"http://127.0.0.1:1234/v1",
		"http://0.0.0.0:8000/v1",
		"http://[::1]:8080/v1",
	} {
		if !IsLocalBackend(url) {
			t.Errorf("%s should be local", url)
		}
	}
	for _, url := range []string{"", "https://api.example.com/v1", "not a url"} {
		if IsLocalBackend(url) {
			t.Errorf("%q should not be local", url)
		}
	}
}

func TestPositiveIntFallback(t *testing.T) {
	values := map[string]string{
		config.EnvTimeoutMS:  "abc",
		config.EnvMaxRetries: "-1",
	}
	if got := TimeoutMS(values); got != DefaultTimeoutMS {
		t.Errorf("timeout = %d", got)
	}
	if got := MaxRetries(values); got != DefaultMaxRetries {
		t.Errorf("retries = %d", got)
	}
	values[config.EnvTimeoutMS] = "45000"
	values[config.EnvMaxRetries] = "5"
	if TimeoutMS(values) != 45000 || MaxRetries(values) != 5 {
		t.Errorf("valid values not honored: %d/%d", TimeoutMS(values), MaxRetries(values))
	}
}

func TestZeroRetriesDisablesRetries(t *testing.T) {
	if got := MaxRetries(map[string]string{config.EnvMaxRetries: "0"}); got != 0 {
		t.Errorf("retries = %d, want 0", got)
	}
}
