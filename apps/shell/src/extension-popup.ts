/**
 * Where an extension's popup goes in the window: hanging just below the button that opened it, opening
 * away from the window's nearer edge and kept inside the window. Everything is in the window's content
 * coordinates, in points, as the UI measures its buttons and as views are laid out.
 */
import { CONTENT_INSET, type Rect } from "@bark/protocol"
import { Match } from "effect"

/** `bottom left` grows left from the button's right edge, `bottom right` right from its left edge. */
export type PopupAlignment = "bottom left" | "bottom right"

interface Size {
	readonly width: number
	readonly height: number
}

/** Between the button's bottom edge and the popup's top. */
export const POPUP_GAP = 4

/** The stand-in button the popup hangs from when no button was clicked: a button's size. */
const ANCHOR_SIZE = 32

/**
 * Where the popup hangs from when there is no button to hang it from (the app menu, an agent): a button
 * at the top right of the tab, opening leftwards.
 */
export const defaultPopupAnchor = (content: Size): Rect => ({
	x: content.width - CONTENT_INSET - ANCHOR_SIZE,
	y: CONTENT_INSET,
	width: ANCHOR_SIZE,
	height: ANCHOR_SIZE,
})

/** A box with no size was never measured (the button was not on screen, or its host had no box for it). */
const unmeasured = (anchor: Rect) => anchor.width <= 0 && anchor.height <= 0

/**
 * The popup's bounds. It opens the way `alignment` says unless the window has no room that way and more
 * the other; below the button unless there is more room above it; and it is cut to the window.
 */
export const popupBounds = ({
	anchor: given,
	alignment: asked,
	size,
	content,
}: {
	readonly anchor: Rect
	readonly alignment: PopupAlignment
	readonly size: Size
	readonly content: Size
}): Rect => {
	const anchor = unmeasured(given) ? defaultPopupAnchor(content) : given
	const alignment: PopupAlignment = unmeasured(given) ? "bottom left" : asked
	const width = Math.max(1, Math.min(size.width, content.width - 2 * CONTENT_INSET))
	const right = content.width - CONTENT_INSET
	// How far the popup runs past the window's side, opened each way.
	const leftward = anchor.x + anchor.width - width
	const rightward = anchor.x
	const overLeft = Math.max(0, CONTENT_INSET - leftward)
	const overRight = Math.max(0, rightward + width - right)
	const opens = Match.value(alignment).pipe(
		Match.when("bottom left", () => (overLeft > 0 && overRight < overLeft ? rightward : leftward)),
		Match.when("bottom right", () => (overRight > 0 && overLeft < overRight ? leftward : rightward)),
		Match.exhaustive,
	)
	const x = Math.max(CONTENT_INSET, Math.min(opens, right - width))
	const below = anchor.y + anchor.height + POPUP_GAP
	const roomBelow = content.height - CONTENT_INSET - below
	const roomAbove = anchor.y - POPUP_GAP - CONTENT_INSET
	if (roomBelow >= size.height || roomBelow >= roomAbove) {
		const y = Math.max(CONTENT_INSET, below)
		return { x, y, width, height: Math.max(1, Math.min(size.height, content.height - CONTENT_INSET - y)) }
	}
	const height = Math.max(1, Math.min(size.height, roomAbove))
	return { x, y: anchor.y - POPUP_GAP - height, width, height }
}
