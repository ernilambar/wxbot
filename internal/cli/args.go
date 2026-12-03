// Package cli implements argument parsing, the REPL and print mode.
package cli

import (
	"fmt"

	"github.com/spf13/pflag"
)

// Args is the parsed command line.
type Args struct {
	// Units is the -u/--units choice; empty when not given.
	Units string
	// Prompt is the single positional argument.
	Prompt string
	// Print is -p/--print, the non-interactive mode.
	Print bool
}

// Parse parses argv (without the program name). pflag intersperses flags and
// positionals, so `wxbot "x" -u imperial` works.
func Parse(argv []string) (Args, error) {
	fs := pflag.NewFlagSet("wxbot", pflag.ContinueOnError)
	fs.SetOutput(nopWriter{})
	fs.Usage = func() {}
	units := fs.StringP("units", "u", "", "set units: imperial or metric")
	printMode := fs.BoolP("print", "p", false, "non-interactive mode: process prompt and exit")

	if err := fs.Parse(argv); err != nil {
		return Args{}, err
	}
	if *units != "" && *units != "metric" && *units != "imperial" {
		return Args{}, fmt.Errorf(`invalid argument %q for "-u, --units" flag: must be one of imperial, metric`, *units)
	}
	positional := fs.Args()
	if len(positional) > 1 {
		return Args{}, fmt.Errorf("prompt must be supplied as a single quoted string")
	}
	args := Args{Units: *units, Print: *printMode}
	if len(positional) == 1 {
		args.Prompt = positional[0]
	}
	return args, nil
}

type nopWriter struct{}

func (nopWriter) Write(p []byte) (int, error) { return len(p), nil }
