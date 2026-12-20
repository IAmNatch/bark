import { barkDesign } from "./Tokens.ts"

const t = barkDesign.tokens
const sz = barkDesign.size
const op = barkDesign.opacity
const sc = barkDesign.scale

export const extensionStyles = barkDesign.createStyles({
	// AppKit renders the labels inside each glass capsule.
	linkCapsule: { material: t.material.floating, radius: t.radius.full },
	toastPill: { material: t.material.floating, radius: t.radius.full },

	mark: barkDesign.variants({
		base: {},
		variants: {
			surface: {
				about: {
					size: sz.markAbout,
					radius: t.radius.card,
					align: "center",
					justify: "center",
					background: t.color.cedar,
					color: t.color.white,
				},
				nav: {
					size: sz.markNav,
					radius: t.radius.sheet,
					align: "center",
					justify: "center",
					backgroundGradient: barkDesign.linearGradient(
						145,
						[t.color.amber, 0],
						[t.color.cedar, 0.7],
					),
					shadow: t.shadow.markNav,
				},
			},
		},
		defaultVariants: { surface: "about" },
	}),
	markGlyph: barkDesign.variants({
		base: {},
		variants: {
			surface: {
				about: { size: sz.markNav, color: t.color.white },
				nav: { size: sz.iconXl, color: t.color.white },
			},
		},
		defaultVariants: { surface: "about" },
	}),

	tile: barkDesign.variants({
		base: {
			size: sz.controlSm,
			radius: t.radius.tile,
			align: "center",
			justify: "center",
			color: t.color.white,
			shadow: t.shadow.tile,
		},
		variants: {
			size: {
				regular: {},
				catalog: { size: sz.markNav, radius: t.radius.sheet },
				large: { size: sz.tileLg, radius: t.radius.card },
			},
			letter: { true: { text: t.text.control, fontWeight: t.weight.bold } },
		},
		defaultVariants: { size: "regular" },
	}),
	tileIcon: barkDesign.variants({
		base: { color: t.color.white },
		variants: {
			size: {
				regular: {},
				catalog: { size: sz.iconXl, color: t.color.white },
				large: { size: sz.swatchSm, color: t.color.white },
			},
		},
		defaultVariants: { size: "regular" },
	}),

	profileMark: barkDesign.variants({
		base: {},
		variants: {
			place: {
				row: {
					size: sz.controlLg,
					radius: t.radius.md,
					align: "center",
					justify: "center",
					background: t.color.card,
					shadow: t.shadow.card,
					text: t.text.titleSm,
				},
				nav: {
					size: sz.controlSm,
					radius: t.radius.lg,
					align: "center",
					justify: "center",
					text: t.text.control,
					shadow: t.shadow.profileNav,
				},
				pickerTitle: {
					layout: "row",
					align: "center",
					justify: "center",
				},
				pickerChoice: {
					layout: "row",
					align: "center",
					justify: "center",
				},
			},
		},
		defaultVariants: { place: "row" },
	}),
	profileMarkGlyph: barkDesign.variants({
		base: {},
		variants: {
			place: {
				row: {},
				nav: { color: t.color.fg },
				pickerTitle: { color: t.color.accent },
				pickerChoice: {
					color: t.color.muted,
					groupHover: { color: t.color.accent },
					selected: { color: t.color.accent },
				},
			},
		},
		defaultVariants: { place: "row" },
	}),
	profileMarkEmoji: barkDesign.variants({
		base: {},
		variants: {
			place: {
				row: {},
				nav: { text: t.text.emojiSm },
				pickerTitle: { text: t.text.titleSm },
				pickerChoice: { text: t.text.emojiLg },
			},
		},
		defaultVariants: { place: "row" },
	}),

	themeSwatch: {
		radius: t.radius.md,
		ring: { color: t.color["swatch-ring"] },
		hover: { scale: sc.hoverSwatch },
		selected: {
			shadow: t.shadow.swatchSelected,
		},
	},

	windowPreview: {
		height: sz.windowPreviewH,
		radius: t.radius.md,
		selected: {
			shadow: t.shadow.windowPreviewSelected,
		},
	},
	windowPreviewPage: {
		radius: t.radius.xs,
		background: t.color.surface,
		shadow: t.shadow.windowPreviewPage,
	},
	windowPreviewTabs: {
		width: sz.iconBase,
		height: sz.barThin,
		radius: t.radius.hair,
		background: t.color.muted,
		opacity: op.subtle,
		shadow: t.shadow.windowPreviewTabs,
	},
	windowPreviewAddress: {
		height: sz.barAddress,
		radius: t.radius.pillXs,
		background: t.color.fg,
		opacity: op.strong,
	},
})
