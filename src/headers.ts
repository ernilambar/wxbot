// Provider-specific request headers for OpenAI-compatible backends.
// OpenCode routes and caches by conversation, so chat requests must carry a
// stable session id in x-opencode-session.

const OpenCodeHost = "opencode.ai"

function isOpenCode(baseURL: string): boolean {
    if (baseURL === "") return false
    try {
        const host = new URL(baseURL).hostname.toLowerCase()
        return host === OpenCodeHost || host.endsWith(`.${OpenCodeHost}`)
    } catch {
        return false
    }
}

/** Headers a provider needs beyond the standard OpenAI-compatible ones. */
export function providerHeaders(baseURL: string, sessionId: string): Record<string, string> {
    if (!isOpenCode(baseURL)) return {}
    return { "x-opencode-session": sessionId }
}
