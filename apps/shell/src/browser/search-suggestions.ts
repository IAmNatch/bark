/**
 * The palette's search suggestions: the search engine asked what it suggests for the palette's text once
 * typing settles (`SearchSuggest`), and the answer sent to the palette's view while it still stands. Only
 * when the user turned suggestions on, and never for the Private profile or for an address.
 */
import type { LayoutPrefs } from "@bark/browser-state/layout-prefs"
import type { Page } from "@bark/engine"
import { asksSuggestionsFor, Channel, Overlay, type SearchEngine, SuggestedSearches } from "@bark/protocol"
import { Effect, Fiber, Schema } from "effect"
import { SearchSuggest } from "../search-suggest.ts"

const encodeSuggestedSearches = Schema.encodeSync(SuggestedSearches)

/** How long the palette's text must stay as it is before the engine is asked about it. */
const SUGGEST_AFTER = "200 millis"

export interface SearchSuggestionsOptions {
	readonly prefs: () => LayoutPrefs
	/** Whether the profile on screen is Private, which never sends what it types. */
	readonly isPrivate: () => boolean
	readonly currentOverlay: () => Overlay | null
	/** The overlay's view, where the palette is. */
	readonly overlayPage: () => Page
	readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
}

export const makeSearchSuggestions = Effect.fn("Browser.makeSearchSuggestions")(function* (
	options: SearchSuggestionsOptions,
) {
	const searchSuggest = yield* SearchSuggest
	const { prefs, runFork } = options
	/** The engine's suggestions being fetched for the palette's last text, which a newer one stops. */
	let suggesting: Fiber.Fiber<void> | null = null
	/** Counts the asks, so an answer to one a newer ask replaced is never sent. */
	let ask = 0

	/** Stops the ask for suggestions waiting or under way, as a newer text or the palette closing does. */
	const stop = () => {
		ask++
		if (suggesting !== null) void runFork(Fiber.interrupt(suggesting))
		suggesting = null
	}

	/**
	 * Whether the palette may send `text` to the engine: suggestions are on, the palette is open to add a
	 * tab (not beside the page) on a profile that isn't Private, and `text` is a search, not an address
	 * or a shortcut (`asksSuggestionsFor`). The palette asks only then; this holds whatever it asks.
	 */
	const sends = (text: string, engine: SearchEngine) => {
		const shown = options.currentOverlay()
		return (
			prefs().searchSuggestions === "On" &&
			!options.isPrivate() &&
			Overlay.guards.Palette(shown) &&
			shown.mode !== "Split" &&
			asksSuggestionsFor(text, engine, prefs().siteSearches)
		)
	}

	/**
	 * Asks the search engine what it suggests for the palette's text and sends the palette's view the
	 * answer, once the user turned suggestions on; the Private profile never sends what it types. An
	 * answer is sent only while nothing changed: no newer ask, the same engine, and the palette still
	 * asking.
	 */
	const suggest = (text: string) => {
		stop()
		const mine = ask
		const engine = prefs().searchEngine
		if (!sends(text, engine)) return
		const page = options.overlayPage()
		/** Whether this ask still stands: no newer one, the same engine, and the text still may go. */
		const stands = () => mine === ask && prefs().searchEngine === engine && sends(text, engine)
		// Asked only once typing settles: each key stops the wait before it, so a word typed, or a paste
		// fixed straight after, is one request rather than one a key. After the wait it is checked again:
		// the palette may have closed, or its text turned private or empty (`SuggestSearches` with `""`).
		suggesting = runFork(
			Effect.sleep(SUGGEST_AFTER).pipe(
				Effect.andThen(
					Effect.suspend(() =>
						stands() ? searchSuggest.suggest(engine, text) : Effect.succeed(null),
					),
				),
				Effect.map((suggestions) => {
					if (suggestions !== null && stands())
						page.send(Channel.searchSuggestions, encodeSuggestedSearches({ text, suggestions }))
				}),
			),
		)
	}

	return { suggest, stop }
})
