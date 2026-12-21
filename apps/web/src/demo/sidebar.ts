import { CONTENT_INSET, pageTopOf, SIDEBAR_ANIMATION_MS, type BrowserState } from "@bark/protocol"
import { sidebarEasing } from "@bark/shell/layout"

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches

/** The browser's display clock in place of the desktop display link. */
function animate(duration: number, move: (progress: number) => void) {
	if (duration === 0) {
		move(1)
		return () => {}
	}
	let start: number | undefined
	let frame: number
	const tick = (now: number) => {
		start ??= now
		const progress = Math.min(1, (now - start) / duration)
		move(progress)
		if (progress < 1) frame = requestAnimationFrame(tick)
	}
	move(0)
	frame = requestAnimationFrame(tick)
	return () => cancelAnimationFrame(frame)
}

export function sidebarDisplay(
	page: HTMLElement,
	toasts: HTMLElement,
	rune: { sidebar(docked?: number, floating?: number): void },
) {
	let left = CONTENT_INSET
	let top = CONTENT_INSET
	let visible: boolean | undefined
	let fullWidth = false
	let targetWidth = 0
	let cancel: (() => void) | undefined
	let finish: (() => void) | undefined

	const place = (x: number, y: number) => {
		left = x
		top = y
		page.style.left = x + "px"
		toasts.style.left = (fullWidth ? CONTENT_INSET : x) + "px"
		page.style.top = y + "px"
	}

	return {
		prefersReducedMotion: reduced,
		animateFloatingSidebar(duration: number, move: (progress: number) => number) {
			return animate(duration, (t) => rune.sidebar(undefined, move(t)))
		},
		// The HTML page sits above Rune, like a native web view. Cut out the
		// floating sidebar's footprint without moving or reflowing the page.
		setFloatingSidebar(box: { x: number; width: number } | null) {
			const cut = box ? Math.max(0, box.x + box.width - left) : 0
			page.style.clipPath = cut ? `inset(0 0 0 ${cut}px)` : ""
		},
		layout(state: BrowserState, width: number) {
			fullWidth = state.sidebarVisible && state.sidebarWidth >= width
			const target = state.sidebarVisible ? state.sidebarWidth : CONTENT_INSET
			const targetTop = pageTopOf(state.addressBar)
			if (visible === state.sidebarVisible) {
				if (cancel && state.sidebarWidth !== targetWidth) finish?.()
				if (!cancel) place(target, targetTop)
				return
			}
			const initial = visible === undefined
			visible = state.sidebarVisible
			targetWidth = state.sidebarWidth
			cancel?.()
			const from = left
			const fromTop = top
			const settle = () => {
				cancel?.()
				cancel = finish = undefined
				place(target, targetTop)
				rune.sidebar()
			}
			if (initial || reduced() || from === target) {
				settle()
				return
			}
			finish = settle
			cancel = animate(SIDEBAR_ANIMATION_MS, (progress) => {
				if (progress === 1) return settle()
				const t = sidebarEasing(progress)
				place(from + (target - from) * t, fromTop + (targetTop - fromTop) * t)
				rune.sidebar(left)
			})
		},
		finish: () => finish?.(),
		close: () => cancel?.(),
	}
}
