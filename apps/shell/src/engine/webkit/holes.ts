/**
 * Where a WKWebView leaves holes for Chromium's views. AppKit draws every WKWebView over Chromium's one
 * compositor, whatever order Bark stacks them in, so a WKWebView under a Chromium view in the window's order
 * is cut away where that view is (`native/webkit.swift`). Pure, so it is tested without either engine.
 */

/** Where a Chromium view is drawn, as the window's other views need to know of it. */
export interface Placement {
	x: number
	y: number
	width: number
	height: number
	radius: number
	visible: boolean
}

/**
 * For each view, bottom to top, the holes a WKWebView there leaves for the Chromium views shown above it
 * (`[x, y, width, height, radius]`), so they show, and take clicks, through it. A Chromium view has none.
 */
export const holesOf = (
	views: ReadonlyArray<{ readonly id: number; readonly placement: Placement | undefined }>,
): ReadonlyArray<ReadonlyArray<readonly [number, number, number, number, number]>> =>
	views.map(({ id }, index) =>
		id > 0
			? []
			: views
					.slice(index + 1)
					.flatMap(({ id: above, placement }) =>
						above > 0 &&
						placement !== undefined &&
						placement.visible &&
						placement.width > 0 &&
						placement.height > 0
							? [
									[
										placement.x,
										placement.y,
										placement.width,
										placement.height,
										placement.radius,
									] as const,
								]
							: [],
					),
	)
