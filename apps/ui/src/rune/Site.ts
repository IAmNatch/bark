import type { BrowserState } from "@bark/protocol"
import type { Node } from "./Host.ts"
import { nativeStyle, type ShellStyle } from "./Styles.ts"

type Attributes = Record<string, string>
const row = { layout: "row", align: "center" } as const
const center = { ...row, justify: "center" } as const
const button = { ...center, hover: "key", press: "line" } as const

const tints = { rose: "#ffc2cf", amber: "#ffd99a", lime: "#d4f5a3", sky: "#b8dcff", violet: "#d8c8ff" }
// The action strip and security footer stay outside the scrolling region.
// The panel takes its natural height until it reaches the bottom of the window.
const styles = Object.fromEntries(
	Object.entries({
		"site-popover": { width: 304, radius: 18, inset: [14, 8, 12, 8], background: "palette", gap: 0 },
		"site-actions": { ...row, height: 40, gap: 8, margin: [0, 6, 0, 6] },
		"site-action": { ...button, height: 40, expand: true, radius: 11, shadow: true },
		"site-scroll": { gap: 0, margin: [6, 0, 6, 0], inset: [0, 0, 6, 0] },
		"site-heading": { height: 20, justify: "center", margin: [18, 6, 8, 6] },
		"site-row": { ...row, height: 52, gap: 12, inset: [0, 6, 0, 6], radius: 14 },
		"site-row-icon": { ...center, width: 40, height: 40, radius: 20 },
		"site-row-text": { expand: true, justify: "center", gap: 1 },
		"site-zoom": { ...row, gap: 6 },
		"site-round": { ...button, width: 32, height: 32, radius: 16 },
		"site-footer": { ...row, justify: "between", height: 45, inset: [12, 6, 0, 6] },
		"site-secure": { ...row, gap: 6, height: 32, radius: 10, inset: [0, 12, 0, 9], background: "key" },
		"boost-heading": { ...row, justify: "between", height: 40, inset: [12, 6, 8, 6] },
		"boost-switch": { ...center, width: 36, height: 22 },
		"boost-settings": { gap: 10, margin: [0, 6, 6, 6] },
		"boost-setting": { gap: 5 },
		"boost-chips": { ...row, gap: 6 },
		"boost-chip": { ...button, height: 32, expand: true, radius: 10, background: "key" },
		"boost-swatch": { height: 16, width: 16, radius: 8 },
		"boost-code": { gap: 10, inset: [0, 6, 0, 6] },
		"boost-code-header": { ...row, gap: 10 },
		"boost-code-label": { gap: 5 },
		"boost-code-field": { height: 132, padding: 8, radius: 10, background: "key" },
		"boost-code-buttons": { ...row, justify: "between" },
		"boost-text-button": { ...button, radius: 9, height: 32, inset: [0, 10, 0, 10] },
		"boost-row-button": {
			...row,
			height: 52,
			expand: true,
			gap: 12,
			radius: 14,
			hover: "key",
			press: "line",
		},
	} satisfies Record<string, ShellStyle>).map(([name, value]) => [name, nativeStyle(value, false)]),
)

export function sitePaint(a: Attributes) {
	const dark = a.scheme === "dark"
	const ink = a["ink-text"]
	if (!ink) return
	a.siteWell = ink + (dark ? "20" : "1b")
	a.siteWellHover = ink + "34"
	a.siteMuted = ink + (dark ? "b5" : "bc")
	a.siteButton = dark ? "#00000048" : "#ffffffee"
	a.siteButtonHover = dark ? "#00000070" : "#ffffff"
	a.siteBlocked = dark ? "#ff9c8f" : "#b3261e"
	a.siteBlockedFill = a.siteBlocked + "29"
}

// Use the actual trigger midpoint, including when a narrow viewport clamps
// the panel away from its ideal location. The tip is also the scale origin.
function position(
	a: Attributes,
	w: number,
	h: number,
	anchor: { x: number; y: number; width: number; height: number },
) {
	const width = Math.min(304, Math.max(1, w - 16))
	const center = anchor.x + anchor.width / 2
	const x = Math.max(8, Math.min(w - width - 8, center - width / 2))
	const y = Math.max(8, Math.min(h - 184, anchor.y + anchor.height + 17))
	const tip = Math.max(28, Math.min(width - 28, center - x))
	Object.assign(a, {
		panel: "1",
		absolute: "1",
		left: String(x),
		top: String(y),
		width: String(width),
		maxHeight: String(Math.max(1, h - y - 12)),
		siteCard: String(tip / width),
		tip: String(tip),
	})
}

