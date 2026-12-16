/**
 * Where an extension's popup goes, for any button, popup and window (`popupBounds`), generated and shrunk
 * by Effect's `Arbitrary`: the box a click measured may be any button's in the window, or the empty one a
 * host sends for a part it has no box for, which once put the popup in the window's corner.
 */
import { CONTENT_INSET, type Rect } from "@bark/protocol"
import { Arbitrary, Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { defaultPopupAnchor, POPUP_GAP, popupBounds } from "./extension-popup.ts"

const between = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }))

const Case = Schema.Struct({
	content: Schema.Struct({ width: between(480, 1800), height: between(360, 1100) }),
	size: Schema.Struct({ width: between(1, 800), height: between(1, 700) }),
	alignment: Schema.Literals(["bottom left", "bottom right"]),
	/** Where the button is, as fractions of the window, and how big; or the empty box. */
	button: Schema.Union([
		Schema.Struct({
			at: Schema.Struct({ x: between(0, 100), y: between(0, 100) }),
			width: between(16, 48),
			height: between(16, 48),
		}),
		Schema.Literal("Unmeasured"),
	]),
})

/** The button's box in the window, wholly inside its content. */
const anchorOf = ({ content, button }: typeof Case.Type): Rect =>
	button === "Unmeasured"
		? { x: 0, y: 0, width: 0, height: 0 }
		: {
				x: CONTENT_INSET + ((content.width - 2 * CONTENT_INSET - button.width) * button.at.x) / 100,
				y: CONTENT_INSET + ((content.height - 2 * CONTENT_INSET - button.height) * button.at.y) / 100,
				width: button.width,
				height: button.height,
			}

/** What is wrong with the popup's bounds, or nothing. */
const wrongWith = (each: typeof Case.Type) => {
	const given = anchorOf(each)
	const bounds = popupBounds({
		anchor: given,
		alignment: each.alignment,
		size: each.size,
		content: each.content,
	})
	const anchor = each.button === "Unmeasured" ? defaultPopupAnchor(each.content) : given
	const { width, height } = each.content
	if (bounds.x < CONTENT_INSET || bounds.x + bounds.width > width - CONTENT_INSET)
		return "outside the window across"
	if (bounds.y < CONTENT_INSET || bounds.y + bounds.height > height - CONTENT_INSET)
		return "outside the window down"
	if (bounds.width < 1 || bounds.height < 1) return "empty"
	const below = Math.max(CONTENT_INSET, anchor.y + anchor.height + POPUP_GAP)
	const above = anchor.y - POPUP_GAP
	if (bounds.y !== below && bounds.y + bounds.height !== above) return "not hanging from its button"
	return undefined
}

it("hangs every extension popup from its button, inside the window", () =>
	Effect.runPromise(
		Arbitrary.checkEffect(
			Arbitrary.schema(Case),
			(each) =>
				Effect.sync(() => wrongWith(each)).pipe(
					Effect.flatMap((wrong) =>
						wrong === undefined ? Effect.succeed(true) : Effect.fail(wrong),
					),
				),
			{ runs: 2000, seed: 1 },
		),
	).then((result) => expect(Arbitrary.formatCheckFailure(result)).toBeUndefined()))
