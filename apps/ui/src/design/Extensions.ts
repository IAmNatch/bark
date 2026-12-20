import { alpha, createStyles, linearGradient, variants } from "@mapletechlabs/tessera/style"
import { barkTokens as t } from "./Tokens.ts"

export const extensionStyles = createStyles({
	// AppKit renders the labels inside each glass capsule.
	linkCapsule: { material: t.material.floating, radius: t.radius.full },
	toastPill: { material: t.material.floating, radius: t.radius.full },

	mark: variants({
		base: {},
		variants: {
			surface: {
				about: {
					size: 48,
					radius: 12,
					align: "center",
					justify: "center",
					background: t.color.cedar,
					color: t.color.white,
				},
				nav: {
					size: 34,
					radius: 10,
					align: "center",
					justify: "center",
					backgroundGradient: linearGradient(145, [t.color.amber, 0], [t.color.cedar, 0.7]),
					shadow: [
						{ x: 0, y: 1, blur: 0, color: "#ffffff59", inset: true },
						{ x: 0, y: 2, blur: 6, color: alpha(t.color["cedar-deep"], 0.3) },
					],
				},
			},
		},
		defaultVariants: { surface: "about" },
	}),
	markGlyph: variants({
		base: {},
		variants: {
			surface: {
				about: { size: 34, color: t.color.white },
				nav: { size: 20, color: t.color.white },
			},
		},
		defaultVariants: { surface: "about" },
	}),

	tile: variants({
		base: {
			size: 28,
			radius: 8,
			align: "center",
			justify: "center",
			color: t.color.white,
			shadow: [
				{ x: 0, y: 1, blur: 0, color: "#ffffff4d", inset: true },
				{ x: 0, y: -1, blur: 0, color: "#0000001f", inset: true },
				{ x: 0, y: 1, blur: 2, color: "#0000002e" },
			],
		},
		variants: {
			size: {
				regular: {},
				catalog: { size: 34, radius: 10 },
				large: { size: 44, radius: 12 },
			},
			letter: { true: { fontSize: 14, fontWeight: t.weight.bold } },
		},
		defaultVariants: { size: "regular" },
	}),
	tileIcon: variants({
		base: { color: t.color.white },
		variants: {
			size: {
				regular: {},
				catalog: { size: 20, color: t.color.white },
				large: { size: 24, color: t.color.white },
			},
		},
		defaultVariants: { size: "regular" },
	}),

	profileMark: variants({
		base: {},
		variants: {
			place: {
				row: {
					size: 32,
					radius: t.radius.md,
					align: "center",
					justify: "center",
					background: t.color.card,
					shadow: t.shadow.card,
					fontSize: 16,
				},
				nav: {
					size: 28,
					radius: 14,
					align: "center",
					justify: "center",
					fontSize: 14,
					shadow: [{ x: 0, y: 0, blur: 0, spread: 1, color: t.color.divider, inset: true }],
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
	profileMarkGlyph: variants({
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
	profileMarkEmoji: variants({
		base: {},
		variants: {
			place: {
				row: {},
				nav: { fontSize: 14, lineHeight: 14 },
				pickerTitle: { fontSize: 16 },
				pickerChoice: { fontSize: 17 },
			},
		},
		defaultVariants: { place: "row" },
	}),

	themeSwatch: {
		radius: t.radius.md,
		ring: { color: t.color["swatch-ring"], width: 0.5 },
		hover: { scale: 1.03 },
		selected: {
			shadow: [
				{ x: 0, y: 0, blur: 0, spread: 2, color: t.color.bg },
				{ x: 0, y: 0, blur: 0, spread: 4, color: t.color.fg },
			],
		},
	},

	windowPreview: {
		height: 54,
		radius: t.radius.md,
		selected: {
			shadow: [
				{ x: 0, y: 0, blur: 0, spread: 2, color: t.color["settings-surface"] },
				{ x: 0, y: 0, blur: 0, spread: 4, color: t.color.fg },
			],
		},
	},
	windowPreviewPage: {
		radius: 4,
		background: t.color.surface,
		shadow: [
			{ x: 0, y: 1, blur: 3, color: "#0000001f" },
			{ x: 0, y: 0, blur: 0, spread: 1, color: t.color.divider, inset: true },
		],
	},
	windowPreviewTabs: {
		width: 16,
		height: 3,
		radius: 1.5,
		background: t.color.muted,
		opacity: 0.55,
		shadow: [
			{ x: 0, y: 7, blur: 0, color: t.color.muted },
			{ x: 0, y: 14, blur: 0, color: t.color.muted },
			{ x: 0, y: 21, blur: 0, color: t.color.muted },
		],
	},
	windowPreviewAddress: {
		height: 5,
		radius: 2.5,
		background: t.color.fg,
		opacity: 0.76,
	},
})
