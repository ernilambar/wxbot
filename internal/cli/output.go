package cli

import (
	"io"
	"strings"
)

// Writer tracks whether the last byte written was a newline, so blocks can
// start on a fresh line.
type Writer struct {
	Out  io.Writer
	last byte
}

// NewWriter wraps out.
func NewWriter(out io.Writer) *Writer { return &Writer{Out: out} }

// Write implements io.Writer.
func (w *Writer) Write(p []byte) (int, error) {
	n, err := w.Out.Write(p)
	if n > 0 {
		w.last = p[n-1]
	}
	return n, err
}

// WriteText writes text and remembers its last byte.
func (w *Writer) WriteText(text string) {
	if text == "" {
		return
	}
	_, _ = w.Write([]byte(text))
}

// MidLine reports whether the last written content continues mid-line.
func (w *Writer) MidLine() bool {
	return w.last != 0 && w.last != '\n'
}

// EnsureNewline terminates a line left open.
func (w *Writer) EnsureNewline() {
	if w.MidLine() {
		w.WriteText("\n")
	}
}

// Block writes a standalone block (e.g. a weather card) on its own line.
func (w *Writer) Block(text string) {
	trimmed := strings.TrimRight(text, "\n")
	var b strings.Builder
	if w.MidLine() {
		b.WriteString("\n")
	}
	b.WriteString(trimmed)
	b.WriteString("\n")
	w.WriteText(b.String())
}
