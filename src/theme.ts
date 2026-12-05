// The tui theme wxbot draws with: one role per meaning, so the TUI follows
// the terminal's palette.
import { defaultTheme, type Theme } from "tui"

export const wxbotTheme: Theme = {
    ...defaultTheme,
    primary: { fg: 6, bold: true },
    success: { fg: 2, bold: true },
    destructive: { fg: 1, bold: true },
    muted: { dim: true },
    highlight: { inverse: true },
    selected: { bold: true },
    code: { fg: 3 },
    link: { fg: 4, underline: true },
    heading: { bold: true },
    border: { fg: 8 },
    match: { fg: 0, bg: 3 },
}
