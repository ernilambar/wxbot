// Defines the OpenAI tool schemas the weather assistant exposes.
export const ToolCurrent = "getCurrentWeather"
export const ToolForecast = "getForecast"

export interface ToolFunction {
    name: string
    description: string
    parameters: {
        type: "object"
        properties: Record<string, unknown>
        required: string[]
    }
}

export interface ToolDefinition {
    type: "function"
    function: ToolFunction
}

export function weatherTools(): ToolDefinition[] {
    return [
        {
            type: "function",
            function: {
                name: ToolCurrent,
                description:
                    "Get current weather conditions for a city: temperature, feels-like, humidity, wind, gusts, precipitation, cloud cover, pressure, UV index, sunrise/sunset",
                parameters: {
                    type: "object",
                    properties: {
                        city: {
                            type: "string",
                            description: `City or town name, optionally with region or country, e.g. "Paris, Texas". Include the country when the user names one. For a district, use its main town. If the result lists matches, ask the user which one instead of guessing`,
                        },
                    },
                    required: ["city"],
                },
            },
        },
        {
            type: "function",
            function: {
                name: ToolForecast,
                description:
                    "Get a multi-day weather forecast for a city, including daily high/low, rain chance and amount, snow, wind and gusts, UV index, weather code and sunrise/sunset",
                parameters: {
                    type: "object",
                    properties: {
                        city: {
                            type: "string",
                            description: `City or town name, optionally with region or country, e.g. "Paris, Texas". Include the country when the user names one. For a district, use its main town. If the result lists matches, ask the user which one instead of guessing`,
                        },
                        days: {
                            type: "integer",
                            description: "Number of days to forecast, 1-7",
                        },
                    },
                    required: ["city"],
                },
            },
        },
    ]
}
