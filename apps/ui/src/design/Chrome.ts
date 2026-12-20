import { createStyles, variants } from "@mapletechlabs/tessera/style"
import { barkTokens as t, FIND_BAR_HEIGHT, SWITCHER_MEASURES } from "./Tokens.ts"

/** Narrow Form Sheet (Feedback) — clean form field, button, and heading styles. */
export const formSheetStyles = createStyles({
	textField: { layout: "column", gap: 0 },
	textFieldLabel: { hidden: true },
	textFieldInput: {
		height: 13 * 1.3 + 16,
		paddingX: 10,
		paddingY: 8,
		radius: 8,
		background: t.color.card,
		color: t.color.fg,
		fontSize: 13,
		lineHeight: 13 * 1.3,
		caretColor: t.color.accent,
		selectionBackground: t.color.accent,
		selectionColor: t.color.bg,
		placeholderColor: t.color.muted,
		shadow: [{ x: 0, y: 0, blur: 0, spread: 1, color: t.color.line, inset: true }],
		focusVisible: {
			shadow: [
				{ x: 0, y: 0, blur: 0, spread: 1, color: t.color.accent, inset: true },
				{ x: 0, y: 0, blur: 0, spread: 3, color: t.color["accent-wash"] },
			],
		},
		disabled: { opacity: 0.6 },
	},
	button: variants({
		base: {
			layout: "row",
			align: "center",
			justify: "center",
			height: 30,
			paddingX: 14,
			radius: 8,
			fontSize: 13,
			fontWeight: t.weight.strong,
			focusVisible: { focusRing: { color: t.color.muted, width: 2, offset: 2 } },
			disabled: { opacity: 0.45 },
		},
		variants: {
			variant: {
				primary: {
					background: t.color.fg,
					color: t.color.bg,
					hover: { backgroundOverlay: t.color["fg-90"] },
				},
				quiet: {
					color: t.color.muted,
					hover: { backgroundOverlay: t.color.key },
				},
				secondary: {
					background: t.color.key,
					color: t.color.fg,
					hover: { backgroundOverlay: t.color["fg-5"] },
				},
			},
		},
		defaultVariants: { variant: "primary" },
	}),
	heading: { paddingStart: 2, fontSize: 14, fontWeight: t.weight.semibold, color: t.color.fg },
})

/** Tab Switcher (`TabSwitcher.ts`) — exact Arc 1.170 fractional measures & overlay favicon. */
export const switcherStyles = createStyles({
	sheetBackdrop: {
		pin: { anchor: "topStart", offsetX: 0, offsetY: 0 },
		width: "full",
		height: "full",
	},
	sheetPanel: {
		layout: "row",
		align: "center",
		gap: SWITCHER_MEASURES.card.pitch - SWITCHER_MEASURES.card.width,
		paddingY: SWITCHER_MEASURES.top,
		paddingX: SWITCHER_MEASURES.side,
		radius: 26,
		background: t.color.bg,
		shadow: t.shadow.palette,
		ring: { color: t.color.line, width: 0.5 },
		host: { rune: { panel: true } },
	},
	list: {
		layout: "row",
		align: "center",
		gap: SWITCHER_MEASURES.card.pitch - SWITCHER_MEASURES.card.width,
	},
	listStart: { width: 0, height: 0 },
	item: { layout: "column" },
	itemControl: variants({
		base: {
			layout: "column",
			width: SWITCHER_MEASURES.card.width,
			height: SWITCHER_MEASURES.card.height,
			paddingTop: SWITCHER_MEASURES.thumb.top,
			paddingStart: SWITCHER_MEASURES.thumb.left,
			paddingEnd: SWITCHER_MEASURES.thumb.left,
			gap: 0,
			radius: 8,
		},
		variants: {
			current: { true: { background: t.color["card-lit"] } },
		},
	}),
	itemThumb: {
		layout: "row",
		align: "center",
		justify: "center",
		width: SWITCHER_MEASURES.thumb.width,
		height: SWITCHER_MEASURES.thumb.height,
		radius: 6.5,
		background: t.color.key,
		shadow: t.shadow.card,
		overflow: "clip",
	},
	itemImg: { width: "full", height: "full", objectFit: "cover", objectPosition: "top" },
	itemFallback: { layout: "row", align: "center", justify: "center", size: 32, radius: 8 },
	itemFallbackIcon: { size: 32 },
	itemTitle: {
		layout: "row",
		align: "center",
		width: SWITCHER_MEASURES.thumb.width,
		height: 41,
		paddingStart: 26,
		paddingEnd: 2,
		fontSize: 14,
		fontWeight: t.weight.strong,
	},
	itemTrailing: {
		pin: {
			anchor: "topStart",
			offsetX: SWITCHER_MEASURES.thumb.left + 2,
			offsetY: SWITCHER_MEASURES.thumb.top + SWITCHER_MEASURES.thumb.height + 12.5,
		},
		size: 16,
	},
	itemFavicon: { size: 16 },
})

/** Find Bar (`FindBar.ts`). */
export const findBarStyles = createStyles({
	searchField: { layout: "row", align: "center", grow: true, gap: 2 },
	searchIcon: { color: t.color.muted, marginEnd: 8 },
	searchBox: { layout: "row", align: "center", grow: true, shrink: true },
	searchInput: {
		grow: true,
		paddingY: (FIND_BAR_HEIGHT - 14 * 1.3) / 2,
		color: t.color.fg,
		fontSize: 14,
		placeholderColor: t.color.muted,
		caretColor: t.color.accent,
		selectionBackground: t.color.accent,
		selectionColor: t.color.bg,
	},
	searchTrailing: { layout: "row", align: "center", gap: 2 },
	banner: { fontSize: 12, color: t.color.muted, numeric: true, marginX: 6 },
	bannerDescription: { fontSize: 12, color: t.color.muted, numeric: true, marginX: 6 },
	button: {
		layout: "row",
		align: "center",
		justify: "center",
		size: 28,
		radius: 8,
		color: t.color.muted,
		hover: { backgroundOverlay: t.color.tile },
		press: { backgroundOverlay: t.color["tile-hover"] },
		disabled: { opacity: 0.4 },
		host: { rune: { hoverGroup: true } },
	},
	buttonIcon: {
		groupHover: { color: t.color.fg },
	},
})
