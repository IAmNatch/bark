import {
	CONTENT_INSET,
	pageTopOf,
	PEEK_HEADER_HEIGHT,
	SIDEBAR_WIDTH,
	SIDE_PANEL_WIDTH,
	SIDE_PANEL_HEADER_HEIGHT,
	SPLIT_GAP,
	type BrowserState,
	type ThemeColor,
	type Backdrop,
} from "@bark/protocol"
import { INTRO_BEATS } from "../introBeats.ts"
import { grainOpacity, windowVeil, shownWindowOpacity } from "../theme.ts"
import { themeStyle, backdropFill, tintStyle, waveMask, barStyle } from "./theme.ts"

const px = (n: number) => n + "px"
const cssUrl = (src: string | null) => (src === null ? "none" : `url(${JSON.stringify(src)})`)
type Point = { x: number; y: number }
type Rect = Point & { width: number; height: number }
export const styles = {
	theme: themeStyle,
	bar: barStyle,
	application: (backdrop: Backdrop, browser: BrowserState | null) => ({
		...themeStyle(backdrop),
		"--veil": String(windowVeil(backdrop.scheme, shownWindowOpacity(browser))),
		"--sidebar-width": px(browser?.sidebarWidth ?? SIDEBAR_WIDTH),
		"--side-panel-room": px(browser?.sidePanel == null ? 0 : SIDE_PANEL_WIDTH + SPLIT_GAP),
	}),
	transition: (id: string | false, tint?: ThemeColor | null) => ({
		...(tint && tintStyle(tint)),
		viewTransitionName: id || "none",
	}),
	ring: (value: number) => ({ "--progress": value * 360 + "deg" }),
	fraction: (value: number) => ({ width: value * 100 + "%" }),
	progress: (value: number) => ({ transform: "translateX(" + (value - 1) * 100 + "%)" }),
	cover: { "--arc-from": "var(--cedar)", "--arc-to": "var(--amber)", "--arc-ink": "#ffffff" },
	tile: (from: string, to: string, ink = "#ffffff", index?: number, paper?: string) => ({
		"--arc-from": from,
		"--arc-to": to,
		"--arc-ink": ink,
		"--arc-index": index === undefined ? undefined : String(Math.min(index, 10)),
		"--arc-paper": paper,
	}),
	glow: (colors: readonly string[]) => ({
		"--arc-glow-1": colors[0],
		"--arc-glow-2": colors[1],
		"--arc-glow-3": colors[2],
		"--arc-glow-4": colors[3],
	}),
	rect: ({ x, y, width, height }: Rect) => ({
		left: px(x),
		top: px(y),
		width: px(width),
		height: px(height),
	}),
	downloads: (theme: Backdrop, width: number) => ({ ...themeStyle(theme), "--sidebar-width": px(width) }),
	size: (height: number | "window" | undefined, width?: number) => ({
		height: height === "window" ? "calc(100vh - 44px)" : height === undefined ? undefined : px(height),
		width: width === undefined ? undefined : px(width),
	}),
	intro: {
		"--beat-dot": INTRO_BEATS.dot + "s",
		"--beat-eye": INTRO_BEATS.eye + "s",
		"--beat-ear": INTRO_BEATS.ear + "s",
		"--beat-bloom": INTRO_BEATS.bloom + "s",
		"--beat-wordmark": INTRO_BEATS.wordmark + "s",
		"--intro-opening": INTRO_BEATS.revealLength + "s",
	},
	menu: (left: number, top: number) => ({ left: px(left), top: px(top) }),
	above: (theme: Backdrop, a: Rect) => ({
		...themeStyle(theme),
		"--anchor-x": px(a.x + a.width / 2),
		"--anchor-top": px(a.y),
	}),
	below: (theme: Backdrop, x: number, bottom: number) => ({
		...themeStyle(theme),
		"--anchor-x": px(x),
		"--anchor-bottom": px(bottom),
	}),
	profile: (theme: Backdrop, p: Point) => ({
		...themeStyle(theme),
		"--anchor-x": px(p.x),
		"--anchor-y": px(p.y),
	}),
	swatch: (theme: Backdrop) => ({
		backgroundImage: backdropFill(theme),
		"--swatch-grain": grainOpacity(theme.grain).toFixed(3),
	}),
	preview: (theme: Backdrop | null) => ({
		backgroundImage: theme === null ? undefined : backdropFill(theme),
	}),
	dots: (index: number) => ({ "--ob-at": String(index) }),
	section: (index: number) => ({ "--at": String(index) }),
	rehearsal: (from: Backdrop, to: Backdrop) => ({
		"--ob-from": backdropFill(from),
		"--ob-to": backdropFill(to),
		"--grain": grainOpacity(to.grain).toFixed(3),
	}),
	peek: (theme: Backdrop, frame: Rect) => ({
		...themeStyle(theme),
		"--peek-x": px(frame.x),
		"--peek-y": px(frame.y),
		"--peek-width": px(frame.width),
		"--peek-height": px(frame.height),
		"--peek-header": px(PEEK_HEADER_HEIGHT),
	}),
	panes: (theme: Backdrop, count: number) => ({ ...themeStyle(theme), "--panes": String(count) }),
	handle: (x: number, y: number, color: string) => ({
		left: x * 100 + "%",
		top: y * 100 + "%",
		backgroundColor: color,
	}),
	wave: (value: number) => ({ "--value": value.toFixed(3), "--wave": waveMask(value) }),
	dial: (value: number) => ({
		"--value": value.toFixed(3),
		"--knob-grain": grainOpacity(Math.max(value, 0.4)).toFixed(3),
	}),
	glowColor: (color: string) => ({ backgroundColor: color }),
	editor: (theme: Backdrop, browser: BrowserState) => ({
		...themeStyle(theme),
		"--page-left": px(browser.sidebarVisible ? browser.sidebarWidth : CONTENT_INSET),
		"--page-inset": px(CONTENT_INSET),
		"--page-top": px(pageTopOf(browser.addressBar)),
	}),
	digit: (digit: string) => ({ transform: "translateY(-" + Number(digit) * 10 + "%)" }),
	artwork: (art: string | null, icon: string | null) => ({ "--art": cssUrl(art), "--icon": cssUrl(icon) }),
	depth: (index: number) => ({ "--depth": String(index) }),
	count: (count: number) => ({ "--count": String(count) }),
	split: (size: number) => ({ flexGrow: String(size) }),
	sidePanel: (frame: Rect) => ({
		"--side-panel-x": px(frame.x),
		"--side-panel-y": px(frame.y),
		"--side-panel-width": px(frame.width),
		"--side-panel-height": px(frame.height),
		"--side-panel-header": px(SIDE_PANEL_HEADER_HEIGHT),
	}),
}
