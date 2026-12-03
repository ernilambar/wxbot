// Package status implements `wxbot status`: configuration summary plus a
// backend probe.
package status

import (
	"context"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/fatih/color"
	"github.com/openai/openai-go/v3"

	"github.com/ernilambar/wxbot/internal/config"
	"github.com/ernilambar/wxbot/internal/llm"
)

const (
	configLabelWidth = 11
	checkLabelWidth  = 24
)

// MaskAPIKey keeps a recognisable prefix and suffix only.
func MaskAPIKey(key string) *string {
	if key == "" {
		return nil
	}
	if len(key) < 12 {
		return new("…")
	}
	masked := key[:3] + "…" + key[len(key)-4:]
	return &masked
}

// Check is one probe result. Ok false with an Error explains a failure.
type Check struct {
	Ok    bool
	MS    int64
	Error string
}

// Checks holds the probe results. A nil entry was skipped.
type Checks struct {
	Server     *Check
	Model      *Check
	Generation *Check
}

// Backend is the part of the client the probe needs.
type Backend interface {
	ListModels(ctx context.Context) ([]string, error)
	Complete(ctx context.Context, model string) error
}

// ClientBackend adapts an OpenAI client to Backend.
type ClientBackend struct {
	Client openai.Client
}

// ListModels returns the model ids the server reports.
func (b ClientBackend) ListModels(ctx context.Context) ([]string, error) {
	page, err := b.Client.Models.List(ctx)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(page.Data))
	for _, m := range page.Data {
		ids = append(ids, m.ID)
	}
	return ids, nil
}

// Complete asks for a tiny generation to prove the model answers.
func (b ClientBackend) Complete(ctx context.Context, model string) error {
	_, err := b.Client.Chat.Completions.New(ctx, openai.ChatCompletionNewParams{
		Model:     model,
		Messages:  []openai.ChatCompletionMessageParamUnion{openai.UserMessage("Reply with the single word: ok")},
		MaxTokens: openai.Int(16),
	})
	return err
}

// Probe checks server reachability (timed), model availability and
// generation (timed). A failed server check skips the dependent ones.
func Probe(ctx context.Context, backend Backend, model string) Checks {
	var checks Checks

	start := time.Now()
	ids, err := backend.ListModels(ctx)
	if err != nil {
		checks.Server = &Check{Error: err.Error()}
		return checks
	}
	checks.Server = &Check{Ok: true, MS: time.Since(start).Milliseconds()}

	found := false
	for _, id := range ids {
		if id == model {
			found = true
			break
		}
	}
	if found {
		checks.Model = &Check{Ok: true}
	} else {
		checks.Model = &Check{Error: "not listed by the server"}
	}

	start = time.Now()
	if err := backend.Complete(ctx, model); err != nil {
		checks.Generation = &Check{Error: err.Error()}
	} else {
		checks.Generation = &Check{Ok: true, MS: time.Since(start).Milliseconds()}
	}
	return checks
}

func configLine(label, value string) string {
	return color.New(color.Faint).Sprint(padRight(label, configLabelWidth)) + value
}

func padRight(s string, width int) string {
	if len(s) >= width {
		return s
	}
	return s + strings.Repeat(" ", width-len(s))
}

func checkLine(label string, check *Check) string {
	if check == nil {
		return fmt.Sprintf("%s %s %s", color.New(color.Faint).Sprint("–"), label, color.New(color.Faint).Sprint("skipped"))
	}
	mark := color.New(color.FgGreen).Sprint("✓")
	if !check.Ok {
		mark = color.New(color.FgRed).Sprint("✗")
	}
	line := mark + " " + padRight(label, checkLabelWidth)
	if check.MS > 0 {
		line += color.New(color.Faint).Sprintf("%dms", check.MS)
	}
	if !check.Ok && check.Error != "" {
		line = strings.TrimRight(line, " ") + " " + color.New(color.FgRed).Sprint(check.Error)
	}
	return strings.TrimRight(line, " ")
}

// APIKeyLabel describes the configured key without revealing it.
func APIKeyLabel(values map[string]string) string {
	key := values[config.EnvAPIKey]
	if key == "" {
		if llm.IsLocalBackend(values[config.EnvBaseURL]) {
			return "not set (local backend)"
		}
		return "not set"
	}
	masked := MaskAPIKey(key)
	return "set (" + *masked + ")"
}

func sourceTag(source string) string {
	if source == "" {
		return ""
	}
	return " " + color.New(color.Faint).Sprintf("(%s)", source)
}

// Render prints the configuration block and, when checks is non-nil, the
// probe results.
func Render(values, sources map[string]string, configFile string, checks *Checks) string {
	notSet := color.New(color.Faint).Sprint("not set")
	baseURL := values[config.EnvBaseURL]
	if baseURL == "" {
		baseURL = notSet
	}
	model := values[config.EnvModel]
	if model == "" {
		model = notSet
	}
	var lines []string
	if configFile != "" {
		lines = append(lines, configLine("Config", configFile))
	}
	lines = append(lines,
		configLine("Base URL", baseURL+sourceTag(sources[config.EnvBaseURL])),
		configLine("Model", model+sourceTag(sources[config.EnvModel])),
		configLine("API key", APIKeyLabel(values)+sourceTag(sources[config.EnvAPIKey])),
	)
	if checks != nil {
		lines = append(lines, "",
			checkLine("Server reachable", checks.Server),
			checkLine("Model available", checks.Model),
			checkLine("Generation works", checks.Generation),
		)
	}
	return strings.Join(lines, "\n")
}

// Run prints the status and returns the exit code.
func Run(ctx context.Context, settings config.Settings, out io.Writer, makeBackend func() Backend) int {
	values := settings.Values
	needsKey := !llm.IsLocalBackend(values[config.EnvBaseURL])
	var missing []string
	if values[config.EnvBaseURL] == "" {
		missing = append(missing, config.EnvBaseURL)
	}
	if values[config.EnvModel] == "" {
		missing = append(missing, config.EnvModel)
	}
	if needsKey && values[config.EnvAPIKey] == "" {
		missing = append(missing, config.EnvAPIKey)
	}

	found := "(not found)"
	if settings.Loaded {
		found = "(found)"
	}
	configFile := settings.File + " " + color.New(color.Faint).Sprint(found)

	if len(missing) > 0 {
		_, _ = fmt.Fprintln(out, Render(values, settings.Sources, configFile, nil))
		_, _ = fmt.Fprintln(out)
		_, _ = fmt.Fprintln(out, color.New(color.FgYellow).Sprintf("Missing configuration: set %s.", strings.Join(missing, ", ")))
		return 1
	}

	if makeBackend == nil {
		makeBackend = func() Backend { return ClientBackend{Client: llm.New(values)} }
	}
	checks := Probe(ctx, makeBackend(), values[config.EnvModel])
	_, _ = fmt.Fprintln(out, Render(values, settings.Sources, configFile, &checks))

	if !checks.Server.Ok || !checks.Model.Ok || !checks.Generation.Ok {
		return 1
	}
	return 0
}
