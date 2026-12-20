import { createStyles, variants } from "@mapletechlabs/tessera/style"
import { barkTokens as t, PALETTE_FIELD } from "./Tokens.ts"

export const paletteStyles = createStyles({
	sheetBackdrop: {
		pin: { anchor: "topStart", offsetX: 0, offsetY: 0 },
		width: "full",
		height: "full",
		background: t.color.scrim,
		host: { rune: { surfaceMotion: "scrim" } },
	},
	sheetPanel: {
		background: t.color.bg,
		radius: t.radius.xl,
		shadow: t.shadow.palette,
		overflow: "clip",
		host: { rune: { panel: true, surfaceMotion: "palette" } },
	},
	searchField: variants({
		base: {},
		variants: {
			style: {
				default: {},
				bare: {
					layout: "row",
					align: "center",
					gap: 12,
					height: PALETTE_FIELD,
					paddingX: 16,
				},
			},
		},
		defaultVariants: { style: "default" },
	}),
	searchIcon: { size: 18, color: t.color.muted },
	searchToken: {
		layout: "row",
		align: "center",
		gap: 6,
		height: 24,
		paddingX: 8,
		radius: t.radius.sm,
		fontSize: 13,
		fontWeight: t.weight.semibold,
		background: t.color.accent,
		color: t.color.white,
	},
	searchBox: { grow: true, height: "full", justify: "center", overflow: "clip" },
	searchInput: {
		width: "full",
		height: PALETTE_FIELD,
		paddingY: (PALETTE_FIELD - 17 * 1.3) / 2,
		fontSize: 17,
		fontWeight: t.weight.regular,
		letterSpacing: -0.17,
		caretColor: t.color.accent,
		selectionBackground: t.color.accent,
		selectionColor: t.color.bg,
		placeholderColor: t.color.muted,
		host: { rune: { autofocus: true } },
	},
	searchCompletion: {
		pin: { anchor: "topStart", offsetX: 0, offsetY: 0 },
		width: "full",
		height: "full",
		layout: "row",
		align: "center",
		gap: 0,
		fontSize: 17,
		fontWeight: t.weight.regular,
		letterSpacing: -0.17,
		pointerEvents: "none",
	},
	searchTyped: { opacity: 0 },
	searchRest: { background: t.color["accent-completion"], shrink: true },
	searchLeading: { layout: "row", align: "center", gap: 6 },
	searchTrailing: { layout: "row", align: "center", gap: 6, color: t.color.muted, fontSize: 13 },
	searchLeadingIcon: { size: 18, color: t.color.muted },

	list: {
		paddingTop: 3,
		paddingStart: 8,
		paddingEnd: 8,
		paddingBottom: 8,
		overflow: "scrollY",
		scrollPadding: 8,
		borderTop: t.color.line,
		shrink: true,
	},
	listStart: { width: 0, height: 0 },

	section: variants({
		base: { layout: "column", gap: 0 },
		variants: {
			subsequent: {
				true: { marginTop: 8, paddingTop: 1, borderTop: t.color.line },
			},
		},
	}),
	sectionTitle: variants({
		base: {},
		variants: {
			style: {
				default: {},
				eyebrow: {
					color: t.color.muted,
					fontSize: 11,
					fontWeight: t.weight.semibold,
					letterSpacing: 0.22,
					paddingTop: 10,
					paddingStart: 10,
					paddingEnd: 10,
					paddingBottom: 4,
				},
				list: {
					color: t.color.muted,
					fontSize: 12,
					fontWeight: t.weight.semibold,
					letterSpacing: 0,
					paddingTop: 14,
					paddingStart: 10,
					paddingEnd: 10,
					paddingBottom: 6,
				},
			},
		},
		defaultVariants: { style: "default" },
	}),
	sectionContent: { layout: "column", gap: 0 },

	item: { layout: "column", gap: 0 },
	itemControl: variants({
		base: {
			layout: "row",
			align: "center",
			gap: 12,
			height: 40,
			paddingX: 10,
			radius: t.radius.md,
			fontSize: 14,
			host: { rune: { anchor: true } },
		},
		variants: {
			kind: {
				option: {},
				list: {
					layout: "row",
					align: "center",
					justify: "between",
					gap: 12,
					height: 36,
					paddingX: 10,
					radius: t.radius.md,
					fontSize: 13,
					hover: { backgroundOverlay: t.color.key },
					host: { rune: { anchor: null } },
				},
			},
			current: {
				true: {
					background: t.color["accent-row"],
					ring: { color: t.color["accent-ring"], width: 1 },
				},
			},
		},
		defaultVariants: { kind: "option" },
	}),
	itemTitle: { overflow: "clip" },
	itemDetail: { grow: true, color: t.color.muted, fontSize: 13, fontWeight: t.weight.regular },
	itemTrailing: variants({
		base: { layout: "row", align: "center", gap: 0, color: t.color.muted, fontSize: 12 },
		variants: { current: { true: { color: t.color.fg } } },
	}),
	itemActions: { layout: "row", align: "center", gap: 6 },
	itemShortcut: { layout: "row", align: "center", gap: 3 },
	itemKbd: variants({
		base: {
			layout: "row",
			align: "center",
			justify: "center",
			height: 22,
			minWidth: 22,
			paddingX: 5,
			radius: t.radius.sm,
			fontSize: 12,
			fontWeight: t.weight.strong,
			numeric: true,
			background: t.color["fg-4"],
			color: t.color.muted,
			ring: { color: t.color.line, width: 1 },
			host: { rune: { lip: "ink-line" } },
		},
		variants: { current: { true: { background: t.color.card, color: t.color.fg } } },
	}),
	itemGlyph: variants({
		base: { size: 18, color: t.color.muted },
		variants: { current: { true: { color: t.color.fg } } },
	}),
	itemFavicon: { size: 18 },
	itemRowAction: variants({
		base: {
			layout: "row",
			align: "center",
			justify: "center",
			size: 22,
			radius: t.radius.sm,
			opacity: 0,
			hover: { backgroundOverlay: t.color.line },
			host: { rune: { hoverGroup: true } },
		},
		variants: { current: { true: { opacity: 1 } } },
	}),
	itemRowActionIcon: {
		size: 14,
		color: t.color.muted,
		groupHover: { color: t.color.fg },
	},

	// Palette & FormSheet layout styles (attached directly via `.style(...)` in views)
	band: {
		layout: "row",
		align: "center",
		gap: 10,
		paddingTop: 9,
		paddingEnd: 16,
		paddingBottom: 8,
		paddingStart: 16,
		fontSize: 12,
		borderTop: t.color.line,
	},
	header: {
		layout: "row",
		align: "center",
		gap: 6,
		height: 48,
		paddingX: 12,
		color: t.color.muted,
		fontSize: 12,
		borderBottom: t.color.line,
	},
	bandText: { grow: true, shrink: true },
	bannerAction: {
		layout: "row",
		align: "center",
		justify: "center",
		gap: 5,
		height: 26,
		paddingX: 10,
		radius: 7,
		background: t.color.key,
		color: t.color.fg,
		fontSize: 12,
		hover: { backgroundOverlay: t.color["fg-5"] },
		focusVisible: { focusRing: { color: t.color.muted, width: 2, offset: 2 } },
	},
	formHeader: {
		layout: "row",
		align: "center",
		justify: "between",
		gap: 12,
	},
	formFooter: {
		layout: "row",
		align: "center",
		gap: 8,
		paddingTop: 2,
	},
	formStatus: {
		grow: true,
		shrink: true,
		fontSize: 11.5,
		color: t.color.muted,
	},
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
