// Package assistant runs the conversation: streamed completions, tool calls
// and history trimming.
package assistant

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/packages/param"

	"github.com/ernilambar/wxbot/internal/weather"
)

// SystemPrompt is sent first in every conversation.
const SystemPrompt = `You are a practical weather assistant. When answering:
- Use the tools to get real data; never guess numbers.
- Always call a tool for any weather question about a place, even a plain "weather in X".
- Each tool result is already shown to the user as a formatted weather card. Do not repeat its numbers or build tables. Only add interpretation and practical advice in 1-3 sentences.
- Translate raw numbers into practical advice (umbrella, jacket, sunscreen, whether it's good for outdoor plans).
- Remember city and date context from earlier in the conversation if the user doesn't repeat it.
- Answer directly and concisely. No filler, pleasantries, or sign-offs like "Enjoy your day!", "Have a nice day!", or "Let me know if you need anything else."`

// MaxConversationTurns is how many user turns are kept.
const MaxConversationTurns = 10

// Events receive streaming and tool output.
type Events struct {
	// OnDelta gets each streamed text chunk.
	OnDelta func(text string)
	// OnToolResult gets each finished tool's typed result.
	OnToolResult func(name string, result weather.Result)
}

// Assistant holds one conversation.
type Assistant struct {
	// Client is the OpenAI-compatible client.
	Client openai.Client
	// Model is the model name.
	Model string
	// Units is the session default for tool calls.
	Units string
	// Weather fetches tool data; nil means the real Open-Meteo client.
	Weather *weather.Client
	// Messages is the conversation history, starting with the system prompt.
	Messages []openai.ChatCompletionMessageParamUnion
}

// New returns an assistant with a fresh conversation.
func New(client openai.Client, model, units string) *Assistant {
	a := &Assistant{Client: client, Model: model, Units: units}
	a.Reset()
	return a
}

// SetUnits changes the session units.
func (a *Assistant) SetUnits(units string) { a.Units = units }

// Reset clears the conversation but keeps the units.
func (a *Assistant) Reset() {
	a.Messages = []openai.ChatCompletionMessageParamUnion{openai.SystemMessage(SystemPrompt)}
}

// TrimHistory keeps the system prompt and the most recent user turns.
func (a *Assistant) TrimHistory() {
	var userIndexes []int
	for i, m := range a.Messages {
		if m.OfUser != nil {
			userIndexes = append(userIndexes, i)
		}
	}
	if len(userIndexes) > MaxConversationTurns {
		start := userIndexes[len(userIndexes)-MaxConversationTurns]
		trimmed := []openai.ChatCompletionMessageParamUnion{a.Messages[0]}
		a.Messages = append(trimmed, a.Messages[start:]...)
	}
}

type pendingCall struct {
	ID        string
	Name      string
	Arguments string
}

// collectToolCallDeltas merges streamed tool-call fragments by index.
func collectToolCallDeltas(deltas []openai.ChatCompletionChunkChoiceDeltaToolCall, calls map[int64]*pendingCall) {
	for _, d := range deltas {
		call, ok := calls[d.Index]
		if !ok {
			call = &pendingCall{}
			calls[d.Index] = call
		}
		if d.ID != "" {
			call.ID = d.ID
		}
		if name := d.Function.Name; name != "" {
			// OpenAI sends the name once, in the first delta for a call. Some
			// OpenAI-compatible servers (Ollama, vLLM, LM Studio) resend the
			// full name on every delta; skip a fragment that is already the
			// tail of what we have.
			if !strings.HasSuffix(call.Name, name) {
				call.Name += name
			}
		}
		call.Arguments += d.Function.Arguments
	}
}

// orderedCalls returns the accumulated calls in index order.
func orderedCalls(calls map[int64]*pendingCall) []*pendingCall {
	indexes := make([]int64, 0, len(calls))
	for i := range calls {
		indexes = append(indexes, i)
	}
	slicesSortInt64(indexes)
	out := make([]*pendingCall, 0, len(indexes))
	for _, i := range indexes {
		out = append(out, calls[i])
	}
	return out
}

func slicesSortInt64(values []int64) {
	// Small slices: insertion sort keeps it dependency-free and stable.
	for i := 1; i < len(values); i++ {
		for j := i; j > 0 && values[j] < values[j-1]; j-- {
			values[j], values[j-1] = values[j-1], values[j]
		}
	}
}

func (a *Assistant) weatherClient() *weather.Client {
	if a.Weather != nil {
		return a.Weather
	}
	return weather.NewClient()
}

