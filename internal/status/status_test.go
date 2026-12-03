package status

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/fatih/color"

	"github.com/ernilambar/wxbot/internal/config"
)

var env = map[string]string{
	config.EnvBaseURL: "https://api.groq.com/openai/v1",
	config.EnvModel:   "openai/gpt-oss-120b",
	config.EnvAPIKey:  "gsk_abcdefghijklmnopqrstuvwxyzPTAH",
}

type fakeBackend struct {
	models    []string
	listError error
	chatError error
}

func (f fakeBackend) ListModels(context.Context) ([]string, error) {
	if f.listError != nil {
		return nil, f.listError
	}
	return f.models, nil
}

func (f fakeBackend) Complete(context.Context, string) error { return f.chatError }

func init() { color.NoColor = true }

func TestMaskAPIKey(t *testing.T) {
	if got := MaskAPIKey("gsk_abcdefghijklmnopqrstuvwxyzPTAH"); got == nil || *got != "gsk…PTAH" {
		t.Errorf("mask = %v", got)
	}
	if got := MaskAPIKey("short-key"); got == nil || *got != "…" {
		t.Errorf("short mask = %v", got)
	}
	if MaskAPIKey("") != nil {
		t.Error("empty key should mask to nil")
	}
}

func TestRenderStatus(t *testing.T) {
	out := Render(env, nil, "", nil)
	for _, want := range []string{
		"Base URL   https://api.groq.com/openai/v1",
		"Model      openai/gpt-oss-120b",
		"API key    set (gsk…PTAH)",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestRenderSourceTags(t *testing.T) {
	out := Render(env, map[string]string{
		config.EnvBaseURL: "env",
		config.EnvModel:   "file",
	}, "/tmp/wxbot/config.toml (found)", nil)
	for _, want := range []string{
		"Config     /tmp/wxbot/config.toml (found)",
		"https://api.groq.com/openai/v1 (env)",
		"openai/gpt-oss-120b (file)",
		"set (gsk…PTAH)",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
	if strings.Contains(out, "set (gsk…PTAH) (") {
		t.Errorf("API key should have no source tag:\n%s", out)
	}
}

func TestRenderChecks(t *testing.T) {
	out := Render(env, nil, "", &Checks{
		Server:     &Check{Ok: true, MS: 336},
		Model:      &Check{Ok: true},
		Generation: &Check{Error: "boom"},
	})
	for _, want := range []string{"✓ Server reachable", "336ms", "✓ Model available", "✗ Generation works", "boom"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestRenderSkipsUnrunChecks(t *testing.T) {
	out := Render(env, nil, "", &Checks{Server: &Check{Error: "down"}})
	for _, want := range []string{"✗ Server reachable", "down", "– Model available skipped", "– Generation works skipped"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestRenderLocalBackendNoKey(t *testing.T) {
	out := Render(map[string]string{
		config.EnvBaseURL: "http://localhost:11434/v1",
		config.EnvModel:   "qwen3",
	}, nil, "", nil)
	if !strings.Contains(out, "API key    not set (local backend)") {
		t.Errorf("out:\n%s", out)
	}
}

func TestProbeAllPass(t *testing.T) {
	checks := Probe(context.Background(), fakeBackend{models: []string{"openai/gpt-oss-120b"}}, "openai/gpt-oss-120b")
	for name, c := range map[string]*Check{"server": checks.Server, "model": checks.Model, "generation": checks.Generation} {
		if c == nil || !c.Ok {
			t.Errorf("%s check = %+v", name, c)
		}
	}
}

func TestProbeUnreachableSkips(t *testing.T) {
	checks := Probe(context.Background(), fakeBackend{listError: errors.New("ECONNREFUSED")}, "qwen3")
	if checks.Server.Ok || !strings.Contains(checks.Server.Error, "ECONNREFUSED") {
		t.Errorf("server = %+v", checks.Server)
	}
	if checks.Model != nil || checks.Generation != nil {
		t.Error("dependent checks should be skipped")
	}
}

func TestProbeMissingModelStillGenerates(t *testing.T) {
	checks := Probe(context.Background(), fakeBackend{models: []string{"other"}}, "qwen3")
	if checks.Model.Ok || !strings.Contains(checks.Model.Error, "not listed") {
		t.Errorf("model = %+v", checks.Model)
	}
	if checks.Generation == nil || !checks.Generation.Ok {
		t.Errorf("generation = %+v", checks.Generation)
	}
}

func TestProbeGenerationError(t *testing.T) {
	checks := Probe(context.Background(), fakeBackend{models: []string{"qwen3"}, chatError: errors.New("model overloaded")}, "qwen3")
	if checks.Generation.Ok || !strings.Contains(checks.Generation.Error, "model overloaded") {
		t.Errorf("generation = %+v", checks.Generation)
	}
}

func TestRunMissingConfig(t *testing.T) {
	var buf bytes.Buffer
	code := Run(context.Background(), config.Settings{
		File:   "/tmp/wxbot/config.toml",
		Values: map[string]string{},
	}, &buf, func() Backend { t.Fatal("backend must not be created"); return nil })
	if code != 1 {
		t.Errorf("code = %d", code)
	}
	out := buf.String()
	if !strings.Contains(out, "Missing configuration: set ") || !strings.Contains(out, config.EnvBaseURL) {
		t.Errorf("out:\n%s", out)
	}
	if !strings.Contains(out, "/tmp/wxbot/config.toml (not found)") {
		t.Errorf("out:\n%s", out)
	}
}

func TestRunHealthyAndFailing(t *testing.T) {
	settings := config.Settings{
		File:   "/tmp/wxbot/config.toml",
		Loaded: true,
		Values: env,
	}
	var buf bytes.Buffer
	code := Run(context.Background(), settings, &buf, func() Backend {
		return fakeBackend{models: []string{env[config.EnvModel]}}
	})
	if code != 0 {
		t.Errorf("code = %d", code)
	}
	if !strings.Contains(buf.String(), "✓ Generation works") || !strings.Contains(buf.String(), "/tmp/wxbot/config.toml (found)") {
		t.Errorf("out:\n%s", buf.String())
	}

	failing := Run(context.Background(), settings, &buf, func() Backend {
		return fakeBackend{listError: errors.New("down")}
	})
	if failing != 1 {
		t.Errorf("failing code = %d", failing)
	}
}
