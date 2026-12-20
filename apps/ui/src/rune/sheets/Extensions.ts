import { alpha, linearGradient, lit, px, ring, shadowLayer } from "@mapletechlabs/tessera/style"
import { b } from "./Tokens.ts"

// AppKit renders the labels inside each glass capsule.
export const barkLinkCapsuleExt = b.defineRecipe({
	extension: "bark.linkCapsule",
	base: { root: { material: "floating", radius: "full" } },
})

export const barkToastPillExt = b.defineRecipe({
	extension: "bark.toastPill",
	base: { root: { material: "floating", radius: "full" } },
})

export const barkMarkExt = b.defineRecipe({
	extension: "bark.mark",
	parts: { glyph: "part" },
	base: {},
	options: {
		surface: {
			default: "about",
			values: {
				about: {
					root: {
						size: 48,
						radius: px(12),
						align: "center",
						justify: "center",
						background: "cedar",
						color: "white",
					},
					parts: { glyph: { size: 34, color: "white" } },
				},
				nav: {
					root: {
						size: 34,
						radius: px(10),
						align: "center",
						justify: "center",
						backgroundGradient: linearGradient(145, [
							["amber", 0],
							["cedar", 0.7],
						]),
						shadow: [
							shadowLayer(0, 1, 0, lit("#ffffff59"), { inset: true }),
							shadowLayer(0, 2, 6, alpha("cedar-deep", 0.3)),
						],
					},
					parts: { glyph: { size: 20, color: "white" } },
				},
			},
		},
	},
})

export const barkTileExt = b.defineRecipe({
	extension: "bark.tile",
	parts: { icon: "part" },
	base: {
		root: {
			size: 28,
			radius: px(8),
			align: "center",
			justify: "center",
			color: "white",
			shadow: [
				shadowLayer(0, 1, 0, lit("#ffffff4d"), { inset: true }),
				shadowLayer(0, -1, 0, lit("#0000001f"), { inset: true }),
				shadowLayer(0, 1, 2, lit("#0000002e")),
			],
		},
		parts: { icon: { color: "white" } },
	},
	options: {
		size: {
			default: "regular",
			values: {
				regular: {},
				catalog: {
					root: { size: 34, radius: px(10) },
					parts: { icon: { size: 20, color: "white" } },
				},
				large: {
					root: { size: 44, radius: px(12) },
					parts: { icon: { size: 24, color: "white" } },
				},
			},
		},
	},
	flags: {
		letter: { root: { fontSize: 14, weight: "bold" } },
	},
})

export const barkProfileMarkExt = b.defineRecipe({
	extension: "bark.profileMark",
	parts: { glyph: "part", emoji: "part" },
	base: {},
	options: {
		place: {
			default: "row",
			values: {
				row: {
					root: {
						size: 32,
						radius: "md",
						align: "center",
						justify: "center",
						background: "card",
						shadow: "card",
						fontSize: 16,
					},
				},
				nav: {
					root: {
						size: 28,
						radius: px(14),
						align: "center",
						justify: "center",
						fontSize: 14,
						shadow: [shadowLayer(0, 0, 0, "divider", { spread: 1, inset: true })],
					},
					parts: {
						glyph: { color: "fg" },
						emoji: { fontSize: 14, leading: 14 },
					},
				},
				pickerTitle: {
					root: {
						layout: "row",
						align: "center",
						justify: "center",
					},
					parts: {
						glyph: { color: "accent" },
						emoji: { fontSize: 16 },
					},
				},
				pickerChoice: {
					root: {
						layout: "row",
						align: "center",
						justify: "center",
					},
					parts: {
						glyph: { color: "muted" },
						emoji: { fontSize: 17 },
					},
					states: {
						groupHover: { parts: { glyph: { color: "accent" } } },
						selected: { parts: { glyph: { color: "accent" } } },
					},
				},
			},
		},
	},
})

export const barkThemeSwatchExt = b.defineRecipe({
	extension: "bark.themeSwatch",
	base: {
		root: {
			radius: "md",
			ring: ring("swatch-ring", 0.5),
		},
		states: { hover: { root: { scale: 1.03 } } },
	},
	states: {
		selected: {
			root: {
				shadow: [
					shadowLayer(0, 0, 0, "bg", { spread: 2 }),
					shadowLayer(0, 0, 0, "fg", { spread: 4 }),
				],
			},
		},
	},
})

export const barkWindowPreviewExt = b.defineRecipe({
	extension: "bark.windowPreview",
	parts: { page: "part", tabs: "part", address: "part" },
	base: {
		root: { height: 54, radius: "md" },
		parts: {
			page: {
				radius: px(4),
				background: "surface",
				shadow: [
					shadowLayer(0, 1, 3, lit("#0000001f")),
					shadowLayer(0, 0, 0, "divider", { spread: 1, inset: true }),
				],
			},
			tabs: {
				width: 16,
				height: 3,
				radius: px(1.5),
				background: "muted",
				opacity: 0.55,
				shadow: [
					shadowLayer(0, 7, 0, "muted"),
					shadowLayer(0, 14, 0, "muted"),
					shadowLayer(0, 21, 0, "muted"),
				],
			},
			address: { height: 5, radius: px(2.5), background: "fg", opacity: 0.76 },
		},
	},
	states: {
		selected: {
			root: {
				shadow: [
					shadowLayer(0, 0, 0, "settings-surface", { spread: 2 }),
					shadowLayer(0, 0, 0, "fg", { spread: 4 }),
				],
			},
		},
	},
})
