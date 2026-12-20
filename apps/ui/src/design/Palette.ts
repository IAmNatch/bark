import { registerRuneMeta, registerRuneMetaAll } from "./RuneMeta.ts"
import { barkDesign } from "./Tokens.ts"

const t = barkDesign.tokens
const sz = barkDesign.size
const op = barkDesign.opacity
const fr = barkDesign.focusRing

export const paletteStyles = barkDesign.createStyles({
	sheetBackdrop: {
		pin: { anchor: "topStart", offsetX: t.space[0], offsetY: t.space[0] },
		width: "full",
		height: "full",
		background: t.color.scrim,
	},
	sheetPanel: {
		background: t.color.bg,
		radius: t.radius.xl,
		shadow: t.shadow.palette,
		overflow: "clip",
	},
	searchField: barkDesign.variants({
		base: {},
		variants: {
			style: {
				default: {},
				bare: {
					layout: "row",
					align: "center",
					gap: t.space[12],
					height: sz.paletteField,
					paddingX: t.space[16],
				},
			},
		},
		defaultVariants: { style: "default" },
	}),
	searchIcon: { size: sz.iconLg, color: t.color.muted },
	searchToken: {
		layout: "row",
		align: "center",
		gap: t.space[6],
		height: sz.tokenH,
		paddingX: t.space[8],
		radius: t.radius.sm,
		text: t.text.bodyMd,
		fontWeight: t.weight.semibold,
		background: t.color.accent,
		color: t.color.white,
	},
	searchBox: { grow: true, height: "full", justify: "center", overflow: "clip" },
	searchInput: {
		width: "full",
		height: sz.paletteField,
		paddingY: t.space.paletteInputPadY,
		text: t.text.searchInput,
		fontWeight: t.weight.regular,
		caretColor: t.color.accent,
		selectionBackground: t.color.accent,
		selectionColor: t.color.bg,
		placeholderColor: t.color.muted,
	},
	searchCompletion: {
		pin: { anchor: "topStart", offsetX: t.space[0], offsetY: t.space[0] },
		width: "full",
		height: "full",
		layout: "row",
		align: "center",
		gap: t.space[0],
		text: t.text.searchInput,
		fontWeight: t.weight.regular,
		pointerEvents: "none",
	},
	searchTyped: { opacity: op.hidden },
	searchRest: { background: t.color["accent-completion"], shrink: true },
	searchLeading: { layout: "row", align: "center", gap: t.space[6] },
	searchTrailing: {
		layout: "row",
		align: "center",
		gap: t.space[6],
		color: t.color.muted,
		text: t.text.bodyMd,
	},
	searchLeadingIcon: { size: sz.iconLg, color: t.color.muted },

	list: {
		paddingTop: t.space[3],
		paddingStart: t.space[8],
		paddingEnd: t.space[8],
		paddingBottom: t.space[8],
		overflow: "scrollY",
		scrollPadding: t.space[8],
		borderTop: t.color.line,
		shrink: true,
	},
	listStart: { width: sz.zero, height: sz.zero },

	section: barkDesign.variants({
		base: { layout: "column", gap: t.space[0] },
		variants: {
			subsequent: {
				true: { marginTop: t.space[8], paddingTop: t.space[1], borderTop: t.color.line },
			},
		},
	}),
	sectionTitle: barkDesign.variants({
		base: {},
		variants: {
			style: {
				default: {},
				eyebrow: {
					color: t.color.muted,
					text: t.text.eyebrow,
					fontWeight: t.weight.semibold,
					paddingTop: t.space[10],
					paddingStart: t.space[10],
					paddingEnd: t.space[10],
					paddingBottom: t.space[4],
				},
				list: {
					color: t.color.muted,
					text: t.text.caption,
					fontWeight: t.weight.semibold,
					paddingTop: t.space[14],
					paddingStart: t.space[10],
					paddingEnd: t.space[10],
					paddingBottom: t.space[6],
				},
			},
		},
		defaultVariants: { style: "default" },
	}),
	sectionContent: { layout: "column", gap: t.space[0] },

	item: { layout: "column", gap: t.space[0] },
	itemControl: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			gap: t.space[12],
			height: sz.rowOption,
			paddingX: t.space[10],
			radius: t.radius.md,
			text: t.text.control,
		},
		variants: {
			kind: {
				option: {},
				list: {
					layout: "row",
					align: "center",
					justify: "between",
					gap: t.space[12],
					height: sz.controlRow,
					paddingX: t.space[10],
					radius: t.radius.md,
					text: t.text.bodyMd,
					hover: { backgroundOverlay: t.color.key },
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
	itemDetail: { grow: true, color: t.color.muted, text: t.text.bodyMd, fontWeight: t.weight.regular },
	itemTrailing: barkDesign.variants({
		base: { layout: "row", align: "center", gap: t.space[0], color: t.color.muted, text: t.text.caption },
		variants: { current: { true: { color: t.color.fg } } },
	}),
	itemActions: { layout: "row", align: "center", gap: t.space[6] },
	itemShortcut: { layout: "row", align: "center", gap: t.space[3] },
	itemKbd: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			justify: "center",
			height: sz.kbd,
			minWidth: sz.kbd,
			paddingX: t.space[5],
			radius: t.radius.sm,
			text: t.text.caption,
			fontWeight: t.weight.strong,
			numeric: true,
			background: t.color["fg-4"],
			color: t.color.muted,
			ring: { color: t.color.line, width: 1 },
		},
		variants: { current: { true: { background: t.color.card, color: t.color.fg } } },
	}),
	itemGlyph: barkDesign.variants({
		base: { size: sz.iconLg, color: t.color.muted },
		variants: { current: { true: { color: t.color.fg } } },
	}),
	itemFavicon: { size: sz.iconLg },
	itemRowAction: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			justify: "center",
			size: sz.kbd,
			radius: t.radius.sm,
			opacity: op.hidden,
			hover: { backgroundOverlay: t.color.line },
		},
		variants: { current: { true: { opacity: op.full } } },
	}),
	itemRowActionIcon: {
		size: sz.iconSm,
		color: t.color.muted,
		groupHover: { color: t.color.fg },
	},

	// Palette & FormSheet layout styles (attached directly via `.style(...)` in views)
	band: {
		layout: "row",
		align: "center",
		gap: t.space[10],
		paddingTop: t.space[9],
		paddingEnd: t.space[16],
		paddingBottom: t.space[8],
		paddingStart: t.space[16],
		text: t.text.caption,
		borderTop: t.color.line,
	},
	header: {
		layout: "row",
		align: "center",
		gap: t.space[6],
		height: sz.headerH,
		paddingX: t.space[12],
		color: t.color.muted,
		text: t.text.caption,
		borderBottom: t.color.line,
	},
	bandText: { grow: true, shrink: true },
	bannerAction: {
		layout: "row",
		align: "center",
		justify: "center",
		gap: t.space[5],
		height: sz.controlXs,
		paddingX: t.space[10],
		radius: t.radius.control,
		background: t.color.key,
		color: t.color.fg,
		text: t.text.caption,
		hover: { backgroundOverlay: t.color["fg-5"] },
		focusVisible: { focusRing: fr.muted },
	},
	formHeader: {
		layout: "row",
		align: "center",
		justify: "between",
		gap: t.space[12],
	},
	formFooter: {
		layout: "row",
		align: "center",
		gap: t.space[8],
		paddingTop: t.space[2],
	},
	formStatus: {
		grow: true,
		shrink: true,
		text: t.text.micro,
		color: t.color.muted,
	},
})

registerRuneMeta(paletteStyles.sheetBackdrop, { surfaceMotion: "scrim" })
registerRuneMeta(paletteStyles.sheetPanel, { panel: true, surfaceMotion: "palette" })
registerRuneMeta(paletteStyles.searchInput, { autofocus: true })
registerRuneMetaAll(
	[
		paletteStyles.itemControl({ kind: "option" }),
		paletteStyles.itemControl({ kind: "option", current: true }),
	],
	{ anchor: true },
)
registerRuneMetaAll([paletteStyles.itemKbd(), paletteStyles.itemKbd({ current: true })], { lip: "ink-line" })
registerRuneMetaAll([paletteStyles.itemRowAction(), paletteStyles.itemRowAction({ current: true })], {
	hoverGroup: true,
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
