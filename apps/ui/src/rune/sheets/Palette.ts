import { focusRing, pinAnchor, px, ring } from "@mapletechlabs/tessera/style"
import { PALETTE_FIELD, b } from "./Tokens.ts"

export const paletteSheet = b.defineRecipe({
	primitive: "sheet",
	parts: { backdrop: { kind: "part", layer: "underlay" }, panel: "part" },
	base: {
		parts: {
			backdrop: {
				pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
				width: "full",
				height: "full",
				background: "scrim",
				host: { rune: { surfaceMotion: "scrim" } },
			},
			panel: {
				background: "bg",
				radius: "xl",
				shadow: "palette",
				overflow: "clip",
				host: { rune: { panel: true, surfaceMotion: "palette" } },
			},
		},
	},
})

export const paletteSearchField = b.defineRecipe({
	primitive: "searchField",
	parts: {
		icon: "part",
		token: "part",
		box: "part",
		input: { kind: "part", in: "box" },
		completion: { kind: "part", in: "box", layer: "overlay" },
		typed: { kind: "part", in: "completion" },
		rest: { kind: "part", in: "completion" },
		leading: "slot",
		trailing: "slot",
		leadingIcon: "part",
	},
	base: {
		parts: {
			icon: { size: 18, color: "muted" },
			token: {
				layout: "row",
				align: "center",
				gap: 6,
				height: 24,
				paddingX: 8,
				radius: "sm",
				fontSize: 13,
				weight: "semibold",
				background: "accent",
				color: "white",
			},
			box: { grow: true, height: "full", justify: "center", overflow: "clip" },
			input: {
				width: "full",
				height: PALETTE_FIELD,
				paddingY: (PALETTE_FIELD - 17 * 1.3) / 2,
				fontSize: 17,
				weight: "regular",
				tracking: -0.17,
				caretColor: "accent",
				selectionBackground: "accent",
				selectionColor: "bg",
				placeholderColor: "muted",
				host: { rune: { autofocus: true } },
			},
			completion: {
				pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
				width: "full",
				height: "full",
				layout: "row",
				align: "center",
				gap: 0,
				fontSize: 17,
				weight: "regular",
				tracking: -0.17,
				pointerEvents: "none",
			},
			typed: { opacity: 0 },
			rest: { background: "accent-completion", shrink: true },
			leading: { layout: "row", align: "center", gap: 6 },
			trailing: { layout: "row", align: "center", gap: 6, color: "muted", fontSize: 13 },
			leadingIcon: { size: 18, color: "muted" },
		},
	},
	options: {
		style: {
			default: "default",
			values: {
				default: {},
				bare: {
					root: {
						layout: "row",
						align: "center",
						gap: 12,
						height: PALETTE_FIELD,
						paddingX: 16,
					},
				},
			},
		},
	},
})

export const paletteList = b.defineRecipe({
	primitive: "list",
	parts: { start: "part" },
	base: {
		root: {
			paddingTop: 3,
			paddingStart: 8,
			paddingEnd: 8,
			paddingBottom: 8,
			overflow: "scrollY",
			scrollPadding: 8,
			ruleTop: "line",
			shrink: true,
		},
		parts: {
			start: { width: 0, height: 0 },
		},
	},
})

export const paletteSection = b.defineRecipe({
	primitive: "section",
	parts: { title: "part", content: "part" },
	base: {
		root: { layout: "column", gap: 0 },
		parts: { content: { layout: "column", gap: 0 } },
	},
	options: {
		style: {
			default: "default",
			values: {
				default: {},
				eyebrow: {
					parts: {
						title: {
							color: "muted",
							fontSize: 11,
							weight: "semibold",
							tracking: 0.22,
							paddingTop: 10,
							paddingStart: 10,
							paddingEnd: 10,
							paddingBottom: 4,
						},
					},
				},
				list: {
					parts: {
						title: {
							color: "muted",
							fontSize: 12,
							weight: "semibold",
							tracking: 0,
							paddingTop: 14,
							paddingStart: 10,
							paddingEnd: 10,
							paddingBottom: 6,
						},
					},
				},
			},
		},
	},
	flags: {
		subsequent: {
			root: { marginTop: 8, paddingTop: 1, ruleTop: "line" },
		},
	},
})

