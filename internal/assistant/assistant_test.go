package assistant

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/option"

	"github.com/ernilambar/wxbot/internal/weather"
)

// fakeLLM serves SSE chat completions from a queue of canned responses.
type fakeLLM struct {
	*httptest.Server
	mu        sync.Mutex
	responses [][]map[string]any // per request: the delta maps to stream
	calls     int
}

func newFakeLLM(t *testing.T, responses ...[]map[string]any) *fakeLLM {
	t.Helper()
	f := &fakeLLM{responses: responses}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		idx := f.calls
		f.calls++
		f.mu.Unlock()
		if idx >= len(f.responses) {
			http.Error(w, "no more responses", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, delta := range f.responses[idx] {
			payload := map[string]any{
				"id":      "chunk",
				"object":  "chat.completion.chunk",
				"created": 1,
				"model":   "qwen3",
				"choices": []any{map[string]any{"index": 0, "delta": delta}},
			}
			data, _ := json.Marshal(payload)
			fmt.Fprintf(w, "data: %s\n\n", data)
		}
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeLLM) client() openai.Client {
	return openai.NewClient(
		option.WithBaseURL(f.URL+"/v1"),
		option.WithAPIKey("test-key"),
		option.WithMaxRetries(0),
	)
}

// weatherServer serves geocoding and forecast responses.
func weatherServer(t *testing.T) *httptest.Server {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/search":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"results": []any{map[string]any{
					"name": "Tokyo", "country": "Japan",
					"latitude": 35.0, "longitude": 139.0, "timezone": "Asia/Tokyo",
				}},
			})
		case "/v1/forecast":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"current": map[string]any{"temperature_2m": 20.0, "relative_humidity_2m": 50.0},
				"daily":   map[string]any{"sunrise": []any{}, "sunset": []any{}},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(s.Close)
	return s
}

func testAssistant(llm *fakeLLM, ws *httptest.Server, units string) *Assistant {
	a := New(llm.client(), "qwen3", units)
	a.Weather = &weather.Client{
		HTTP:        http.DefaultClient,
		GeocodeURL:  ws.URL + "/v1/search",
		ForecastURL: ws.URL + "/v1/forecast",
	}
	return a
}

// seq joins deltas into one streamed response.
func seq(deltas ...map[string]any) []map[string]any { return deltas }

func text(s string) map[string]any { return map[string]any{"content": s} }

func texts(ss ...string) []map[string]any {
	out := make([]map[string]any, 0, len(ss))
	for _, s := range ss {
		out = append(out, text(s))
	}
	return out
}

func toolCall(id, name, args string, index int) map[string]any {
	return map[string]any{
		"tool_calls": []any{map[string]any{
			"index":    index,
			"id":       id,
			"type":     "function",
			"function": map[string]any{"name": name, "arguments": args},
		}},
	}
}

func messageContent(t *testing.T, m openai.ChatCompletionMessageParamUnion) string {
	t.Helper()
	switch v := m.GetContent().AsAny().(type) {
	case *string:
		if v == nil {
			return ""
		}
		return *v
	}
	return ""
}

func TestStreamsTextDeltas(t *testing.T) {
	llm := newFakeLLM(t, texts("It ", "is ", "sunny."))
	a := testAssistant(llm, weatherServer(t), "metric")

	var streamed strings.Builder
	reply, err := a.AskStream(context.Background(), "Weather?", Events{OnDelta: func(s string) { streamed.WriteString(s) }})
	if err != nil {
		t.Fatal(err)
	}
	if reply != "It is sunny." || streamed.String() != "It is sunny." {
		t.Fatalf("reply = %q, streamed = %q", reply, streamed.String())
	}
	last := a.Messages[len(a.Messages)-1]
	if messageContent(t, last) != "It is sunny." {
		t.Errorf("last message = %q", messageContent(t, last))
	}
}

