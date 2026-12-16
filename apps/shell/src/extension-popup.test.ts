import { CONTENT_INSET } from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { defaultPopupAnchor, POPUP_GAP, popupBounds } from "./extension-popup.ts"

const wide = { width: 1440, height: 900 }
const narrow = { width: 700, height: 520 }
const onePassword = { width: 600, height: 450 }
const small = { width: 240, height: 120 }

/** A pinned button in the top bar, near the window's right edge. */
const topBarButton = (content: { readonly width: number }) => ({
	x: content.width - 120,
	y: 11,
	width: 28,
	height: 28,
})
/** A pinned button in the sidebar's address row, near the window's left edge. */
const sidebarButton = { x: 200, y: 52, width: 28, height: 28 }

const inside = (bounds: { x: number; y: number; width: number; height: number }, content: typeof wide) => {
	expect(bounds.x).toBeGreaterThanOrEqual(CONTENT_INSET)
	expect(bounds.y).toBeGreaterThanOrEqual(CONTENT_INSET)
	expect(bounds.x + bounds.width).toBeLessThanOrEqual(content.width - CONTENT_INSET)
	expect(bounds.y + bounds.height).toBeLessThanOrEqual(content.height - CONTENT_INSET)
}

describe("popupBounds", () => {
	it("hangs from a top bar button, opening leftwards from its right edge", () => {
		for (const size of [onePassword, small]) {
			const anchor = topBarButton(wide)
			const bounds = popupBounds({ anchor, alignment: "bottom left", size, content: wide })
			expect(bounds).toEqual({
				x: anchor.x + anchor.width - size.width,
				y: anchor.y + anchor.height + POPUP_GAP,
				...size,
			})
			inside(bounds, wide)
		}
	})

	it("hangs from a sidebar button, opening rightwards from its left edge", () => {
		for (const size of [onePassword, small]) {
			const bounds = popupBounds({
				anchor: sidebarButton,
				alignment: "bottom right",
				size,
				content: wide,
			})
			expect(bounds).toEqual({ x: sidebarButton.x, y: 84, ...size })
			inside(bounds, wide)
		}
	})

	it("opens the other way when the asked way runs out of the window", () => {
		// A button near the left edge asked to open leftwards opens rightwards instead.
		const left = { x: 40, y: 11, width: 28, height: 28 }
		expect(
			popupBounds({ anchor: left, alignment: "bottom left", size: onePassword, content: wide }).x,
		).toBe(40)
		// One near the right edge asked to open rightwards opens leftwards.
		const right = { x: wide.width - 60, y: 11, width: 28, height: 28 }
		expect(
			popupBounds({ anchor: right, alignment: "bottom right", size: onePassword, content: wide }).x,
		).toBe(right.x + right.width - onePassword.width)
	})

	it("keeps a popup wider than the room either way inside a narrow window", () => {
		for (const alignment of ["bottom left", "bottom right"] as const) {
			const anchor = { x: 330, y: 11, width: 28, height: 28 }
			const bounds = popupBounds({ anchor, alignment, size: onePassword, content: narrow })
			inside(bounds, narrow)
			expect(bounds.y).toBe(anchor.y + anchor.height + POPUP_GAP)
			// It still covers the button's column.
			expect(bounds.x).toBeLessThanOrEqual(anchor.x)
			expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(anchor.x + anchor.width)
		}
		const tiny = { width: 400, height: 300 }
		const bounds = popupBounds({
			anchor: { x: 200, y: 11, width: 28, height: 28 },
			alignment: "bottom left",
			size: onePassword,
			content: tiny,
		})
		inside(bounds, tiny)
		expect(bounds.width).toBe(tiny.width - 2 * CONTENT_INSET)
	})

	it("opens above a button near the window's bottom", () => {
		const anchor = { x: 300, y: 800, width: 28, height: 28 }
		const bounds = popupBounds({ anchor, alignment: "bottom right", size: onePassword, content: wide })
		expect(bounds.y + bounds.height).toBe(anchor.y - POPUP_GAP)
		expect(bounds.height).toBe(onePassword.height)
		inside(bounds, wide)
	})

	it("hangs from the tab's top right when its button was never measured", () => {
		// What a Rune button with no box reports: nothing, at the window's corner.
		const empty = { x: 0, y: 0, width: 0, height: 0 }
		for (const alignment of ["bottom left", "bottom right"] as const) {
			const bounds = popupBounds({ anchor: empty, alignment, size: onePassword, content: wide })
			const fallback = defaultPopupAnchor(wide)
			expect(bounds).toEqual({
				x: fallback.x + fallback.width - onePassword.width,
				y: fallback.y + fallback.height + POPUP_GAP,
				...onePassword,
			})
			expect(bounds.x).toBeGreaterThan(wide.width / 2)
		}
	})
})
