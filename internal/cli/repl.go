package cli

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"sync/atomic"
	"time"

	"github.com/briandowns/spinner"
	"github.com/ergochat/readline"
	"github.com/fatih/color"

	"github.com/ernilambar/wxbot/internal/assistant"
	"github.com/ernilambar/wxbot/internal/render"
	"github.com/ernilambar/wxbot/internal/weather"
)

// Chat is the conversation surface the REPL drives.
type Chat interface {
	AskStream(ctx context.Context, message string, ev assistant.Events) (string, error)
	Reset()
	SetUnits(units string)
	Units() string
}

// Options configures the interactive and one-shot modes.
type Options struct {
	In      io.Reader
	Out     io.Writer
	Err     io.Writer
	InTTY   bool
	OutTTY  bool
	ErrTTY  bool
	Chat    Chat
	Spinner bool
}

var (
	youLabel       = color.New(color.Bold, color.FgCyan)
	assistantLabel = color.New(color.Bold, color.FgGreen)
)

// RunPrint answers one prompt and exits. Cards are full boxes.
func RunPrint(ctx context.Context, opts Options, prompt string) error {
	w := NewWriter(opts.Out)
	ev := assistant.Events{
		OnDelta: func(text string) { w.WriteText(text) },
		OnToolResult: func(_ string, result weather.Result) {
			w.Block(render.Result(result, false))
		},
	}
	_, err := opts.Chat.AskStream(ctx, prompt, ev)
	w.EnsureNewline()
	return err
}

// RunREPL chats until quit/exit or EOF. initialPrompt is sent first and is
// never treated as a slash command.
func RunREPL(ctx context.Context, opts Options, initialPrompt string) error {
	if opts.InTTY {
		return replInteractive(ctx, opts, initialPrompt)
	}
	return replScanner(ctx, opts, initialPrompt)
}

// turn runs one assistant turn with the spinner and the assistant label.
func (o Options) turn(ctx context.Context, text string) error {
	w := NewWriter(o.Out)

	var sp *spinner.Spinner
	stop := func() {}
	if o.Spinner && o.ErrTTY {
		sp = spinner.New(spinner.CharSets[11], 100*time.Millisecond, spinner.WithWriter(o.Err))
		sp.Suffix = " Thinking…"
		sp.Start()
		stop = func() {
			if sp != nil {
				sp.Stop()
				sp = nil
			}
		}
	}
	defer func() { stop() }()

	labeled := false
	ev := assistant.Events{
		OnDelta: func(chunk string) {
			// Stop the spinner on the first event so streaming is visible.
			stop()
			prefix := ""
			if !labeled {
				prefix = assistantLabel.Sprint("Assistant:") + " "
				if w.MidLine() {
					prefix = "\n" + prefix
				}
				labeled = true
			}
			w.WriteText(prefix + chunk)
		},
		OnToolResult: func(_ string, result weather.Result) {
			stop()
			w.Block(render.Result(result, true))
		},
	}

	_, err := o.Chat.AskStream(ctx, text, ev)
	stop()
	w.EnsureNewline()
	return err
}

// handleLine processes one REPL line. It returns false to leave the loop.
func handleLine(ctx context.Context, opts Options, line string) (cont bool) {
	trimmed := strings.TrimSpace(line)
	switch strings.ToLower(trimmed) {
	case "quit", "exit":
		return false
	}
	if trimmed == "" {
		return true
	}
	if strings.HasPrefix(trimmed, "/") {
		cmd := strings.Fields(trimmed)[0]
		switch cmd {
		case "/help":
			_, _ = fmt.Fprintln(opts.Out, Help())
		case "/clear":
			opts.Chat.Reset()
			_, _ = fmt.Fprintln(opts.Out, "Conversation cleared.")
		case "/units":
			if opts.Chat.Units() == "metric" {
				opts.Chat.SetUnits("imperial")
				_, _ = fmt.Fprintln(opts.Out, "Units set to imperial (°F).")
			} else {
				opts.Chat.SetUnits("metric")
				_, _ = fmt.Fprintln(opts.Out, "Units set to metric (°C).")
			}
		default:
			_, _ = fmt.Fprintf(opts.Out, "Unknown command: %s. Type /help for a list.\n", cmd)
		}
		return true
	}
	if err := opts.turn(ctx, trimmed); err != nil {
		_, _ = fmt.Fprintln(opts.Err, red.Sprintf("Error: %s", err))
	}
	return true
}

// replScanner serves piped stdin. EOF ends the session without re-prompting.
func replScanner(ctx context.Context, opts Options, initialPrompt string) error {
	if initialPrompt != "" {
		_, _ = fmt.Fprintf(opts.Out, "%s %s\n", youLabel.Sprint("You:"), initialPrompt)
		if err := opts.turn(ctx, initialPrompt); err != nil {
			_, _ = fmt.Fprintln(opts.Err, red.Sprintf("Error: %s", err))
		}
	}
	scanner := bufio.NewScanner(opts.In)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		if !handleLine(ctx, opts, scanner.Text()) {
			break
		}
	}
	return scanner.Err()
}

// replInteractive serves a TTY with line editing and Ctrl+C handling.
func replInteractive(ctx context.Context, opts Options, initialPrompt string) error {
	rl, err := readline.NewFromConfig(&readline.Config{
		Prompt:                 youLabel.Sprint("You:") + " ",
		Stdin:                  opts.In,
		Stdout:                 opts.Out,
		Stderr:                 opts.Err,
		InterruptPrompt:        "^C",
		HistoryLimit:           -1,
		DisableAutoSaveHistory: true,
	})
	if err != nil {
		return err
	}
	defer func() { _ = rl.Close() }()

	// Ctrl+C during a turn cancels it; when idle it exits like the JS REPL.
	var turnCancel atomic.Pointer[context.CancelFunc]
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt)
	defer signal.Stop(sigCh)
	go func() {
		for range sigCh {
			if cancel := turnCancel.Load(); cancel != nil {
				(*cancel)()
				continue
			}
			_, _ = fmt.Fprintln(opts.Out, "\nBye!")
			os.Exit(0)
		}
	}()

	runTurn := func(text string) {
		turnCtx, cancel := context.WithCancel(ctx)
		turnCancel.Store(&cancel)
		if err := opts.turn(turnCtx, text); err != nil && !errors.Is(err, context.Canceled) {
			_, _ = fmt.Fprintln(opts.Err, red.Sprintf("Error: %s", err))
		}
		turnCancel.Store(nil)
		cancel()
	}

	if initialPrompt != "" {
		_, _ = fmt.Fprintf(opts.Out, "%s %s\n", youLabel.Sprint("You:"), initialPrompt)
		runTurn(initialPrompt)
	}

	for {
		line, err := rl.Readline()
		if errors.Is(err, readline.ErrInterrupt) {
			_, _ = fmt.Fprintln(opts.Out, "\nBye!")
			return nil
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		if !handleLine(ctx, opts, line) {
			return nil
		}
	}
}
