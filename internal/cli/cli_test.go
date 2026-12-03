package cli

import (
	"context"
	"strings"
	"testing"

	"github.com/ernilambar/wxbot/internal/assistant"
)

func TestRequiresQuotedPrompt(t *testing.T) {
	if _, err := Parse([]string{"weather", "in", "Tokyo"}); err == nil || !strings.Contains(err.Error(), "single quoted string") {
		t.Fatalf("err = %v", err)
	}
}

func TestParsesPromptAndUnits(t *testing.T) {
	cases := []struct {
		argv []string
		want Args
	}{
		{[]string{"weather in Tokyo"}, Args{Prompt: "weather in Tokyo"}},
		{[]string{"weather in Tokyo", "-u", "imperial"}, Args{Prompt: "weather in Tokyo", Units: "imperial"}},
		{[]string{"weather in Tokyo", "--units", "imperial"}, Args{Prompt: "weather in Tokyo", Units: "imperial"}},
		{[]string{"weather in Tokyo", "-p"}, Args{Prompt: "weather in Tokyo", Print: true}},
		{[]string{"weather in Tokyo", "--print"}, Args{Prompt: "weather in Tokyo", Print: true}},
		{[]string{"-p", "weather in Tokyo"}, Args{Prompt: "weather in Tokyo", Print: true}},
		{[]string{"-p", "forecast", "-u", "imperial"}, Args{Prompt: "forecast", Print: true, Units: "imperial"}},
	}
	for _, c := range cases {
		got, err := Parse(c.argv)
		if err != nil {
			t.Errorf("%v: %v", c.argv, err)
			continue
		}
		if got != c.want {
			t.Errorf("%v = %+v, want %+v", c.argv, got, c.want)
		}
	}
}

func TestInvalidUnits(t *testing.T) {
	if _, err := Parse([]string{"weather in Tokyo", "--units", "fahrenheit"}); err == nil {
		t.Fatal("expected an error")
	}
}

func TestUnknownOptionRejected(t *testing.T) {
	// yargs passed unknown options through; pflag rejects them, which is
	// deliberate: a typo should not be silently ignored.
	if _, err := Parse([]string{"weather in Tokyo", "--ai", "never"}); err == nil {
		t.Fatal("expected an error for an unknown flag")
	}
}

// fakeChat records calls and streams canned text.
type fakeChat struct {
	units   string
	replies []string
	asked   []string
	resets  int
}

func (f *fakeChat) AskStream(_ context.Context, msg string, ev assistant.Events) (string, error) {
	f.asked = append(f.asked, msg)
	reply := "reply"
	if len(f.replies) > 0 {
		reply = f.replies[0]
		f.replies = f.replies[1:]
	}
	if ev.OnDelta != nil {
		ev.OnDelta(reply)
	}
	return reply, nil
}
func (f *fakeChat) Reset()            { f.resets++ }
func (f *fakeChat) SetUnits(u string) { f.units = u }
func (f *fakeChat) Units() string     { return f.units }

func TestPipedREPL(t *testing.T) {
	chat := &fakeChat{units: "metric"}
	var out strings.Builder
	in := strings.NewReader("weather in Tokyo\n\n/units\n/clear\n/help\n/bogus\nquit\nignored\n")
	err := RunREPL(context.Background(), Options{In: in, Out: &out, Err: &out, Chat: chat}, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(chat.asked) != 1 || chat.asked[0] != "weather in Tokyo" {
		t.Errorf("asked = %v", chat.asked)
	}
	if chat.units != "imperial" {
		t.Errorf("units = %q", chat.units)
	}
	if chat.resets != 1 {
		t.Errorf("resets = %d", chat.resets)
	}
	text := out.String()
	for _, want := range []string{"Assistant:", "Units set to imperial", "Conversation cleared.", "Commands:", "Unknown command: /bogus"} {
		if !strings.Contains(text, want) {
			t.Errorf("missing %q in:\n%s", want, text)
		}
	}
}

func TestPipedEOFDoesNotHang(t *testing.T) {
	chat := &fakeChat{units: "metric"}
	var out strings.Builder
	// A turn then EOF without a quit line: the JS bug was re-prompting a
	// closed interface.
	in := strings.NewReader("weather in Tokyo\n")
	if err := RunREPL(context.Background(), Options{In: in, Out: &out, Err: &out, Chat: chat}, ""); err != nil {
		t.Fatal(err)
	}
	if len(chat.asked) != 1 {
		t.Errorf("asked = %v", chat.asked)
	}
}

func TestInitialPromptIsNotACommand(t *testing.T) {
	chat := &fakeChat{units: "metric"}
	var out strings.Builder
	in := strings.NewReader("quit\n")
	if err := RunREPL(context.Background(), Options{In: in, Out: &out, Err: &out, Chat: chat}, "/clear"); err != nil {
		t.Fatal(err)
	}
	if len(chat.asked) != 1 || chat.asked[0] != "/clear" {
		t.Errorf("asked = %v", chat.asked)
	}
	if chat.resets != 0 {
		t.Error("initial prompt must not run /clear")
	}
	if !strings.Contains(out.String(), "You: /clear") {
		t.Errorf("out:\n%s", out.String())
	}
}

func TestExitIsCaseInsensitive(t *testing.T) {
	chat := &fakeChat{}
	var out strings.Builder
	in := strings.NewReader("EXIT\nweather\n")
	if err := RunREPL(context.Background(), Options{In: in, Out: &out, Err: &out, Chat: chat}, ""); err != nil {
		t.Fatal(err)
	}
	if len(chat.asked) != 0 {
		t.Errorf("asked = %v", chat.asked)
	}
}

func TestWriterBlocks(t *testing.T) {
	var out strings.Builder
	w := NewWriter(&out)
	w.WriteText("text")
	w.Block("card")
	w.EnsureNewline()
	if got := out.String(); got != "text\ncard\n" {
		t.Errorf("got %q", got)
	}
	if w.MidLine() {
		t.Error("should end on a newline")
	}
}
