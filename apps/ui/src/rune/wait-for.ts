import { vi } from "vitest"

/**
 * How often to check. Under fake timers Vitest also advances them by this much at each check, and Windows
 * runs a short timer once a scheduler tick (about 16 ms), not after 2 ms: there fake time would fall far
 * behind the real timeout, and a sleep the check waits on would not end in time.
 */
const interval = () => (process.platform === "win32" && vi.isFakeTimers() ? 16 : 2)

// Rune patches usually arrive on the next turn. Keep Vitest's timeout and
// diagnostics without paying its 50 ms polling interval for each interaction.
export const waitFor: typeof vi.waitFor = (check, options) =>
	vi.waitFor(check, {
		interval: interval(),
		...(typeof options === "number" ? { timeout: options } : options),
	})
