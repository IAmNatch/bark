import { registerRuneMeta, registerRuneMetaAll } from "./RuneMeta.ts"
import { barkDesign } from "./Tokens.ts"

const t = barkDesign.tokens
const sz = barkDesign.size
const op = barkDesign.opacity
const sc = barkDesign.scale
const z = barkDesign.zIndex
const fr = barkDesign.focusRing

const NAV_SEARCH_GAP = 8
/** What the search takes of the Settings navigation, its gap to the sections included. */
export const NAV_SEARCH = 28 + 2 * 4 + NAV_SEARCH_GAP

export const settingsStyles = barkDesign.createStyles({
	// Settings layout & container styles (attached via `.style(...)` in views)
	rootSplit: { layout: "row", align: "stretch", gap: t.space[0], width: "full", height: "full" },
	nav: {
		paddingEnd: t.space[13],
		paddingBottom: t.space[12],
		paddingStart: t.space[12],
		overflow: "scrollY",
		scrollbar: "auto",
	},
	navHeader: { layout: "row", align: "center", gap: t.space[9], paddingX: t.space[8] },
	navTitle: { text: t.text.navTitle, fontWeight: t.weight.navTitle },
	panel: { layout: "column", grow: true },
	panelHeader: { layout: "row", align: "center", justify: "between" },
	panelTitle: { text: t.text.heading, fontWeight: t.weight.header },
	closeButton: {
		layout: "row",
		align: "center",
		justify: "center",
		size: sz.controlSm,
		radius: t.radius.lg,
		color: t.color.muted,
		hover: { backgroundOverlay: t.color.line },
		press: { scale: sc.press },
		focusVisible: { focusRing: fr.muted },
	},
	page: {
		grow: true,
		overflow: "scrollY",
		scrollPadding: t.space[8],
		scrollbar: "auto",
		paddingTop: t.space[4],
		paddingBottom: t.space[28],
	},
	groupFoot: barkDesign.variants({
		base: { layout: "row", align: "center", justify: "end", gap: t.space[12], marginTop: t.space[14] },
		variants: { split: { true: { justify: "between" } } },
	}),
	tabRow: {
		layout: "row",
		justify: "between",
		align: "center",
		gap: t.space[10],
		wrap: true,
		marginBottom: t.space[14],
	},
	sectionLine: {
		layout: "row",
		justify: "between",
		align: "center",
		gap: t.space[10],
		wrap: true,
		marginBottom: t.space[8],
		color: t.color.muted,
		text: t.text.micro,
	},
	sectionHeading: {
		text: t.text.sectionHeading,
		fontWeight: t.weight.header,
		color: t.color.fg,
		marginBottom: t.space[0],
	},
	companionBanner: {
		layout: "row",
		justify: "between",
		align: "center",
		wrap: true,
		gap: t.space[10],
		marginBottom: t.space[14],
		paddingX: t.space[14],
		paddingY: t.space[12],
		radius: t.radius.sheet,
		background: t.color.key,
	},
	cardRow: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			gap: t.space[16],
			minHeight: sz.rowTall,
			marginX: t.space[16],
			paddingY: t.space[12],
		},
		variants: {
			subsequent: { true: { borderTop: t.color.divider, paddingTop: t.space[13] } },
		},
	}),
	storeSearch: {
		layout: "row",
		align: "center",
		gap: t.space[8],
		marginTop: t.space[0],
		marginBottom: t.space[17],
		paddingTop: t.space[4],
		paddingEnd: t.space[6],
		paddingBottom: t.space[4],
		paddingStart: t.space[12],
		radius: t.radius.action,
		background: t.color.key,
		color: t.color.muted,
		focusWithin: { focusRing: fr.focusFlush },
	},
	fieldBar: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			gap: t.space[8],
			paddingTop: t.space[4],
			paddingEnd: t.space[4],
			paddingBottom: t.space[4],
			paddingStart: t.space[12],
			radius: t.radius.action,
			background: t.color.key,
			color: t.color.muted,
			focusWithin: { focusRing: fr.focusFlush },
		},
		variants: {
			place: {
				standalone: { marginTop: t.space[14] },
				inCard: {},
			},
		},
		defaultVariants: { place: "standalone" },
	}),
	aboutHeader: { layout: "row", align: "center", gap: t.space[14], marginBottom: t.space[20] },
	detailHeader: { layout: "row", align: "center", gap: t.space[14], width: "full" },
	cardBody: barkDesign.variants({
		base: { layout: "column", align: "stretch", gap: t.space[10], padding: t.space[16] },
		variants: {
			density: {
				regular: {},
				relaxed: { gap: t.space[14], padding: t.space[19] },
			},
			align: {
				stretch: {},
				start: { align: "start" },
			},
		},
		defaultVariants: { density: "regular", align: "stretch" },
	}),
	cardSubSection: barkDesign.variants({
		base: {
			layout: "column",
			align: "stretch",
			gap: t.space[8],
			marginX: t.space[16],
			paddingY: t.space[12],
		},
		variants: {
			subsequent: { true: { borderTop: t.color.divider, paddingTop: t.space[13] } },
		},
	}),
	popularCard: {
		layout: "row",
		align: "center",
		gap: t.space[10],
		padding: t.space[13],
		radius: t.radius.circleSm,
		background: t.color["settings-surface"],
		borderColor: t.color.divider,
		borderWidth: "hairline",
		shadow: t.shadow.settingsCard,
	},
	themeDelete: {
		pin: { anchor: "topEnd", offsetX: t.space[4], offsetY: t.space[4] },
		size: sz.iconXl,
		radius: t.radius.sheet,
		align: "center",
		justify: "center",
		background: t.color["theme-delete-bg"],
		color: t.color.white,
		opacity: op.hidden,
		groupHover: { opacity: op.full },
	},
	intro: barkDesign.variants({
		base: {
			marginBottom: t.space[16],
			color: t.color.muted,
			text: t.text.bodyMdRelaxed,
			fontWeight: t.weight.regular,
		},
		variants: {
			inSection: { true: { marginTop: barkDesign.neg(t.space[4]), marginBottom: t.space[12] } },
		},
	}),
	appIconHero: { size: sz.appIconHero, marginY: barkDesign.neg(t.space[4]) },
	windowPreviewGroup: { layout: "column" },

	// Settings control styles
	sheetBackdrop: {
		pin: { anchor: "topStart", offsetX: t.space[0], offsetY: t.space[0] },
		width: "full",
		height: "full",
		background: t.color.scrim,
	},
	sheetPanel: {
		layout: "row",
		align: "stretch",
		gap: t.space[0],
		radius: t.radius.settingsPanel,
		background: t.color.bg,
		shadow: t.shadow.palette,
		overflow: "clip",
	},
	section: { layout: "column", gap: t.space[0], marginBottom: t.space[24] },
	sectionTitle: { marginBottom: t.space[9], text: t.text.sectionTitle, fontWeight: t.weight.header },
	sectionContent: { layout: "column", gap: t.space[0] },
	frame: barkDesign.variants({
		base: {
			radius: t.radius.circleSm,
			padding: t.space[1],
			background: t.color["settings-surface"],
			borderColor: t.color.divider,
			borderWidth: "hairline",
			shadow: t.shadow.settingsCard,
		},
		variants: { fullWidth: { true: { width: "full" } } },
	}),
	property: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			gap: t.space[16],
			minHeight: sz.rowTall,
			marginX: t.space[16],
			paddingY: t.space[12],
		},
		variants: { subsequent: { true: { borderTop: t.color.divider, paddingTop: t.space[13] } } },
	}),
	propertyText: { gap: t.space[3], grow: true },
	propertyLabel: { text: t.text.bodyRow, fontWeight: t.weight.strong },
	propertyDescription: {
		color: t.color.muted,
		text: t.text.bodySmRelaxed,
		fontWeight: t.weight.regular,
	},
	propertyValue: { layout: "row", align: "center", gap: t.space[10] },

	toggle: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			justify: "start",
			width: sz.toggleMdW,
			height: sz.toggleMdH,
			radius: t.radius.switchTrack,
			padding: t.space[2],
			background: t.color["switch-track-off"],
			focusVisible: { focusRing: fr.muted },
			disabled: { opacity: op.disabledMid },
		},
		variants: {
			checked: { true: { background: t.color.accent, justify: "end" } },
		},
	}),
	toggleKnob: {
		size: sz.knobMd,
		radius: t.radius.knob,
		background: t.color.white,
		shadow: t.shadow.toggleKnob,
	},

	button: barkDesign.variants({
		base: {
			layout: "row",
			align: "center",
			focusVisible: { focusRing: fr.muted },
			disabled: { opacity: op.disabledSettings },
		},
		variants: {
			variant: {
				secondary: {
					justify: "center",
					height: sz.controlMd,
					paddingX: t.space[12],
					radius: t.radius.md,
					background: t.color["settings-control"],
					color: t.color.fg,
					text: t.text.bodySm,
					shadow: t.shadow.settingsControl,
					hover: { background: t.color.key },
					press: { scale: sc.press },
				},
				primary: {
					justify: "center",
					height: sz.controlMd,
					paddingX: t.space[12],
					radius: t.radius.md,
					background: t.color.fg,
					color: t.color.bg,
					text: t.text.bodySm,
					hover: { background: t.color["primary-hover"] },
					press: { scale: sc.press },
				},
				danger: {
					justify: "center",
					height: sz.controlMd,
					paddingX: t.space[12],
					radius: t.radius.md,
					background: t.color.danger,
					color: t.color.white,
					text: t.text.bodySm,
					hover: { background: t.color["danger-hover"] },
					press: { scale: sc.press },
				},
				ghost: {
					justify: "center",
					height: sz.controlMd,
					paddingX: t.space[12],
					radius: t.radius.md,
					background: "transparent",
					color: t.color.muted,
					text: t.text.bodySm,
					hover: { background: t.color.key },
					press: { scale: sc.press },
				},
				chip: {
					minHeight: sz.chipMinH,
					gap: t.space[3],
					paddingX: t.space[6],
					paddingY: t.space[2],
					radius: t.radius.sm,
					background: t.color.key,
					color: t.color.muted,
					text: t.text.chip,
					hover: { background: t.color.hover },
					selected: { background: t.color.card, color: t.color.fg },
				},
				iconOnly: {
					justify: "center",
					size: sz.controlMd,
					radius: t.radius.md,
					color: t.color.muted,
					hover: { backgroundOverlay: t.color.line },
					press: { scale: sc.press },
				},
			},
			hasIcon: { true: { gap: t.space[7] } },
			destructive: { true: { color: t.color["destructive-text"] } },
		},
		defaultVariants: { variant: "primary" },
	}),
	buttonIcon: barkDesign.variants({
		base: {},
		variants: {
			variant: {
				secondary: { size: sz.iconMd },
				primary: { size: sz.iconMd },
				danger: { size: sz.iconMd },
				ghost: { size: sz.iconMd },
				chip: { size: sz.iconPin, opacity: op.hidden, selected: { opacity: op.full } },
				iconOnly: {},
			},
		},
		defaultVariants: { variant: "primary" },
	}),
	buttonShortcut: { layout: "row", align: "center", gap: t.space[3] },
	buttonKbd: {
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

	select: {
		layout: "row",
		align: "center",
		justify: "center",
		height: sz.controlMd,
		paddingX: t.space[12],
		radius: t.radius.md,
		background: t.color["settings-control"],
		color: t.color.fg,
		text: t.text.bodySm,
		shadow: t.shadow.settingsControl,
		hover: { background: t.color.key },
		press: { scale: sc.press },
		focusVisible: { focusRing: fr.muted },
		disabled: { opacity: op.disabledSettings },
	},
	selectOption: {
		layout: "row",
		align: "center",
		height: sz.controlSm,
		paddingStart: t.space[26],
		paddingEnd: t.space[8],
		radius: t.radius.control,
		color: t.color.fg,
		text: t.text.bodyMd,
	},

	slider: { layout: "row", align: "center", gap: t.space[8] },
	sliderInput: { width: sz.sliderW, height: sz.iconBase },
	sliderValue: {
		layout: "row",
		align: "center",
		justify: "end",
		color: t.color.muted,
		text: t.text.bodySm,
		numeric: true,
		minWidth: sz.sliderValMinW,
	},

	badge: { layout: "row", align: "center", gap: t.space[5], color: t.color.muted, text: t.text.caption },
	badgeIcon: { size: sz.iconSm, color: t.color.accent },

	textField: barkDesign.variants({
		base: { layout: "row" },
		variants: {
			place: {
				standalone: {
					align: "center",
					gap: t.space[8],
					marginTop: t.space[14],
					paddingTop: t.space[4],
					paddingEnd: t.space[4],
					paddingBottom: t.space[4],
					paddingStart: t.space[12],
					radius: t.radius.action,
					background: t.color.key,
					color: t.color.muted,
					focusWithin: { focusRing: fr.focusFlush },
				},
				inBar: { grow: true },
				// The search over the sections, as high as a control in its padding (`NAV_SEARCH`).
				nav: {
					align: "center",
					marginBottom: t.space[NAV_SEARCH_GAP],
					paddingTop: t.space[4],
					paddingEnd: t.space[4],
					paddingBottom: t.space[4],
					paddingStart: t.space[12],
					radius: t.radius.action,
					background: t.color.key,
					color: t.color.muted,
					focusWithin: { focusRing: fr.focusFlush },
				},
			},
		},
		defaultVariants: { place: "standalone" },
	}),
	textFieldLabel: { hidden: true },
	textFieldInput: {
		height: sz.controlSm,
		grow: true,
		text: t.text.bodyMd,
		color: t.color.fg,
		caretColor: t.color.accent,
		selectionBackground: t.color.accent,
		selectionColor: t.color.bg,
		placeholderColor: t.color.muted,
	},

	textArea: { layout: "column" },
	textAreaLabel: { hidden: true },
	textAreaInput: {
		height: sz.textAreaH,
		background: t.color.card,
		overflow: "clip",
		radius: t.radius.md,
		padding: t.space[10],
		text: t.text.bodySm,
		color: t.color.fg,
		caretColor: t.color.accent,
		selectionBackground: t.color.accent,
		selectionColor: t.color.bg,
		placeholderColor: t.color.muted,
		borderColor: t.color.divider,
		borderWidth: "hairline",
	},

	banner: barkDesign.variants({
		base: {},
		variants: {
			place: {
				note: {
					marginTop: t.space[8],
					marginX: t.space[2],
					color: t.color.muted,
					text: t.text.caption,
				},
				inFoot: {
					color: t.color.muted,
					text: t.text.bodySmRelaxed,
					fontWeight: t.weight.regular,
					shrink: true,
				},
			},
			tone: {
				neutral: {},
				danger: { color: t.color["danger-text"] },
				success: { color: t.color["success-text"] },
			},
		},
		defaultVariants: { place: "note", tone: "neutral" },
	}),
	bannerDescription: barkDesign.variants({
		base: {},
		variants: {
			place: {
				note: {},
				inFoot: {
					color: t.color.muted,
					text: t.text.bodySmRelaxed,
					fontWeight: t.weight.regular,
					shrink: true,
				},
			},
		},
		defaultVariants: { place: "note" },
	}),

	emptyState: {
		paddingX: t.space[17],
		paddingY: t.space[21],
		radius: t.radius.lg,
		align: "center",
		gap: t.space[12],
		color: t.color.muted,
		text: t.text.bodyMd,
	},
	emptyStateIcon: { size: sz.controlMd },

	choiceGroup: barkDesign.variants({
		base: {},
		variants: {
			style: {
				segmented: { layout: "row" },
				cards: { layout: "column" },
				previews: { layout: "column" },
			},
		},
		defaultVariants: { style: "segmented" },
	}),
	choiceGroupChoices: barkDesign.variants({
		base: {},
		variants: {
			style: {
				segmented: {
					layout: "row",
					align: "center",
					gap: t.space[2],
					padding: t.space[3],
					radius: t.radius.sheet,
					background: t.color.key,
				},
				cards: {
					paddingTop: t.space[11],
					paddingEnd: t.space[8],
					paddingBottom: t.space[10],
					paddingStart: t.space[8],
					borderTop: t.color.line,
					gap: t.space[2],
				},
				previews: {
					layout: "row",
					gap: t.space[14],
					padding: t.space[4],
				},
			},
		},
		defaultVariants: { style: "segmented" },
	}),
	choiceGroupChoice: barkDesign.variants({
		base: {},
		variants: {
			style: {
				segmented: {
					layout: "row",
					align: "center",
					justify: "center",
					gap: t.space[5],
					height: sz.controlXs,
					paddingX: t.space[10],
					radius: t.radius.control,
					color: t.color.muted,
					text: t.text.caption,
					focusVisible: { focusRing: fr.muted },
					selected: { background: t.color.card, shadow: t.shadow.card, color: t.color.fg },
				},
				cards: {
					layout: "column",
					align: "center",
					gap: t.space[5],
					paddingTop: t.space[8],
					paddingEnd: t.space[2],
					paddingBottom: t.space[6],
					paddingStart: t.space[2],
					radius: t.radius.sheet,
					color: t.color.muted,
					shrink: true,
					hover: { backgroundOverlay: t.color.hover },
					selected: { color: t.color.fg },
				},
				previews: {
					layout: "column",
					align: "center",
					gap: t.space[8],
					text: t.text.caption,
					color: t.color.muted,
					focusVisible: { focusRing: fr.muted },
					selected: { color: t.color.fg },
				},
			},
		},
		defaultVariants: { style: "segmented" },
	}),
	choiceGroupPicture: { size: sz.rowTall },
	choiceGroupImg: { size: sz.rowTall },
	choiceGroupCheck: {
		pin: { anchor: "topStart", offsetX: t.space[35], offsetY: t.space[35] },
		background: t.color.fg,
		color: t.color.bg,
		size: sz.iconLg,
		radius: t.radius.md,
		align: "center",
		justify: "center",
		zIndex: z.raised,
		shadow: t.shadow.choiceCheck,
	},
	choiceGroupCheckIcon: { size: sz.iconCheck, color: t.color.bg },
	choiceGroupName: { text: t.text.micro, marginX: barkDesign.neg(t.space[8]) },

	item: barkDesign.variants({
		base: {},
		variants: {
			style: {
				theme: { layout: "column", shrink: true },
				catalog: { layout: "column", shrink: true },
				account: {},
			},
		},
		defaultVariants: { style: "theme" },
	}),
	itemControl: barkDesign.variants({
		base: {},
		variants: {
			style: {
				theme: {
					layout: "column",
					gap: t.space[6],
					radius: t.radius.md,
					color: t.color.fg,
					shrink: true,
					focusVisible: { focusRing: fr.muted },
				},
				catalog: {
					layout: "row",
					align: "start",
					gap: t.space[10],
					paddingTop: t.space[10],
					paddingEnd: t.space[11],
					paddingBottom: t.space[9],
					paddingStart: t.space[13],
					radius: t.radius.card,
					background: t.color.key,
					color: t.color.fg,
					hover: { background: t.color.hover },
					press: { background: t.color.pressed },
					focusVisible: { focusRing: fr.accentTight },
				},
				account: {
					layout: "row",
					align: "center",
					gap: t.space[10],
					padding: t.space[8],
					radius: t.radius.action,
					text: t.text.body,
					hover: { backgroundOverlay: t.color.hover },
					focusVisible: { focusRing: fr.muted },
				},
			},
		},
		defaultVariants: { style: "theme" },
	}),
	itemWords: barkDesign.variants({
		base: {},
		variants: {
			style: {
				theme: {},
				catalog: { layout: "column", gap: t.space[2], grow: true, shrink: true },
				account: {},
			},
		},
		defaultVariants: { style: "theme" },
	}),
	itemTitle: barkDesign.variants({
		base: {},
		variants: {
			style: {
				theme: { text: t.text.caption, shrink: true },
				catalog: { text: t.text.bodyMdCatalog, fontWeight: t.weight.semibold },
				account: { shrink: true },
			},
		},
		defaultVariants: { style: "theme" },
	}),
	itemSubtitle: barkDesign.variants({
		base: {},
		variants: {
			style: {
				theme: {},
				catalog: {
					color: t.color.muted,
					text: t.text.bodySmRelaxed,
					fontWeight: t.weight.regular,
				},
				account: {},
			},
		},
		defaultVariants: { style: "theme" },
	}),
	itemTrailing: barkDesign.variants({
		base: {},
		variants: {
			style: {
				theme: {},
				catalog: {
					size: sz.chipMinH,
					radius: t.radius.pillTrailing,
					align: "center",
					justify: "center",
					marginTop: barkDesign.neg(t.space[2]),
					background: t.color.card,
					color: t.color.fg,
					groupHover: { background: t.color.accent },
					selected: { background: "transparent", color: t.color.muted },
				},
				account: {},
			},
		},
		defaultVariants: { style: "theme" },
	}),
	itemTrailingIcon: barkDesign.variants({
		base: {},
		variants: {
			style: {
				theme: {},
				catalog: { size: sz.iconMd, groupHover: { color: t.color.bg } },
				account: {},
			},
		},
		defaultVariants: { style: "theme" },
	}),

	text: barkDesign.variants({
		base: {},
		variants: {
			role: {
				body: {},
				caption: { color: t.color.muted, text: t.text.bodySm, numeric: true },
				kbd: {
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
			},
			tone: {
				default: {},
				muted: {
					color: t.color.muted,
					text: t.text.bodySmRelaxed,
					fontWeight: t.weight.regular,
				},
				danger: {
					marginTop: t.space[8],
					marginX: t.space[2],
					text: t.text.caption,
					color: t.color["danger-text"],
				},
			},
			strong: { true: { text: t.text.bodyRow, fontWeight: t.weight.strong } },
		},
		defaultVariants: { role: "body", tone: "default" },
	}),
})

