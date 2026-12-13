/**
 * Where a native surface leaves holes for the composited views above it. AppKit draws every native view (a
 * WKWebView, another engine's) over Electron's one compositor, whatever order Bark stacks them in, so a
 * native surface under a composited view in the window's order is cut away where that view is
 * (`native/webkit.swift`). Pure, so it is tested without any engine.
 */

/** Where a composited view is drawn, as the window's other views need to know of it. */
export interface Placement {
	x: number
	y: number
	width: number
	height: number
	radius: number
	visible: boolean
}

/** A hole's place, `[x, y, width, height, radius]`. */
export type Hole = readonly [number, number, number, number, number]

/**
 * For each view, bottom to top, the holes a native surface there leaves for the composited views shown
 * above it, so they show, and take clicks, through it. A composited view has none.
 */
export const holesOf = (
	views: ReadonlyArray<{ readonly native: boolean; readonly placement: Placement | undefined }>,
): ReadonlyArray<ReadonlyArray<Hole>> =>
	views.map(({ native }, index) =>
		!native
			? []
			: views
					.slice(index + 1)
					.flatMap(({ native: above, placement }) =>
						!above &&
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