func TestAccumulatesSplitToolCall(t *testing.T) {
	llm := newFakeLLM(t,
		seq(
			toolCall("call_1", "getCurrent", `{"ci`, 0),
			toolCall("", "Weather", `ty":"Tokyo"}`, 0),
		),
		texts("Weather's fine."),
	)
	a := testAssistant(llm, weatherServer(t), "metric")

	var results []string
	reply, err := a.AskStream(context.Background(), "Weather in Tokyo?", Events{
		OnToolResult: func(name string, _ weather.Result) { results = append(results, name) },
	})
	if err != nil {
		t.Fatal(err)
	}
	if reply != "Weather's fine." {
		t.Errorf("reply = %q", reply)
	}
	if len(results) != 1 || results[0] != weather.ToolCurrent {
		t.Errorf("results = %v", results)
	}
	var toolMsg openai.ChatCompletionMessageParamUnion
	for _, m := range a.Messages {
		if m.OfTool != nil {
			toolMsg = m
		}
	}
	if toolMsg.OfTool == nil || toolMsg.OfTool.ToolCallID != "call_1" {
		t.Fatalf("tool message = %+v", toolMsg.OfTool)
	}
	if !strings.Contains(messageContent(t, toolMsg), "Tokyo") {
		t.Errorf("tool content = %q", messageContent(t, toolMsg))
	}
}

func TestResentToolNameIsDeduped(t *testing.T) {
	llm := newFakeLLM(t,
		seq(
			toolCall("call_1", "getCurrentWeather", `{"city":`, 0),
			toolCall("", "getCurrentWeather", `"Tokyo"}`, 0),
			toolCall("", "getCurrentWeather", "", 0),
		),
		texts("Done."),
	)
	a := testAssistant(llm, weatherServer(t), "metric")
	reply, err := a.AskStream(context.Background(), "Weather in Tokyo?", Events{})
	if err != nil {
		t.Fatal(err)
	}
	if reply != "Done." {
		t.Errorf("reply = %q", reply)
	}
	for _, m := range a.Messages {
		if m.OfTool != nil && !strings.Contains(messageContent(t, m), "Tokyo") {
			t.Errorf("tool content = %q", messageContent(t, m))
		}
	}
}

func TestTwoToolCalls(t *testing.T) {
	llm := newFakeLLM(t,
		seq(
			toolCall("call_1", "getCurrentWeather", `{"city":"Tokyo"}`, 0),
			toolCall("call_2", "getForecast", `{"city":"Tokyo","days":2}`, 1),
		),
		texts("Both done."),
	)
	a := testAssistant(llm, weatherServer(t), "metric")
	var names []string
	if _, err := a.AskStream(context.Background(), "Weather and forecast?", Events{
		OnToolResult: func(name string, _ weather.Result) { names = append(names, name) },
	}); err != nil {
		t.Fatal(err)
	}
	if len(names) != 2 || names[0] != weather.ToolCurrent || names[1] != weather.ToolForecast {
		t.Errorf("names = %v", names)
	}
}

func TestUnknownTool(t *testing.T) {
	llm := newFakeLLM(t, seq(toolCall("bad", "unknownTool", "{}", 0)))
	a := testAssistant(llm, weatherServer(t), "metric")
	_, err := a.AskStream(context.Background(), "weather?", Events{})
	if err == nil || !strings.Contains(err.Error(), "unsupported tool: unknownTool") {
		t.Fatalf("err = %v", err)
	}
}

func TestMalformedArgs(t *testing.T) {
	llm := newFakeLLM(t, seq(toolCall("bad", "getCurrentWeather", "{", 0)))
	a := testAssistant(llm, weatherServer(t), "metric")
	_, err := a.AskStream(context.Background(), "weather?", Events{})
	if err == nil || !strings.Contains(err.Error(), "invalid arguments for getCurrentWeather") {
		t.Fatalf("err = %v", err)
	}
}

func TestArrayArgsRejected(t *testing.T) {
	llm := newFakeLLM(t, seq(toolCall("bad", "getCurrentWeather", `["x"]`, 0)))
	a := testAssistant(llm, weatherServer(t), "metric")
	_, err := a.AskStream(context.Background(), "weather?", Events{})
	if err == nil || !strings.Contains(err.Error(), "invalid arguments") {
		t.Fatalf("err = %v", err)
	}
}

