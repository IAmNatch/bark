import { registerRuneMeta } from "./RuneMeta.ts"
import { barkDesign } from "./Tokens.ts"

const t = barkDesign.tokens
const sz = barkDesign.size
const op = barkDesign.opacity
const fr = barkDesign.focusRing

/** Narrow Form Sheet (Feedback) — clean form field, button, and heading styles. */
export const formSheetStyles = barkDesign.createStyles({
	textField: { layout: "column", gap: t.space[0] },
	textFieldLabel: { hidden: true },
	textFieldInput: {
		height: sz.formInputH,
		paddingX: t.space[10],
		paddingY: t.space[8],
		radius: t.radius.tile,
		background: t.color.card,
		color: t.color.fg,
		text: t.text.bodyMd,
		caretColor: t.color.accent,
		selectionBackground: t.color.accent,
		selectionColor: t.color.bg,
		placeholderColor: t.color.muted,
		shadow: t.shadow.fieldInset,
		focusVisible: {
			shadow: t.shadow.fieldFocus,
		},
		disabled: { opacity: op.muted },
	},
	button: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			justify: "center",
			height: sz.controlMd,
			paddingX: t.space[14],
			radius: t.radius.tile,
			text: t.text.bodyMd,
			fontWeight: t.weight.strong,
			focusVisible: { focusRing: fr.muted },
			disabled: { opacity: op.disabledMid },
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
	heading: {
		paddingStart: t.space[2],
		text: t.text.control,
		fontWeight: t.weight.semibold,
		color: t.color.fg,
	},
})

/** Tab Switcher (`TabSwitcher.ts`) — exact Arc 1.170 fractional measures & overlay favicon. */
export const switcherStyles = barkDesign.createStyles({
	sheetBackdrop: {
		pin: { anchor: "topStart", offsetX: t.space[0], offsetY: t.space[0] },
		width: "full",
		height: "full",
	},
	sheetPanel: {
		layout: "row",
		align: "center",
		gap: t.space.switcherGap,
		paddingY: t.space.switcherTop,
		paddingX: t.space.switcherSide,
		radius: t.radius.switcherPanel,
		background: t.color.bg,
		shadow: t.shadow.palette,
		ring: { color: t.color.line },
	},
	list: {
		layout: "row",
		align: "center",
		gap: t.space.switcherGap,
	},
	listStart: { width: sz.zero, height: sz.zero },
	item: { layout: "column" },
	itemControl: barkDesign.variants({
		base: {
			layout: "column",
			width: sz.switcherCardW,
			height: sz.switcherCardH,
			paddingTop: t.space.switcherThumbTop,
			paddingStart: t.space.switcherThumbLeft,
			paddingEnd: t.space.switcherThumbLeft,
			gap: t.space[0],
			radius: t.radius.tile,
		},
		variants: {
			current: { true: { background: t.color["card-lit"] } },
		},
	}),
	itemThumb: {
		layout: "row",
		align: "center",
		justify: "center",
		width: sz.switcherThumbW,
		height: sz.switcherThumbH,
		radius: t.radius.thumb,
		background: t.color.key,
		shadow: t.shadow.card,
		overflow: "clip",
	},
	itemImg: { width: "full", height: "full", objectFit: "cover", objectPosition: "top" },
	itemFallback: {
		layout: "row",
		align: "center",
		justify: "center",
		size: sz.controlLg,
		radius: t.radius.tile,
	},
	itemFallbackIcon: { size: sz.controlLg },
	itemTitle: {
		layout: "row",
		align: "center",
		width: sz.switcherThumbW,
		height: sz.switcherTitleH,
		paddingStart: t.space[26],
		paddingEnd: t.space[2],
		text: t.text.control,
		fontWeight: t.weight.strong,
	},
	itemTrailing: {
		pin: {
			anchor: "topStart",
			offsetX: t.space.switcherTrailingX,
			offsetY: t.space.switcherTrailingY,
		},
		size: sz.iconBase,
	},
	itemFavicon: { size: sz.iconBase },
})

registerRuneMeta(switcherStyles.sheetPanel, { panel: true })

/** Find Bar (`FindBar.ts`). */
export const findBarStyles = barkDesign.createStyles({
	searchField: { layout: "row", align: "center", grow: true, gap: t.space[2] },
	searchIcon: { color: t.color.muted, marginEnd: t.space[8] },
	searchBox: { layout: "row", align: "center", grow: true, shrink: true },
	searchInput: {
		grow: true,
		paddingY: t.space.findBarInputPadY,
		color: t.color.fg,
		text: t.text.control,
		placeholderColor: t.color.muted,
		caretColor: t.color.accent,
		selectionBackground: t.color.accent,
		selectionColor: t.color.bg,
	},
	searchTrailing: { layout: "row", align: "center", gap: t.space[2] },
	banner: { text: t.text.caption, color: t.color.muted, numeric: true, marginX: t.space[6] },
	bannerDescription: { text: t.text.caption, color: t.color.muted, numeric: true, marginX: t.space[6] },
	button: {
		layout: "row",
		align: "center",
		justify: "center",
		size: sz.controlSm,
		radius: t.radius.tile,
		color: t.color.muted,
		hover: { backgroundOverlay: t.color.tile },
		press: { backgroundOverlay: t.color["tile-hover"] },
		disabled: { opacity: op.disabled },
	},
	buttonIcon: {
		groupHover: { color: t.color.fg },
	},
})

registerRuneMeta(findBarStyles.button, { hoverGroup: true })
