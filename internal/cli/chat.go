package cli

import (
	"github.com/ernilambar/wxbot/internal/assistant"
)

// AssistantChat adapts *assistant.Assistant to Chat.
type AssistantChat struct {
	*assistant.Assistant
}

// Units returns the session units.
func (c AssistantChat) Units() string { return c.Assistant.Units }

var _ Chat = AssistantChat{}
