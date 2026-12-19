/**
 * Rune styles for Tessera Settings screens and controls (`surface: "settings"`),
 * resolved declaratively from `BarkDesign.ts` via `resolveForRune`, `resolveRole`, and `resolveExtension`.
 * Only viewport-responsive frame dimensions and live `BrowserState`-driven values (theme backdrops,
 * grain, slider ranges, select option lists, tab indicator shift) are computed dynamically here.
 */
import { backdropOf, type BrowserState } from "@bark/protocol"
import type { State } from "@mapletechlabs/tessera/style"
import { grainOpacity, shownTheme } from "../theme.ts"
import { resolveExtension, resolveForRune, resolveRole } from "./BarkDesign.ts"
import type { Node } from "./Host.ts"
import { backdropPaint } from "./Styles.ts"
import { numberRow } from "./Wire.ts"

type Size = { width: number; height: number }
type Attributes = Record<string, string>

const SURFACE = "settings"

// Only the development pilot adds bindings. Preserve the regular paint attributes so
// the same document can be replayed by a stock Rune build for comparison.
function bindPlayer(a: Attributes, part: "indicator" | "tile" | "switch" | "knob", owner?: Node) {
	if (process.env.BARK_SETTINGS_PLAYER !== "1") return
	a.settingsPlayer = part
	if (owner) a.settingsOwner = String(owner.id)
}

const between = (low: number, value: number, high: number) => Math.max(low, Math.min(value, high))

/**
 * The Settings sheet's box in a window of `w` by `h`, and the measures its media queries give:
 * the gutter, header height, navigation width (icons alone in a narrow window), and content width.
 */
export const settingsFrame = (w: number, h: number) => {
	const width = Math.max(1, w <= 800 ? w - 24 : Math.min(884, w - 40))
	const height = Math.max(1, h <= 540 ? h - 24 : Math.min(660, h - 48))
	const gutter = w <= 800 ? 18 : between(20, w * 0.03, 32)
	const compact = w <= 700
	const nav = compact ? 68 : between(160, w * 0.23, 204)
	return {
		width,
		height,
		gutter,
		header: h <= 540 ? 56 : 72,
		compact,
		nav,
		content: width - nav - 2 * gutter,
	}
}

const ROW_HEIGHT = 40
const ROW_GAP = 2
const DIVIDER = "ink-text@0.09"
const SELECT_FACE = [12, 20, 6] as const

const TILES = new Map<string, readonly [string, string]>([
	["graphite", ["#9a9aa2", "#5c5c66"]],
	["gray", ["#9a9aa2", "#5c5c66"]],
	["pink", ["#ff7ab6", "#b65cf0"]],
	["orange", ["#ffbb3d", "#ff6a2b"]],
	["green", ["#4fe07a", "#17a34a"]],
	["indigo", ["#8b7bff", "#3b5bfd"]],
	["purple", ["#8b7bff", "#3b5bfd"]],
	["cedar", ["#f2a541", "#c2542d"]],
	["yellow", ["#f2a541", "#c2542d"]],
	["blue", ["#5ac8ff", "#1a73e8"]],
	["red", ["#ff7a6b", "#d92d20"]],
	["cyan", ["#6ee7f0", "#0ea5b7"]],
	["teal", ["#6ee7f0", "#0ea5b7"]],
])

const tag = (n: Node | undefined) => n?.attrs.get("data-ts")
const part = (n: Node | undefined) => n?.attrs.get("data-ts-part")
const option = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)
const roleOf = (n: Node | undefined) => n?.attrs.get("data-ts-role")
const partOf = (n: Node | undefined, name: string, owner: string) =>
	n !== undefined && part(n) === name && tag(n.parent) === owner

const themeColumns = (content: number) => Math.max(1, Math.floor((content + 14) / (96 + 14)))
const columnsOf = (width: number, least: number) => Math.max(1, Math.floor((width + 8) / (least + 8)))

const choicesOf = (select: Node) => {
	const options = select.children.filter((child) => child.tag === "option")
	const value = select.attrs.get("value")
	return { options, chosen: options.find((each) => each.attrs.get("value") === value) ?? options[0] }
}

const themed = (backdrop: Parameters<typeof backdropPaint>[0], strength = 1): Attributes => ({
	...backdropPaint(backdrop),
	flat: "1",
	backdrop: String(strength),
})