export function siteStyle(n: Node, a: Attributes, w: number, h: number, overlay: BrowserState["overlay"]) {
	if (overlay?._tag !== "SiteControls") return false
	const parent = n.parent
	const name = n.style?.classes[0] ?? ""
	const recipe = Object.hasOwn(styles, name) ? styles[name] : undefined
	if (recipe) Object.assign(a, recipe)
	const icon = n.has("icon")
	if (
		icon &&
		parent &&
		(parent.has("site-action") ||
			parent.has("site-row-icon") ||
			parent.has("site-round") ||
			parent.has("site-secure"))
	) {
		a.width = a.height = parent.has("site-round") || parent.has("site-secure") ? "16" : "18"
		a.color = parent.item?.attrs.color ?? "ink-text"
		if (parent.has("done")) a.confirm = "1"
		return true
	}
	switch (name) {
		case "site-popover":
			position(a, w, h, overlay.anchor)
			break
		case "site-arrow":
			Object.assign(a, {
				absolute: "1",
				top: "-14",
				left: String(Number(parent?.item?.attrs.tip ?? 152) - 18),
				width: "36",
				height: "15",
				glyph: "site-arrow",
				color: "ink-palette",
				inert: "1",
			})
			break
		case "site-action":
			a.anchor = "1"
			a.title = n.attrs.get("data-tip") ?? ""
			a.fill = n.has("done") ? "ink-text" : "siteButton"
			a.color = n.has("done") ? "ink-palette" : "ink-text"
			a.hover = n.has("done") ? "ink-text" : "siteButtonHover"
			break
		case "boost-code":
		case "site-scroll":
			a.scroll = a.shrink = "1"
			break
		case "boost-settings":
			if (n.has("off")) a.opacity = "0.5"
			break
		case "boost-switch":
			a.switch = n.has("on") ? "on" : "off"
			break
		case "boost-chip":
			if (n.has("chosen"))
				Object.assign(a, {
					fill: "ink-text",
					color: "ink-palette",
					hover: "ink-text",
					press: "ink-text",
				})
			else a.hover = "siteWell"
			break
		case "boost-swatch": {
			a.round = "1"
			const tint = Object.entries(tints).find(([key]) => n.has("tint-" + key))
			if (tint) a.fill = tint[1]
			else {
				a.glyph = "icon-block"
				a.color = parent?.item?.attrs.color ?? "ink-text"
			}
			break
		}
		case "boost-font":
		case "boost-colors":
			a.color = parent?.item?.attrs.color ?? "ink-text"
			a.weight = "600"
			a.size = name === "boost-font" ? "15" : "12"
			if (name === "boost-font") a.family = n.style?.classes[1] ?? ""
			break
		case "boost-code-note":
		case "boost-setting-label":
		case "boost-code-label":
			Object.assign(a, { size: "12", weight: "500", color: "siteMuted" })
			break
		case "boost-code-field":
			Object.assign(a, {
				size: "12",
				color: "ink-text",
				family: "font-mono",
				placeholder: n.attrs.get("placeholder") ?? "",
			})
			break
		case "boost-text-button":
			if (n.has("danger")) a.color = "siteBlocked"
			else
				Object.assign(a, {
					fill: "ink-text",
					color: "ink-palette",
					hover: "ink-text",
					press: "ink-text",
				})
			break
		case "boost-code-title":
			Object.assign(a, { size: "15", weight: "650", grow: "1", clip: "1" })
			break
		case "site-heading":
			if (parent?.parent?.has("site-scroll") && parent.parent.children[0] === parent)
				a["margin-top"] = "12"
			if (parent?.has("boost-heading")) {
				delete a["margin-top"]
				delete a["margin-bottom"]
				delete a["margin-left"]
			}
			Object.assign(a, { size: "15", weight: "700", tracking: "-0.22", color: "ink-text" })
			break
		case "boost-row-button":
		case "site-row":
			if (n.tag === "button") {
				const text = n.children.find((child) => child.has("site-row-text"))
				if (text) a.label = text.children.map((child) => child.label()).join(", ")
				a.hover = "ink-key"
				a.press = "ink-line"
			}
			break
		case "site-row-icon": {
			const row = parent?.has("boost-row-button") ? parent.parent : parent
			a.round = "1"
			a.fill = row?.has("on") ? "ink-text" : row?.has("blocked") ? "siteBlockedFill" : "siteWell"
			a.color = row?.has("on") ? "ink-palette" : row?.has("blocked") ? "siteBlocked" : "siteMuted"
			break
		}
		case "site-row-text":
			a.clip = "1"
			break
		case "site-row-title":
			Object.assign(a, { size: "15", weight: "650", tracking: "-0.15", color: "ink-text" })
			break
		case "site-row-state":
			Object.assign(a, {
				size: "13",
				weight: "450",
				color: parent?.parent?.has("blocked") ? "siteBlocked" : "siteMuted",
			})
			break
		case "site-round":
			Object.assign(a, { anchor: "1", round: "1", fill: "siteWell", hover: "siteWellHover" })
			break
		case "site-secure":
			Object.assign(a, { size: "14", weight: "650", tracking: "-0.14" })
			if (n.has("insecure")) Object.assign(a, { fill: "siteBlockedFill", color: "siteBlocked" })
			break
		default:
			return recipe !== undefined
	}
	return true
}
