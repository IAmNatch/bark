/**
 * How eagerly Bark puts background tabs to sleep to free memory (Settings ▸ General): never unless the computer
 * runs low, as Firefox does; on its usual timers; or sooner, with fewer pages kept live. A sleeping tab
 * keeps its place, history and snapshot, and loads again when selected.
 */
import { Match, Schema } from "effect"

export const MemorySaver = Schema.Literals(["Off", "Balanced", "Maximum"])
export type MemorySaver = typeof MemorySaver.Type

export const MEMORY_SAVER: ReadonlyArray<MemorySaver> = MemorySaver.literals
export const DEFAULT_MEMORY_SAVER: MemorySaver = "Balanced"

export const memorySaverLabel = (mode: MemorySaver): string =>
	Match.value(mode).pipe(
		Match.when("Off", () => "Off"),
		Match.when("Balanced", () => "Balanced"),
		Match.when("Maximum", () => "Maximum"),
		Match.exhaustive,
	)

/** What the mode does, in a line for Settings. */
export const memorySaverDescription = (mode: MemorySaver): string =>
	Match.value(mode).pipe(
		Match.when("Off", () => "Tabs sleep only when the computer runs low on memory."),
		Match.when("Balanced", () => "Tabs you have not seen for an hour or two sleep, depending on memory."),
		Match.when("Maximum", () => "Tabs sleep after 30 minutes, and fewer stay open at once."),
		Match.exhaustive,
	)
