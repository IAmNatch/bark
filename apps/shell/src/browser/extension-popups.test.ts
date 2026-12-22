import type { ExtensionPopup, Page, View } from "@bark/engine"
import type { Rect } from "@bark/protocol"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { popupBounds } from "../extension-popup.ts"
import type { Cell } from "./cell.ts"
import { makeExtensionPopups } from "./extension-popups.ts"

const content = { width: 1440, height: 900 }
const anchor = { x: 1300, y: 11, width: 28, height: 28 }

const cell = <A>(initial: A): Cell<A> => {
	let value = initial
	return { get: () => value, set: (next) => void (value = next), update: (f) => void (value = f(value)) }
}

/** A popup whose page asks for `asked.size` each time it is measured, laid out on `placed`. */
const popupOf = (asked: { size: { width: number; height: number } }, placed: Array<Rect>) => {
	let destroyed = false
	// SAFETY: the popups only read `isDestroyed` and call `focus` and `close` on the page.
	const page = {
		isDestroyed: () => destroyed,
		focus: () => {},
		close: () => void (destroyed = true),
	} as unknown as Page
	// SAFETY: the popups only lay the view out and round its corners.
	const view = {
		page,
		setBounds: (bounds: Rect) => void placed.push(bounds),
		setBorderRadius: () => {},
	} as unknown as View
	const popup: ExtensionPopup = {
		extension: "proton-pass",
		page,
		shown: {
			view,
			anchor,
			alignment: "bottom left",
			size: { width: 25, height: 25 },
			measure: () => Effect.sync(() => asked.size),
			dismiss: () => {},
		},
		hold: () => {},
		close: () => void (destroyed = true),
		isOpen: () => !destroyed,
	}
	return popup
}

describe("makeExtensionPopups", () => {
	it("follows the size a popup's page asks for after it has shown, as Chrome does", () =>
		Effect.gen(function* () {
			// Forked under the test's clock, so moving the clock moves the popup's measuring.
			const runFork = Effect.runForkWith(yield* Effect.context<never>())
			const forked: Array<Fiber.Fiber<unknown, unknown>> = []
			const popups = makeExtensionPopups({
				cell,
				content: () => content,
				watch: () => {},
				layout: () => {},
				tearingDown: () => false,
				runFork: (effect) => {
					const fiber = runFork(effect)
					forked.push(fiber)
					return fiber
				},
			})
			const asked = { size: { width: 25, height: 25 } }
			const placed: Array<Rect> = []
			const popup = popupOf(asked, placed)
			// SAFETY: the popups pass the session to listeners only, and there are none.
			popups.opened(undefined as never, popup, undefined as never, true)
			expect(popups.bounds()).toMatchObject({ width: 25, height: 25 })
			// Its framework draws the vault after the page loaded: it asks for more room.
			asked.size = { width: 360, height: 540 }
			yield* TestClock.adjust("1 second")
			const grown = popupBounds({ anchor, alignment: "bottom left", size: asked.size, content })
			expect(popups.bounds()).toEqual(grown)
			expect(placed.at(-1)).toEqual(grown)
			popup.close()
			yield* TestClock.adjust("1 second")
			yield* Effect.forEach(forked, Fiber.join)
		}).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))
})
