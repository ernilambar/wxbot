export type ColorName = "red" | "green" | "yellow" | "blue" | "magenta" | "cyan" | "default"

export interface Style {
    fg?: ColorName
    bold?: boolean
    dim?: boolean
}

export interface Span {
    text: string
    style?: Style
}

export type Line = Span[]

const FOREGROUND: Record<ColorName, number> = {
    red: 31,
    green: 32,
    yellow: 33,
    blue: 34,
    magenta: 35,
    cyan: 36,
    default: 39,
}

export function paint(text: string, style: Style | undefined, enabled: boolean): string {
    if (!enabled || style === undefined) return text
    const codes: number[] = []
    if (style.bold === true) codes.push(1)
    if (style.dim === true) codes.push(2)
    if (style.fg !== undefined) codes.push(FOREGROUND[style.fg])
    if (codes.length === 0) return text
    return `\x1b[${codes.join(";")}m${text}\x1b[0m`
}

export function serializeLine(line: Line, enabled: boolean): string {
    let text = ""
    for (const span of line) {
        text += paint(span.text, span.style, enabled)
    }
    return text
}

export function plainLine(line: Line): string {
    let text = ""
    for (const span of line) text += span.text
    return text
}

export function linesText(lines: Line[]): string {
    return lines.map(plainLine).join("\n")
}

export function linesAnsi(lines: Line[], enabled: boolean): string {
    return lines.map((line) => serializeLine(line, enabled)).join("\n")
}
