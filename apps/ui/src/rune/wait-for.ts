import { vi } from "vitest"

// Rune patches usually arrive on the next turn. Keep Vitest's timeout and
// diagnostics without paying its 50 ms polling interval for each interaction.
export const waitFor: typeof vi.waitFor = (check, options) =>
	vi.waitFor(check, { interval: 2, ...(typeof options === "number" ? { timeout: options } : options) })