/** Whether `n` sits inside the Settings surface (`styleSurface("settings")`). */
export const inSettingsPage = (n: Node): boolean => n.style?.surface === SURFACE

/** Styles text nodes inside a Tessera Settings page. */
export function tesseraSettingsText(n: Node, a: Attributes): boolean {
	if (n.style?.surface !== SURFACE) return false
	const parent = n.parent
	if (
		(part(parent) === "description" &&
			part(parent?.parent) === "text" &&
			tag(parent?.parent?.parent) === "property") ||
		roleOf(parent) === "settings.intro" ||
		(tag(parent) === "text" &&
			(roleOf(parent?.parent) === "settings.page" || partOf(parent?.parent, "content", "section")))
	) {
		a.wrap = "1"
		a.pretty = "wrap"
	} else if (
		(part(parent) === "label" &&
			part(parent?.parent) === "text" &&
			tag(parent?.parent?.parent) === "property") ||
		tag(parent) === "banner" ||
		partOf(parent, "description", "banner") ||
		tag(parent) === "emptyState" ||
		partOf(parent, "title", "emptyState") ||
		partOf(parent, "description", "emptyState")
	) {
		a.wrap = "1"
	}
	if (
		tag(parent) === "emptyState" ||
		partOf(parent, "title", "emptyState") ||
		partOf(parent, "description", "emptyState")
	)
		a.centerText = "1"
	if (part(parent) === "choice" && option(parent, "selected") === undefined) a.hoverColor = "ink-text"
	return true
}