registerRuneMeta(settingsStyles.sheetBackdrop, { surfaceMotion: "scrim" })
registerRuneMeta(settingsStyles.sheetPanel, { panel: true, surfaceMotion: "sheet" })
registerRuneMeta(settingsStyles.buttonKbd, { lip: "ink-line" })
registerRuneMeta(settingsStyles.emptyState, { dash: "1 ink-text@0.2 4 3" })
registerRuneMetaAll(
	[
		settingsStyles.button({ variant: "iconOnly" }),
		settingsStyles.button({ variant: "iconOnly", hasIcon: true }),
		settingsStyles.button({ variant: "iconOnly", destructive: true }),
		settingsStyles.button({ variant: "iconOnly", hasIcon: true, destructive: true }),
	],
	{ anchor: true },
)
registerRuneMetaAll(
	[
		settingsStyles.choiceGroupChoice({ style: "segmented" }),
		settingsStyles.choiceGroupChoice({ style: "previews" }),
		settingsStyles.item({ style: "theme" }),
		settingsStyles.item({ style: "catalog" }),
	],
	{ hoverGroup: true },
)
registerRuneMetaAll(
	[
		settingsStyles.text({ role: "kbd" }),
		settingsStyles.text({ role: "kbd", tone: "default" }),
		settingsStyles.text({ role: "kbd", tone: "muted" }),
		settingsStyles.text({ role: "kbd", tone: "danger" }),
		settingsStyles.text({ role: "kbd", strong: true }),
	],
	{ lip: "ink-line" },
)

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

export const TILES = new Map<string, readonly [string, string]>([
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

export const themeColumns = (content: number) => Math.max(1, Math.floor((content + 14) / (96 + 14)))
export const columnsOf = (width: number, least: number) => Math.max(1, Math.floor((width + 8) / (least + 8)))