export const paletteItem = b.defineRecipe({
	primitive: "item",
	parts: {
		control: "part",
		title: { kind: "part", in: "control" },
		detail: { kind: "part", in: "control" },
		trailing: { kind: "slot", in: "control" },
		actions: { kind: "slot", in: "control" },
		shortcut: { kind: "part", in: "control" },
		kbd: { kind: "part", in: "shortcut" },
		glyph: { kind: "part", in: "control" },
		favicon: { kind: "part", in: "control" },
		rowAction: { kind: "part", in: "actions" },
		rowActionIcon: { kind: "part", in: "rowAction" },
	},
	base: {
		root: { layout: "column", gap: 0 },
		parts: {
			control: {
				layout: "row",
				align: "center",
				gap: 12,
				height: 40,
				paddingX: 10,
				radius: "md",
				fontSize: 14,
				host: { rune: { anchor: true } },
			},
			title: { overflow: "clip" },
			detail: { grow: true, color: "muted", fontSize: 13, weight: "regular" },
			trailing: { layout: "row", align: "center", gap: 0, color: "muted", fontSize: 12 },
			actions: { layout: "row", align: "center", gap: 6 },
			shortcut: { layout: "row", align: "center", gap: 3 },
			kbd: {
				layout: "row",
				align: "center",
				justify: "center",
				height: 22,
				minWidth: 22,
				paddingX: 5,
				radius: "sm",
				fontSize: 12,
				weight: "strong",
				numeric: true,
				background: "fg-4",
				color: "muted",
				ring: ring("line", 1),
				host: { rune: { lip: "ink-line" } },
			},
			glyph: { size: 18, color: "muted" },
			favicon: { size: 18 },
			rowAction: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 22,
				radius: "sm",
				opacity: 0,
			},
			rowActionIcon: { size: 14, color: "muted" },
		},
		states: {
			hover: { parts: { rowAction: { backgroundOverlay: "line" } } },
		},
		partStates: {
			rowAction: {
				hover: { parts: { rowActionIcon: { color: "fg" } } },
			},
		},
	},
	options: {
		kind: {
			default: "option",
			values: {
				option: {},
				list: {
					parts: {
						control: {
							layout: "row",
							align: "center",
							justify: "between",
							gap: 12,
							height: 36,
							paddingX: 10,
							radius: "md",
							fontSize: 13,
							host: { rune: { anchor: null } },
						},
					},
					states: {
						hover: { parts: { control: { backgroundOverlay: "key" } } },
					},
				},
			},
		},
	},
	states: {
		current: {
			parts: {
				control: {
					background: "accent-row",
					ring: ring("accent-ring", 1),
				},
				trailing: { color: "fg" },
				glyph: { color: "fg" },
				kbd: { background: "card", color: "fg" },
				rowAction: { opacity: 1 },
			},
		},
	},
})

export const paletteBandRole = b.role("palette.band", {
	layout: "row",
	align: "center",
	gap: 10,
	paddingTop: 9,
	paddingEnd: 16,
	paddingBottom: 8,
	paddingStart: 16,
	fontSize: 12,
	ruleTop: "line",
})

export const paletteHeaderRole = b.role("palette.header", {
	layout: "row",
	align: "center",
	gap: 6,
	height: 48,
	paddingX: 12,
	color: "muted",
	fontSize: 12,
	ruleBottom: "line",
})

export const paletteBandTextRole = b.role("palette.bandText", { grow: true, shrink: true })

export const paletteBannerActionRole = b.role(
	"palette.bannerAction",
	{
		layout: "row",
		align: "center",
		justify: "center",
		gap: 5,
		height: 26,
		paddingX: 10,
		radius: px(7),
		background: "key",
		color: "fg",
		fontSize: 12,
	},
	{ hover: { backgroundOverlay: "fg-5" }, focusVisible: { focusRing: focusRing("muted", 2, 2) } },
)

export const formHeaderRole = b.role("formSheet.header", {
	layout: "row",
	align: "center",
	justify: "between",
	gap: 12,
})

export const formFooterRole = b.role("formSheet.footer", {
	layout: "row",
	align: "center",
	gap: 8,
	paddingTop: 2,
})

export const formStatusRole = b.role("formSheet.status", {
	grow: true,
	shrink: true,
	fontSize: 11.5,
	color: "muted",
})

/** Surface 2: Palette / Archive / History / Shortcuts sheets (uses base palette recipes). */
export const paletteSurface = b.defineSurface({
	name: "palette",
})

// Sizes and positions use logical points. The manifest supplies a content height only for mods.
const detentLimit = new Map([
	["fit", 520],
	["medium", 600],
	["large", 640],
])
const paletteWidth = (w: number) => Math.max(1, Math.min(640, w - 48))
export const rowTitleWidth = (w: number) => Math.max(1, (paletteWidth(w) - 36) * 0.62)
export function panelFrame(w: number, h: number, form: boolean, detent?: string, commandHeight?: string) {
	if (!form && commandHeight !== undefined) {
		const asked = Number(commandHeight)
		const width = Math.min(600, Math.max(1, w - 16))
		const height = Math.max(1, Math.min(48 + (Number.isFinite(asked) ? asked : 0), h - 16))
		return {
			width,
			height,
			left: 8 + Math.max(0, Math.min((w - width) / 2 - 8, w - width - 16)),
			top: 8 + Math.max(0, Math.min(h * 0.15 - 8, h - height - 16)),
		}
	}
	const width = form ? Math.min(520, paletteWidth(w)) : paletteWidth(w)
	const limit = form ? 520 : (detentLimit.get(detent ?? "") ?? 520)
	return {
		width,
		left: (w - width) / 2,
		top: h * 0.18,
		maxHeight: Math.max(1, Math.min(limit, h * 0.82 - 24)),
	}
}