func TestFailedTurnLeavesHistoryClean(t *testing.T) {
	llm := newFakeLLM(t,
		seq(toolCall("bad", "unknownTool", "{}", 0)),
		texts("ok"),
	)
	a := testAssistant(llm, weatherServer(t), "metric")
	if _, err := a.AskStream(context.Background(), "weather?", Events{}); err == nil {
		t.Fatal("expected an error")
	}
	if len(a.Messages) != 1 {
		t.Fatalf("failed turn left %d messages, want only the system prompt", len(a.Messages))
	}
	reply, err := a.AskStream(context.Background(), "hello", Events{})
	if err != nil || reply != "ok" {
		t.Fatalf("next turn: reply = %q, err = %v", reply, err)
	}
	if len(a.Messages) != 3 || a.Messages[1].OfUser == nil || a.Messages[2].OfAssistant == nil {
		t.Errorf("messages = %+v", a.Messages)
	}
}

func TestModelUnitsIgnored(t *testing.T) {
	llm := newFakeLLM(t,
		seq(toolCall("c1", "getCurrentWeather", `{"city":"Tokyo","units":"metric"}`, 0)),
		texts("ok"),
	)
	a := testAssistant(llm, weatherServer(t), "imperial")
	var units string
	collect := func(_ string, result weather.Result) {
		if cur, ok := result.(*weather.Current); ok {
			units = cur.Units
		}
	}
	if _, err := a.AskStream(context.Background(), "weather?", Events{OnToolResult: collect}); err != nil {
		t.Fatal(err)
	}
	if units != "imperial" {
		t.Errorf("units = %q, want the session's imperial", units)
	}
}

func TestSetUnitsAffectsToolCalls(t *testing.T) {
	llm := newFakeLLM(t,
		seq(toolCall("c1", "getCurrentWeather", `{"city":"Tokyo"}`, 0)),
		texts("ok"),
		seq(toolCall("c2", "getCurrentWeather", `{"city":"Tokyo"}`, 0)),
		texts("ok"),
	)
	a := testAssistant(llm, weatherServer(t), "metric")
	var seen []string
	collect := func(_ string, result weather.Result) {
		if cur, ok := result.(*weather.Current); ok {
			seen = append(seen, cur.Units)
		}
	}
	if _, err := a.AskStream(context.Background(), "weather?", Events{OnToolResult: collect}); err != nil {
		t.Fatal(err)
	}
	a.SetUnits("imperial")
	if _, err := a.AskStream(context.Background(), "weather again?", Events{OnToolResult: collect}); err != nil {
		t.Fatal(err)
	}
	if len(seen) != 2 || seen[0] != "metric" || seen[1] != "imperial" {
		t.Errorf("units = %v", seen)
	}
}

func TestResetKeepsUnits(t *testing.T) {
	llm := newFakeLLM(t)
	a := New(llm.client(), "qwen3", "imperial")
	a.Messages = append(a.Messages, openai.UserMessage("hi"))
	a.Reset()
	if len(a.Messages) != 1 || a.Messages[0].OfSystem == nil {
		t.Fatalf("messages = %+v", a.Messages)
	}
	if a.Units != "imperial" {
		t.Errorf("units = %q", a.Units)
	}
}

func TestTrimHistory(t *testing.T) {
	responses := make([][]map[string]any, 11)
	for i := range responses {
		responses[i] = texts("ok")
	}
	llm := newFakeLLM(t, responses...)
	a := testAssistant(llm, weatherServer(t), "metric")
	for i := range 11 {
		if _, err := a.AskStream(context.Background(), fmt.Sprintf("message %d", i), Events{}); err != nil {
			t.Fatal(err)
		}
	}
	users := 0
	for _, m := range a.Messages {
		if m.OfUser != nil {
			users++
		}
	}
	if users != MaxConversationTurns {
		t.Errorf("user turns = %d", users)
	}
	if got := messageContent(t, a.Messages[1]); got != "message 1" {
		t.Errorf("first kept message = %q", got)
	}
}
