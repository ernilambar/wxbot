// Command wxbot is the AI weather assistant CLI.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"

	"golang.org/x/term"

	"github.com/ernilambar/wxbot/internal/assistant"
	"github.com/ernilambar/wxbot/internal/cli"
	"github.com/ernilambar/wxbot/internal/config"
	"github.com/ernilambar/wxbot/internal/llm"
	"github.com/ernilambar/wxbot/internal/status"
)

// version is set at build time: -ldflags "-X main.version=0.2.0".
var version = "dev"

func main() {
	os.Exit(run(context.Background(), os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(ctx context.Context, argv []string, in io.Reader, out, errOut io.Writer) int {
	if slices.Contains(argv, "-v") || slices.Contains(argv, "--version") {
		_, _ = fmt.Fprintln(out, version)
		return 0
	}
	if slices.Contains(argv, "-h") || slices.Contains(argv, "--help") {
		_, _ = fmt.Fprintln(out, cli.Usage(version))
		return 0
	}

	env := config.Environment()

	if len(argv) > 0 && argv[0] == "status" {
		settings, err := config.Resolve(env, "", "")
		if err != nil {
			_, _ = fmt.Fprintf(errOut, "Error: %s\n", err)
			return 1
		}
		return status.Run(ctx, settings, out, nil)
	}

	args, err := cli.Parse(argv)
	if err != nil {
		_, _ = fmt.Fprintf(errOut, "Error: %s\n", err)
		return 1
	}

	// The --units flag goes to Resolve so it overrides (and skips validating)
	// the config file's [units] default.
	settings, err := config.Resolve(env, "", args.Units)
	if err != nil {
		_, _ = fmt.Fprintf(errOut, "Error: %s\n", err)
		return 1
	}
	units := settings.Units

	if err := llm.Validate(settings.Values); err != nil {
		_, _ = fmt.Fprintf(errOut, "Error: %s\n", err)
		return 1
	}

	inTTY := isTerminal(in)
	outTTY := isTerminal(out)
	errTTY := isTerminal(errOut)
	opts := cli.Options{In: in, Out: out, Err: errOut, InTTY: inTTY, OutTTY: outTTY, ErrTTY: errTTY}

	chat := cli.AssistantChat{Assistant: assistant.New(llm.New(settings.Values), settings.Values[config.EnvModel], units)}
	opts.Chat = chat
	opts.Spinner = true

	if args.Print {
		// stdin is read only when no prompt is given: an inherited stdin that
		// never closes (scripts, cron, ssh) would otherwise hang.
		prompt := args.Prompt
		if prompt == "" && !inTTY {
			data, _ := io.ReadAll(in)
			prompt = strings.TrimSpace(string(data))
		}
		if prompt == "" {
			_, _ = fmt.Fprintln(errOut, "Error: No prompt provided.")
			return 1
		}
		if err := cli.RunPrint(ctx, opts, prompt); err != nil {
			_, _ = fmt.Fprintf(errOut, "Error: %s\n", err)
			return 1
		}
		return 0
	}

	ready := `Weather assistant ready. Try "weather in Tokyo?" or "will I need an umbrella this weekend?" — /help for commands, quit to exit.`
	_, _ = fmt.Fprintf(out, "%s\n\n", ready)

	if err := cli.RunREPL(ctx, opts, args.Prompt); err != nil && !errors.Is(err, context.Canceled) {
		_, _ = fmt.Fprintf(errOut, "Error: %s\n", err)
		return 1
	}
	return 0
}

// isTerminal reports whether v is a terminal (false for pipes and files).
func isTerminal(v any) bool {
	f, ok := v.(*os.File)
	return ok && term.IsTerminal(int(f.Fd()))
}
