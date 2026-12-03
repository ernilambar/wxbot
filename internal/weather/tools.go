package weather

import (
	"github.com/openai/openai-go/v3"
	"github.com/openai/openai-go/v3/shared"
)

// Tool names the model can call.
const (
	ToolCurrent  = "getCurrentWeather"
	ToolForecast = "getForecast"
)

// Tools returns the OpenAI tool definitions for the weather functions.
func Tools() []openai.ChatCompletionToolUnionParam {
	return []openai.ChatCompletionToolUnionParam{
		{OfFunction: &openai.ChatCompletionFunctionToolParam{
			Function: shared.FunctionDefinitionParam{
				Name:        ToolCurrent,
				Description: openai.String("Get current weather conditions for a city: temperature, feels-like, humidity, wind, gusts, precipitation, cloud cover, pressure, UV index, sunrise/sunset"),
				Parameters: shared.FunctionParameters{
					"type": "object",
					"properties": map[string]any{
						"city": map[string]any{
							"type":        "string",
							"description": `City name, optionally with region or country, e.g. "Paris, Texas"`,
						},
						"units": map[string]any{
							"type":        "string",
							"enum":        []string{Metric, Imperial},
							"description": "Temperature/wind/precipitation units. Omit to use default.",
						},
					},
					"required": []string{"city"},
				},
			},
		}},
		{OfFunction: &openai.ChatCompletionFunctionToolParam{
			Function: shared.FunctionDefinitionParam{
				Name:        ToolForecast,
				Description: openai.String("Get a multi-day weather forecast for a city, including daily high/low, rain chance and amount, snow, wind and gusts, UV index, weather code and sunrise/sunset"),
				Parameters: shared.FunctionParameters{
					"type": "object",
					"properties": map[string]any{
						"city": map[string]any{
							"type":        "string",
							"description": `City name, optionally with region or country, e.g. "Paris, Texas"`,
						},
						"days": map[string]any{
							"type":        "integer",
							"description": "Number of days to forecast, 1-7",
						},
						"units": map[string]any{
							"type":        "string",
							"enum":        []string{Metric, Imperial},
							"description": "Temperature/wind/precipitation units. Omit to use default.",
						},
					},
					"required": []string{"city"},
				},
			},
		}},
	}
}
