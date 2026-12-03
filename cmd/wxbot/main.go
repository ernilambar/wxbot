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
	settings, err := config.Resolve(env, "", "")
	if err != nil {
		_, _ = fmt.Fprintf(errOut, "Error: %s\n", err)
		return 1
	}

	if len(argv) > 0 && argv[0] == "status" {
		return status.Run(ctx, settings, out, nil)
	}

	args, err := cli.Parse(argv)
	if err != nil {
		_, _ = fmt.Fprintf(errOut, "Error: %s\n", err)
		return 1
	}

	units := args.Units
	if units == "" {
		units = settings.Units
	}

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
		stdin := ""
		if !inTTY {
			data, _ := io.ReadAll(in)
			stdin = strings.TrimSpace(string(data))
		}
		parts := []string{}
		if args.Prompt != "" {
			parts = append(parts, args.Prompt)
		}
		if stdin != "" {
			parts = append(parts, stdin)
		}
		prompt := strings.Join(parts, "\n\n")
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
	var f *os.File
	switch t := v.(type) {
	case *os.File:
		f = t
	case io.Reader:
		if file, ok := t.(*os.File); ok {
			f = file
		}
	}
	if f == nil {
		return false
	}
	return term.IsTerminal(int(f.Fd()))
}