/** Styles Tessera nodes inside the Settings sheet & standalone Settings pages (`surface: "settings"`). */
export function tesseraSettingsStyle(
	n: Node,
	a: Attributes,
	{ width: w, height: h }: Size,
	state: BrowserState | null,
): boolean {
	if (n.style?.surface !== SURFACE) return false
	const t = tag(n)
	const p = part(n)
	const role = roleOf(n)
	const frame = settingsFrame(w, h)

	// 1. Settings sheet backdrop & panel (dynamic responsive frame over declarative recipe)
	if (partOf(n, "backdrop", "sheet")) {
		Object.assign(a, resolveForRune({ target: "sheet", part: "backdrop", surface: SURFACE }))
		return true
	}
	if (partOf(n, "panel", "sheet")) {
		Object.assign(a, resolveForRune({ target: "sheet", part: "panel", surface: SURFACE }), {
			width: String(frame.width),
			height: String(frame.height),
			absolute: "1",
			left: String((w - frame.width) / 2),
			top: String((h - frame.height) / 2),
		})
		return true
	}

	// 2. Semantic Settings roles (eliminating all parent?.parent?.parent?.parent DOM forensics)
	if (role !== undefined && role !== "settings.windowPreviewGroup") {
		if (role === "settings.nav") {
			Object.assign(a, resolveRole(role, { surface: SURFACE }), { width: String(frame.nav) })
			if (state) {
				const { backdrop } = shownTheme(state)
				Object.assign(a, themed(backdrop, 0.4), {
					grain: String(grainOpacity(backdrop.grain)),
					grainTile: "120",
				})
			}
			return true
		}
		if (role === "settings.navHeader") {
			Object.assign(a, resolveRole(role, { surface: SURFACE }), { height: String(frame.header) })
			if (frame.compact) {
				delete a["padding-left"]
				delete a["padding-right"]
				a.justify = "center"
			}
			return true
		}
		if (role === "settings.navTitle") {
			if (frame.compact) a.hidden = "1"
			else Object.assign(a, resolveRole(role, { surface: SURFACE }))
			return true
		}
		if (role === "settings.panel") {
			Object.assign(a, resolveRole(role, { surface: SURFACE }), {
				before: numberRow("before", [-1, 0, null, 0, 1, null, null], DIVIDER),
			})
			return true
		}
		if (role === "settings.panelHeader") {
			Object.assign(a, resolveRole(role, { surface: SURFACE }), {
				height: String(frame.header),
				"padding-left": String(frame.gutter),
				"padding-right": String(frame.gutter - 6),
			})
			return true
		}
		if (role === "settings.page") {
			Object.assign(a, resolveRole(role, { surface: SURFACE }), {
				"padding-left": String(frame.gutter),
				"padding-right": String(frame.gutter),
			})
			return true
		}
		if (role === "settings.groupFoot") {
			Object.assign(
				a,
				resolveRole(role, { surface: SURFACE, flags: n.children.length > 1 ? ["split"] : undefined }),
			)
			return true
		}
		if (role === "settings.cardRow" || role === "settings.cardSubSection") {
			const subsequent = n.parent?.children[0] !== n
			Object.assign(
				a,
				resolveRole(role, { surface: SURFACE, flags: subsequent ? ["subsequent"] : undefined }),
			)
			return true
		}
		if (role === "settings.fieldBar") {
			const inCard = tag(n.parent?.parent) === "frame"
			Object.assign(
				a,
				resolveRole(role, { surface: SURFACE, options: { place: inCard ? "inCard" : "standalone" } }),
			)
			return true
		}
		if (role === "settings.cardBody") {
			const density = option(n, "density") === "relaxed" ? "relaxed" : "regular"
			const align = option(n, "align") === "start" ? "start" : "stretch"
			Object.assign(a, resolveRole(role, { surface: SURFACE, options: { density, align } }))
			return true
		}
		if (role === "settings.intro") {
			const inSection = partOf(n.parent, "content", "section")
			Object.assign(
				a,
				resolveRole(role, { surface: SURFACE, flags: inSection ? ["inSection"] : undefined }),
			)
			return true
		}
		Object.assign(a, resolveRole(role, { surface: SURFACE }))
		return true
	}

	// 3. Settings navigation vertical tabBar (`ts:tabBar`)
	if (t === "tabBar") {
		Object.assign(a, resolveForRune({ target: "tabBar", surface: SURFACE }))
		return true
	}
	if (partOf(n, "indicator", "tabBar")) {
		bindPlayer(a, "indicator", n.parent)
		const index = Number(n.attrs.get("data-at") ?? 0)
		Object.assign(a, resolveForRune({ target: "tabBar", part: "indicator", surface: SURFACE }), {
			shift: "0 " + index * (ROW_HEIGHT + ROW_GAP),
			shiftMs: "230",
		})
		return true
	}
	if (partOf(n, "tab", "tabBar")) {
		const selected = option(n, "selected") !== undefined
		Object.assign(
			a,
			resolveForRune({
				target: "tabBar",
				part: "tab",
				surface: SURFACE,
				states: selected ? ["selected"] : undefined,
			}),
		)
		if (frame.compact) {
			delete a["padding-left"]
			delete a["padding-right"]
			a.justify = "center"
		}
		return true
	}
	if (p === "tile" && part(n.parent) === "tab") {
		bindPlayer(a, "tile", n.parent)
		const selected = option(n.parent, "selected") !== undefined
		Object.assign(
			a,
			resolveForRune({
				target: "tabBar",
				part: "tile",
				surface: SURFACE,
				states: selected ? ["selected"] : undefined,
			}),
		)
		const pair = TILES.get(option(n, "tint") ?? "") ?? ["#9a9aa2", "#5c5c66"]
		a.linear = `160 ${pair[0]} 0 ${pair[1]} 1`
		if (!selected) Object.assign(a, { turn: "0", scale: "1" })
		return true
	}
	if (n.has("icon") && part(n.parent) === "tile") {
		a.color = "#ffffff"
		return true
	}
	if (p === "label" && part(n.parent) === "tab") {
		if (frame.compact) a.hidden = "1"
		else Object.assign(a, resolveForRune({ target: "tabBar", part: "label", surface: SURFACE }))
		return true
	}

	// 4. Custom extensions (`bark.mark`, `bark.tile`, `bark.profileMark`, `bark.themeSwatch`, `bark.windowPreview`)
	if (p === "barkMark") {
		const markSurface = option(n, "surface") === "nav" ? "nav" : "about"
		Object.assign(
			a,
			resolveExtension("bark.mark", { surface: SURFACE, options: { surface: markSurface } }),
		)
		return true
	}
	if (n.has("mark") && part(n.parent) === "barkMark") {
		const markSurface = option(n.parent, "surface") === "nav" ? "nav" : "about"
		Object.assign(
			a,
			resolveExtension("bark.mark", {
				surface: SURFACE,
				part: "glyph",
				options: { surface: markSurface },
			}),
		)
		return true
	}
	if (p === "barkTile") {
		const inCatalog =
			option(n.parent, "ts-slot") === "leading" &&
			tag(n.parent?.parent?.parent?.parent) === "grid" &&
			option(n.parent?.parent?.parent?.parent, "density") === "tight"
		const tileSize = inCatalog ? "catalog" : option(n, "large") !== undefined ? "large" : "regular"
		const flags = option(n, "letter") !== undefined ? ["letter"] : undefined
		Object.assign(
			a,
			resolveExtension("bark.tile", { surface: SURFACE, options: { size: tileSize }, flags }),
		)
		const pair = TILES.get(option(n, "tint") ?? "")
		if (pair) a.linear = `160 ${pair[0]} 0 ${pair[1]} 1`
		return true
	}
	if (n.has("icon") && part(n.parent) === "barkTile") {
		const tile = n.parent
		const inCatalog =
			option(tile?.parent, "ts-slot") === "leading" &&
			tag(tile?.parent?.parent?.parent?.parent) === "grid" &&
			option(tile?.parent?.parent?.parent?.parent, "density") === "tight"
		const tileSize = inCatalog ? "catalog" : option(tile, "large") !== undefined ? "large" : "regular"
		Object.assign(
			a,
			resolveExtension("bark.tile", { surface: SURFACE, part: "icon", options: { size: tileSize } }),
		)
		return true
	}
	if (p === "profileMark") {
		const inNav = option(n.parent?.parent?.parent, "style") === "account"
		Object.assign(
			a,
			resolveExtension("bark.profileMark", {
				surface: SURFACE,
				options: { place: inNav ? "nav" : "row" },
			}),
		)
		if (inNav) {
			if (state) Object.assign(a, themed(shownTheme(state).backdrop))
		} else {
			const id = n.attrs.get("data-theme")
			const theme = id ? state?.themes.find((each) => each.id === id) : undefined
			if (theme && state) Object.assign(a, themed(backdropOf(theme, state.appearance)))
		}
		return true
	}
	if ((n.has("profile-glyph") || n.has("profile-emoji")) && part(n.parent) === "profileMark") {
		const inNav = option(n.parent?.parent?.parent?.parent, "style") === "account"
		if (inNav) {
			Object.assign(
				a,
				resolveExtension("bark.profileMark", {
					surface: SURFACE,
					part: n.has("profile-glyph") ? "glyph" : "emoji",
					options: { place: "nav" },
				}),
			)
		}
		return true
	}
	if (p === "themeSwatch") {
		const columns = themeColumns(frame.content)
		const selected = option(n.parent?.parent?.parent, "selected") !== undefined
		Object.assign(
			a,
			resolveExtension("bark.themeSwatch", {
				surface: SURFACE,
				states: selected ? ["selected"] : undefined,
			}),
			{ height: String(((frame.content - (columns - 1) * 14) / columns) * 0.625) },
		)
		const id = n.attrs.get("data-theme")
		const theme = id ? state?.themes.find((each) => each.id === id) : undefined
		if (theme && state) Object.assign(a, themed(backdropOf(theme, state.appearance)))
		if (!selected) {
			a.after = numberRow(
				"after",
				[0, 0, 0, 0, null, null, 9],
				"#00000000",
				"0.5",
				"#00000024|#ffffff2e",
			)
		}
		return true
	}
	if (p === "windowPreview" && part(n.parent) === "choice") {
		const tight = frame.content < 520
		const selected = option(n.parent, "selected") !== undefined
		Object.assign(
			a,
			resolveExtension("bark.windowPreview", {
				surface: SURFACE,
				states: selected ? ["selected"] : undefined,
			}),
			{ width: String(tight ? 74 : 86) },
		)
		if (!selected) {
			a.after = numberRow("after", [0, 0, 0, 0, null, null, 9], "#00000000", "1", DIVIDER)
			a.groupBox = numberRow("groupBox", [-2, -2, -2, -2, null, null, 11], "#00000000", "2", "ink-line")
		}
		if (state) Object.assign(a, themed(shownTheme(state).backdrop))
		return true
	}
	if (part(n.parent) === "windowPreview") {
		const tight = frame.content < 520
		const width = tight ? 74 : 86
		const layout = n.parent?.attrs.get("data-layout")
		const unified = layout === "Unified"
		const at = (left: number, top: number, wide: number, tall?: number) => {
			Object.assign(a, { absolute: "1", left: String(left), top: String(top), width: String(wide) })
			if (tall !== undefined) a.height = String(tall)
		}
		if (p === "windowPage") {
			Object.assign(a, resolveExtension("bark.windowPreview", { surface: SURFACE, part: "page" }))
			at(26, unified ? 15 : 4, width - 30, unified ? 35 : 46)
		} else if (p === "windowTabs") {
			Object.assign(a, resolveExtension("bark.windowPreview", { surface: SURFACE, part: "tabs" }))
			at(5, 17, 16)
		} else if (p === "windowAddress") {
			Object.assign(a, resolveExtension("bark.windowPreview", { surface: SURFACE, part: "address" }))
			if (layout === "Sidebar") at(4, 8, 18)
			else if (unified) at(20, 5, width - 40)
			else at(32, 8, width - 42)
		}
		return true
	}

	// 5. Grids & grid/account items (`ts:grid`, `ts:item`)
	if (t === "grid") {
		const density = option(n, "density")
		if (density === "tight") {
			Object.assign(a, {
				columns: String(Math.max(1, Math.min(columnsOf(frame.content, 224), n.children.length))),
				gap: "8",
			})
		} else if (density === "relaxed") {
			Object.assign(a, { columns: String(columnsOf(frame.content, 230)), gap: "8" })
		} else {
			Object.assign(a, { columns: String(themeColumns(frame.content)), gap: "14" })
		}
		return true
	}
	if (t === "item") {
		if (option(n, "style") === "account") {
			const tabBarNode = n.parent?.children.find((child) => tag(child) === "tabBar")
			const rows = tabBarNode?.children.filter((child) => part(child) === "tab").length ?? 0
			const above = frame.header + rows * ROW_HEIGHT + Math.max(0, rows - 1) * ROW_GAP + 12
			a["margin-top"] = String(Math.max(0, frame.height - above - 44 - 12))
			return true
		}
		if (tag(n.parent) === "grid") {
			const catalog = option(n.parent, "density") === "tight"
			Object.assign(
				a,
				resolveForRune({
					target: "item",
					surface: SURFACE,
					options: { style: catalog ? "catalog" : "theme" },
				}),
			)
			const index = n.parent?.children.indexOf(n) ?? 0
			if (!catalog && index >= themeColumns(frame.content)) a["margin-top"] = "2"
			return true
		}
	}
	if (
		partOf(n, "control", "item") ||
		part(n.parent) === "control" ||
		part(n.parent) === "words" ||
		(t === "icon" && option(n.parent, "ts-slot") === "trailing")
	) {
		const owner = findItemOwner(n)
		if (owner !== undefined) {
			const itemStyle =
				option(owner, "style") === "account"
					? "account"
					: tag(owner.parent) === "grid" && option(owner.parent, "density") === "tight"
						? "catalog"
						: "theme"
			const states: ReadonlyArray<State> | undefined =
				option(owner, "selected") !== undefined ? ["selected"] : undefined
			const itemPart = partOf(n, "control", "item")
				? "control"
				: p === "words"
					? "words"
					: p === "title"
						? "title"
						: p === "subtitle"
							? "subtitle"
							: option(n, "ts-slot") === "trailing"
								? "trailing"
								: t === "icon" && option(n.parent, "ts-slot") === "trailing"
									? "trailingIcon"
									: undefined
			if (itemPart !== undefined) {
				if (itemStyle === "account" && itemPart === "title" && frame.compact) {
					a.hidden = "1"
					return true
				}
				Object.assign(
					a,
					resolveForRune({
						target: "item",
						part: itemPart,
						surface: SURFACE,
						options: { style: itemStyle },
						states,
					}),
				)
				if (itemStyle === "account" && itemPart === "control" && frame.compact) {
					delete a["padding-left"]
					delete a["padding-right"]
					a.justify = "center"
				}
				return true
			}
		}
	}
	if (n.has("icon") && tag(n.parent) === "button" && roleOf(n.parent) === "settings.themeDelete") {
		Object.assign(a, { width: "12", height: "12", color: "#ffffff" })
		return true
	}

	// 6. ChoiceGroup (segmented, app icons cards, layout window previews)
	if (
		t === "choiceGroup" ||
		partOf(n, "choices", "choiceGroup") ||
		(p === "choice" && part(n.parent) === "choices") ||
		(p === "picture" && part(n.parent) === "choice") ||
		(n.tag === "img" && part(n.parent) === "picture") ||
		(p === "check" && part(n.parent) === "picture") ||
		(n.has("icon") && part(n.parent) === "check") ||
		(p === "name" && part(n.parent) === "choice")
	) {
		const group = findChoiceGroup(n)
		const style =
			roleOf(group) === "settings.windowPreviewGroup"
				? "previews"
				: option(group, "style") === "cards"
					? "cards"
					: "segmented"
		if (t === "choiceGroup") {
			Object.assign(a, resolveForRune({ target: "choiceGroup", surface: SURFACE, options: { style } }))
			return true
		}
		if (partOf(n, "choices", "choiceGroup")) {
			Object.assign(
				a,
				resolveForRune({
					target: "choiceGroup",
					part: "choices",
					surface: SURFACE,
					options: { style },
				}),
			)
			if (style === "cards") {
				a.columns = String(Math.max(1, Math.floor((frame.content - 16) / 74)))
			}
			return true
		}
		if (p === "choice") {
			const selected = option(n, "selected") !== undefined
			Object.assign(
				a,
				resolveForRune({
					target: "choiceGroup",
					part: "choice",
					surface: SURFACE,
					options: { style },
					states: selected ? ["selected"] : undefined,
				}),
			)
			return true
		}
		if (p === "picture") {
			Object.assign(
				a,
				resolveForRune({
					target: "choiceGroup",
					part: "picture",
					surface: SURFACE,
					options: { style },
				}),
			)
			if (option(n.parent, "selected") !== undefined) {
				Object.assign(a, {
					before: numberRow("before", [0, 0, 0, 0, null, null, 15], "#00000000", "2", "ink-text"),
					after: numberRow("after", [2, 2, 2, 2, null, null, 13], "#00000000", "2", "ink-palette"),
				})
			}
			return true
		}
		const choicePart =
			n.tag === "img" ? "img" : p === "check" ? "check" : n.has("icon") ? "checkIcon" : "name"
		Object.assign(
			a,
			resolveForRune({ target: "choiceGroup", part: choicePart, surface: SURFACE, options: { style } }),
		)
		return true
	}

	// 7. Section & Card Frame & Property rows
	if (t === "section") {
		Object.assign(a, resolveForRune({ target: "section", surface: SURFACE }))
		return true
	}
	if (partOf(n, "title", "section")) {
		if (n.children.every((c) => c.text === "")) a.hidden = "1"
		else Object.assign(a, resolveForRune({ target: "section", part: "title", surface: SURFACE }))
		return true
	}
	if (partOf(n, "content", "section")) {
		Object.assign(a, resolveForRune({ target: "section", part: "content", surface: SURFACE }))
		return true
	}
	if (t === "frame" && (option(n, "surface") === undefined || option(n, "surface") === "card")) {
		const fullWidth = tag(n.parent) === "scroll" || tag(n.parent) === "stack"
		Object.assign(
			a,
			resolveForRune({
				target: "frame",
				surface: SURFACE,
				flags: fullWidth ? ["fullWidth"] : undefined,
			}),
		)
		return true
	}
	if (t === "property") {
		const subsequent = n.parent?.children[0] !== n
		Object.assign(
			a,
			resolveForRune({
				target: "property",
				surface: SURFACE,
				flags: subsequent ? ["subsequent"] : undefined,
			}),
		)
		return true
	}
	if (
		partOf(n, "text", "property") ||
		partOf(n, "label", "property") ||
		partOf(n, "description", "property") ||
		partOf(n, "value", "property")
	) {
		Object.assign(a, resolveForRune({ target: "property", part: p, surface: SURFACE }))
		return true
	}

	// 8. Switch toggle
	if (t === "toggle" && option(n, "style") !== "checkbox") {
		bindPlayer(a, "switch")
		const states: State[] = []
		if (option(n, "checked") !== undefined) states.push("checked")
		if (option(n, "disabled") !== undefined) states.push("disabled")
		Object.assign(
			a,
			resolveForRune({
				target: "toggle",
				surface: SURFACE,
				states: states.length ? states : undefined,
			}),
		)
		return true
	}
	if (partOf(n, "knob", "toggle")) {
		bindPlayer(a, "knob", n.parent)
		Object.assign(a, resolveForRune({ target: "toggle", part: "knob", surface: SURFACE }))
		return true
	}

	// 9. Buttons & shortcut caps
	if (t === "button") {
		const variant = option(n, "iconOnly") !== undefined ? "iconOnly" : (option(n, "variant") ?? "primary")
		const flags =
			variant !== "iconOnly" && variant !== "chip" && n.children.some((c) => c.has("icon"))
				? ["hasIcon"]
				: undefined
		const states: State[] = []
		if (option(n, "selected") !== undefined) states.push("selected")
		if (option(n, "destructive") !== undefined) states.push("destructive")
		if (option(n, "disabled") !== undefined || n.attrs.has("disabled")) states.push("disabled")
		Object.assign(
			a,
			resolveForRune({
				target: "button",
				surface: SURFACE,
				options: { variant },
				flags,
				states: states.length ? states : undefined,
			}),
		)
		return true
	}
	if (n.has("icon") && tag(n.parent) === "button") {
		const variant =
			option(n.parent, "iconOnly") !== undefined
				? "iconOnly"
				: (option(n.parent, "variant") ?? "primary")
		const states: ReadonlyArray<State> | undefined =
			option(n.parent, "selected") !== undefined ? ["selected"] : undefined
		Object.assign(
			a,
			resolveForRune({
				target: "button",
				part: "icon",
				surface: SURFACE,
				options: { variant },
				states,
			}),
		)
		return true
	}
	if (p === "shortcut" && tag(n.parent) === "button") {
		Object.assign(a, resolveForRune({ target: "button", part: "shortcut", surface: SURFACE }))
		return true
	}
	if (n.tag === "kbd" && part(n.parent) === "shortcut") {
		Object.assign(a, resolveForRune({ target: "button", part: "kbd", surface: SURFACE }))
		return true
	}

	// 10. Select & options
	if (t === "select") {
		const { options, chosen } = choicesOf(n)
		const disabled = option(n, "disabled") !== undefined || n.attrs.has("disabled")
		Object.assign(
			a,
			resolveForRune({
				target: "select",
				surface: SURFACE,
				states: disabled ? ["disabled"] : undefined,
			}),
			{
				select: numberRow("select", [...SELECT_FACE]),
				chosen: chosen?.children.map((c) => c.text).join("") ?? "",
				sizer: options.map((each) => each.children.map((c) => c.text).join("")).join("\n"),
			},
		)
		if (n.attrs.has("expanded")) a.expanded = "1"
		return true
	}
	if (n.tag === "option" && n.parent && tag(n.parent) === "select") {
		const selected = choicesOf(n.parent).chosen === n
		if (n.parent.attrs.has("expanded")) {
			Object.assign(a, resolveForRune({ target: "select", part: "option", surface: SURFACE }), {
				check: selected ? "1" : "0",
			})
		} else if (!selected) {
			a.hidden = "1"
		}
		Object.assign(a, { option: "1", label: n.label() })
		return true
	}

	// 11. Range slider
	if (t === "slider") {
		Object.assign(a, resolveForRune({ target: "slider", surface: SURFACE }))
		return true
	}
	if (partOf(n, "input", "slider")) {
		Object.assign(a, resolveForRune({ target: "slider", part: "input", surface: SURFACE }), {
			slider: numberRow("slider", [8, 16]),
			range: n.attrs.get("value") ?? "0",
			min: n.attrs.get("min") ?? "0",
			max: n.attrs.get("max") ?? "100",
			step: n.attrs.get("step") ?? "1",
		})
		if (n.attrs.has("disabled")) {
			Object.assign(a, {
				sliderFade: "0.4",
				sliderFill: "ink-text+ink-palette@0.22|ink-text+ink-palette@0.42",
				sliderTrack: "ink-text+ink-palette@0.02|ink-text+ink-palette@0.12",
				sliderEdge: "ink-text+ink-palette@0.18|ink-text+ink-palette@0.32",
			})
		} else {
			Object.assign(a, {
				sliderTrack: "ink-text+ink-palette@0.07|ink-text+ink-palette@0.14",
				sliderEdge: "ink-text+ink-palette@0.32|ink-text+ink-palette@0.48",
			})
		}
		return true
	}
	if (partOf(n, "value", "slider")) {
		Object.assign(a, resolveForRune({ target: "slider", part: "value", surface: SURFACE }))
		return true
	}

	// 12. Badge
	if (t === "badge") {
		Object.assign(a, resolveForRune({ target: "badge", surface: SURFACE }))
		return true
	}
	if (n.has("icon") && tag(n.parent) === "badge") {
		Object.assign(a, resolveForRune({ target: "badge", part: "icon", surface: SURFACE }))
		return true
	}

	// 13. TextField & TextArea
	if (t === "textField") {
		const parentRole = roleOf(n.parent)
		const inBar =
			parentRole === "settings.fieldBar" ||
			parentRole === "settings.storeSearch" ||
			(tag(n.parent) === "stack" &&
				option(n.parent, "axis") === "horizontal" &&
				n.parent?.children.some((c) => tag(c) === "icon" || c.attrs.has("data-ext")))
		Object.assign(
			a,
			resolveForRune({
				target: "textField",
				surface: SURFACE,
				options: { place: inBar ? "inBar" : "standalone" },
			}),
		)
		return true
	}
	if (t === "textArea") {
		Object.assign(a, resolveForRune({ target: "textArea", surface: SURFACE }))
		return true
	}
	if (partOf(n, "label", "textField") || partOf(n, "label", "textArea")) {
		Object.assign(
			a,
			resolveForRune({
				target: tag(n.parent) === "textArea" ? "textArea" : "textField",
				part: "label",
				surface: SURFACE,
			}),
		)
		return true
	}
	if (partOf(n, "input", "textField")) {
		Object.assign(a, resolveForRune({ target: "textField", part: "input", surface: SURFACE }))
		return true
	}
	if (partOf(n, "input", "textArea")) {
		Object.assign(a, resolveForRune({ target: "textArea", part: "input", surface: SURFACE }))
		return true
	}

	// 14. Banner & EmptyState
	if (t === "banner") {
		const inFoot = roleOf(n.parent) === "settings.groupFoot"
		const options: Record<string, string> = {}
		options.place = inFoot ? "inFoot" : "note"
		const tone = option(n, "tone")
		if (tone === "danger" || tone === "success") options.tone = tone
		Object.assign(a, resolveForRune({ target: "banner", surface: SURFACE, options }))
		return true
	}
	if (partOf(n, "description", "banner")) {
		if (roleOf(n.parent?.parent) === "settings.groupFoot") {
			Object.assign(
				a,
				resolveForRune({
					target: "banner",
					part: "description",
					surface: SURFACE,
					options: { place: "inFoot" },
				}),
			)
		}
		return true
	}
	if (t === "emptyState") {
		Object.assign(a, resolveForRune({ target: "emptyState", surface: SURFACE }))
		return true
	}
	if (n.has("icon") && tag(n.parent) === "emptyState") {
		Object.assign(a, resolveForRune({ target: "emptyState", part: "icon", surface: SURFACE }))
		return true
	}

	// 15. Generic stacks, headings, text
	if (t === "stack") {
		const axis = option(n, "axis") === "horizontal" ? "horizontal" : "vertical"
		if (axis === "horizontal") {
			const density = option(n, "density")
			Object.assign(a, {
				axis: "row",
				gap: density === "relaxed" ? "14" : density === "tight" ? "4" : "8",
			})
			if (option(n, "align") === "center") a.align = "center"
			if (option(n, "wrap") !== undefined) a.flexWrap = "1"
		} else {
			if (roleOf(n.parent) === "settings.popularCard") {
				Object.assign(a, { axis: "column", gap: "2", grow: "1", shrink: "1" })
			} else {
				const inRow = tag(n.parent) === "stack" && option(n.parent, "axis") === "horizontal"
				Object.assign(a, {
					axis: "column",
					gap: option(n, "density") === "tight" ? "2" : "8",
				})
				if (inRow) Object.assign(a, { grow: "1", shrink: "1" })
				if (option(n, "align") === "start") a.align = "flex-start"
			}
		}
		return true
	}
	if (t === "heading") {
		Object.assign(a, resolveForRune({ target: "heading", surface: SURFACE }))
		return true
	}
	if (t === "text") {
		const options: Record<string, string> = {}
		const textRole = option(n, "role")
		const tone = option(n, "tone")
		if (textRole !== undefined) options.role = textRole
		if (tone !== undefined) options.tone = tone
		const flags = option(n, "strong") !== undefined ? ["strong"] : undefined
		Object.assign(a, resolveForRune({ target: "text", surface: SURFACE, options, flags }))
		return true
	}

	return false
}

const findItemOwner = (n: Node): Node | undefined => {
	for (let up = n.parent, d = 0; up !== undefined && d < 5; up = up.parent, d++) {
		if (tag(up) === "item") return up
	}
	return undefined
}

const findChoiceGroup = (n: Node): Node | undefined => {
	for (let up: Node | undefined = n, d = 0; up !== undefined && d < 6; up = up.parent, d++) {
		if (tag(up) === "choiceGroup") return up
	}
	return undefined
}