// runToolCall executes one tool call and appends its tool message.
func (a *Assistant) runToolCall(ctx context.Context, call *pendingCall, ev Events) error {
	name := call.Name
	args := map[string]any{}
	raw := strings.TrimSpace(call.Arguments)
	if raw == "" {
		raw = "{}"
	}
	if err := json.Unmarshal([]byte(raw), &args); err != nil || args == nil {
		return fmt.Errorf("model sent invalid arguments for %s", name)
	}

	city, _ := args["city"].(string)
	// Units always come from the session (flag, config or /units), never
	// from the model.
	units := a.Units
	client := a.weatherClient()

	var result weather.Result
	var err error
	switch name {
	case weather.ToolCurrent:
		result, err = client.CurrentConditions(ctx, city, units)
	case weather.ToolForecast:
		result, err = client.DailyForecast(ctx, city, weather.NormalizeDays(args["days"]), units)
	default:
		if name == "" {
			name = "unknown"
		}
		return fmt.Errorf("model requested unsupported tool: %s", name)
	}
	if err != nil {
		result = weather.Error{Message: err.Error()}
	}

	payload, err := json.Marshal(result)
	if err != nil {
		return err
	}
	a.Messages = append(a.Messages, openai.ToolMessage(string(payload), call.ID))
	if ev.OnToolResult != nil {
		ev.OnToolResult(name, result)
	}
	return nil
}

// stream runs one streamed completion, calling onDelta for text and
// accumulating tool calls.
func (a *Assistant) stream(ctx context.Context, withTools bool, onDelta func(string)) (string, map[int64]*pendingCall, error) {
	params := openai.ChatCompletionNewParams{
		Model:    a.Model,
		Messages: a.Messages,
	}
	if withTools {
		params.Tools = weather.Tools()
	}
	stream := a.Client.Chat.Completions.NewStreaming(ctx, params)
	defer func() { _ = stream.Close() }()

	var full strings.Builder
	calls := map[int64]*pendingCall{}
	for stream.Next() {
		chunk := stream.Current()
		for _, choice := range chunk.Choices {
			delta := choice.Delta
			if delta.Content != "" {
				full.WriteString(delta.Content)
				if onDelta != nil {
					onDelta(delta.Content)
				}
			}
			if len(delta.ToolCalls) > 0 {
				collectToolCallDeltas(delta.ToolCalls, calls)
			}
		}
	}
	if err := stream.Err(); err != nil {
		return full.String(), calls, err
	}
	return full.String(), calls, nil
}

// AskStream sends one user message and streams the reply. Tool calls run in
// between, followed by a tool-less completion for the final answer. A failed
// turn is dropped from the history, so a half-finished tool exchange never
// poisons later turns.
func (a *Assistant) AskStream(ctx context.Context, message string, ev Events) (_ string, err error) {
	before := len(a.Messages)
	defer func() {
		if err != nil {
			a.Messages = a.Messages[:before]
		}
	}()
	a.Messages = append(a.Messages, openai.UserMessage(message))

	full, calls, err := a.stream(ctx, true, ev.OnDelta)
	if err != nil {
		return full, err
	}

	if len(calls) == 0 {
		a.Messages = append(a.Messages, openai.ChatCompletionMessageParamOfAssistant(full))
		a.TrimHistory()
		return full, nil
	}

	toolCalls := make([]openai.ChatCompletionMessageToolCallUnionParam, 0, len(calls))
	ordered := orderedCalls(calls)
	for _, call := range ordered {
		toolCalls = append(toolCalls, openai.ChatCompletionMessageToolCallUnionParam{
			OfFunction: &openai.ChatCompletionMessageFunctionToolCallParam{
				ID: call.ID,
				Function: openai.ChatCompletionMessageFunctionToolCallFunctionParam{
					Name:      call.Name,
					Arguments: call.Arguments,
				},
			},
		})
	}
	a.Messages = append(a.Messages, openai.ChatCompletionMessageParamUnion{
		OfAssistant: &openai.ChatCompletionAssistantMessageParam{
			ToolCalls: toolCalls,
			Content:   openai.ChatCompletionAssistantMessageParamContentUnion{OfString: param.Null[string]()},
		},
	})

	for _, call := range ordered {
		if err := a.runToolCall(ctx, call, ev); err != nil {
			return "", err
		}
	}

	final, _, err := a.stream(ctx, false, ev.OnDelta)
	if err != nil {
		return final, err
	}
	a.Messages = append(a.Messages, openai.ChatCompletionMessageParamOfAssistant(final))
	a.TrimHistory()
	return final, nil
}
