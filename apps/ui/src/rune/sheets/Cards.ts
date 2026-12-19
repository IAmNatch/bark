import { focusRing, lit, pinAnchor, px, ring, shadowLayer, themed } from "@mapletechlabs/tessera/style"
import { PICKER_CHOICE_SIZE, b } from "./Tokens.ts"
import { paletteList, paletteItem } from "./Palette.ts"
import {
	paletteTextField,
	paletteButton,
	paletteEmptyState,
	paletteStack,
	baseHeading,
	baseBadge,
	baseGrid,
	baseDivider,
} from "./Controls.ts"

export const cardRoles = [
	b.skin("te.pad", {
		height: 278,
		radius: "lg",
		overflow: "clip",
		ring: ring(themed(lit("#00000014"), lit("#ffffff0f")), 0.5),
	}),
	b.skin("te.modes", {
		layout: "row",
		align: "center",
		gap: 6,
		pin: pinAnchor("topStart", { offsetX: 0, offsetY: 18 }),
	}),
	b.defineRecipe({
		role: "te.mode",
		hoverGroup: true,
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 26,
				radius: px(7),
				color: "muted",
			},
			states: { selected: { root: { background: "card-lit", color: "fg" } } },
		},
	}),
	b.skin("te.padButtons", {
		layout: "row",
		align: "center",
		gap: 10,
		pin: pinAnchor("topStart", { offsetX: 0, offsetY: 238 }),
	}),
	b.defineRecipe({
		role: "te.padButton",
		hoverGroup: true,
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 26,
				radius: px(7),
				color: "muted",
			},
			states: {
				hover: { root: { backgroundOverlay: "card-lit" } },
				disabled: { root: { opacity: 0.35 } },
			},
		},
		inert: ["disabled"],
	}),
	b.skin("te.row", { layout: "row", align: "center", gap: 2, paddingTop: 12, paddingBottom: 6 }),
	b.defineRecipe({
		role: "te.page",
		hoverGroup: true,
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				width: 22,
				height: 28,
				radius: "sm",
				color: "muted",
			},
			states: { disabled: { root: { opacity: 0.3 } } },
		},
		inert: ["disabled"],
	}),
	b.skin("te.themes", {
		layout: "row",
		align: "center",
		justify: "center",
		gap: 6,
		paddingY: 4,
		grow: true,
	}),
	b.defineRecipe({ role: "te.theme", hoverGroup: true, base: { root: { size: 24 } } }),
	b.skin(
		"te.swatch",
		{ layout: "row", align: "center", justify: "center", size: 24, radius: px(12) },
		{ hover: { scale: 1.12 } },
	),
	b.skin(
		"te.themeDelete",
		{
			layout: "row",
			align: "center",
			justify: "center",
			size: 14,
			radius: px(7),
			background: "bg",
			color: "fg",
			pin: pinAnchor("topEnd", { offsetX: -5, offsetY: -5 }),
			shadow: [shadowLayer(0, 1, 3, lit("#00000040"))],
			opacity: 0,
		},
		{ groupHover: { opacity: 1 } },
	),
	b.skin("te.dials", {
		layout: "row",
		align: "center",
		gap: 14,
		paddingTop: 4,
		paddingEnd: 10,
		paddingBottom: 8,
		paddingStart: 12,
	}),
	b.skin("te.wave", { grow: true, height: 52 }),
	b.skin("te.dial", { size: 60, radius: px(30) }),
	b.skin("dl.list", { grow: true, padding: 8, overflow: "clip", gap: 0 }),
	b.defineRecipe({
		role: "dl.row",
		hoverGroup: true,
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 11,
				height: 56,
				paddingStart: 6,
				paddingEnd: 8,
				radius: px(12),
			},
			states: {
				hover: { root: { backgroundOverlay: "fg-7" } },
				pressed: { root: { backgroundOverlay: "fg-11" } },
			},
		},
	}),
	b.defineRecipe({
		role: "dl.tile",
		hoverGroup: true,
		base: {
			root: {
				gap: 8,
				paddingTop: 8,
				paddingEnd: 8,
				paddingBottom: 10,
				paddingStart: 8,
				radius: px(12),
			},
			states: {
				hover: { root: { backgroundOverlay: "fg-7" } },
				pressed: { root: { backgroundOverlay: "fg-11" } },
			},
		},
	}),
	b.skin("dl.thumb", {
		size: 40,
		radius: px(7),
		background: "bg",
		shadow: [
			shadowLayer(0, 0, 0, lit("#00000024"), { spread: 0.5 }),
			shadowLayer(0, 1, 3, lit("#00000024")),
		],
	}),
	b.skin("dl.kind", {
		layout: "row",
		align: "center",
		justify: "center",
		fontSize: 9,
		weight: 750,
		tracking: 0.36,
		color: "muted",
		pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
		width: "full",
		height: "full",
	}),
	b.skin("dl.ring", { color: "accent", pointerEvents: "none" }),
	b.skin("dl.text", { grow: true, shrink: true, gap: 1 }),
	b.skin("dl.name", { fontSize: 13.5, weight: 620, tracking: -0.0675 }),
	b.skin("dl.detail", { fontSize: 12, weight: "strong", color: "muted", numeric: true }),
	b.skin("dl.bar", { height: 3, radius: px(2), marginTop: 4, background: "accent-wash" }),
	b.skin(
		"dl.round",
		{
			layout: "row",
			align: "center",
			justify: "center",
			size: 26,
			radius: px(13),
			color: "muted",
		},
		{ hover: { backgroundOverlay: "fg-7" } },
	),
	b.skin("dl.peekFooter", {
		layout: "row",
		align: "center",
		justify: "center",
		height: 40,
		ruleTop: "line",
	}),
	b.defineRecipe({
		role: "dl.showAll",
		hoverGroup: true,
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 4,
				height: 26,
				paddingX: 10,
				radius: px(8),
				fontSize: 12,
				weight: 620,
				color: "muted",
			},
			states: { hover: { root: { backgroundOverlay: "fg-7" } } },
		},
	}),
	b.skin("dl.empty", {
		grow: true,
		align: "center",
		justify: "center",
		gap: 8,
		padding: 12,
		fontSize: 12.5,
		color: "muted",
	}),
	b.skin("dl.header", {
		layout: "row",
		align: "center",
		gap: 8,
		paddingTop: 14,
		paddingEnd: 12,
		paddingBottom: 8,
		paddingStart: 18,
	}),
	b.skin("dl.count", {
		paddingX: 7,
		paddingY: 1,
		radius: px(10),
		fontSize: 11.5,
		weight: "header",
		color: "muted",
		numeric: true,
		background: "fg-7",
	}),
	b.skin(
		"dl.folder",
		{
			layout: "row",
			align: "center",
			gap: 6,
			height: 28,
			paddingStart: 9,
			paddingEnd: 11,
			radius: px(8),
			fontSize: 12,
			weight: 620,
			background: "fg-7",
		},
		{ hover: { backgroundOverlay: "fg-11" } },
	),
]

/** Surface 8: Profile Editor (`ProfileEditor.ts`). */
export const profileEditorSurface = b.defineSurface({
	name: "profileEditor",
	recipes: [
		b.replaceRecipe(paletteStack, {
			base: {
				root: {
					layout: "row",
					align: "center",
					gap: 8,
					marginEnd: 2,
					marginBottom: 10,
					marginStart: 2,
					weight: "semibold",
				},
			},
		}),
		b.replaceRecipe(baseGrid, {
			base: { root: { gap: 2, host: { rune: { columns: "8" } } } },
		}),
		b.replaceRecipe(baseDivider, {
			base: { root: { height: 1, marginX: 2, marginY: 8, background: "line" } },
		}),
		b.replaceRecipe(paletteTextField, {
			parts: { label: "part", input: "part" },
			base: {
				root: { layout: "row", align: "center", grow: true },
				parts: {
					label: { hidden: true },
					input: {
						grow: true,
						height: 30,
						paddingY: (30 - 13 * 1.3) / 2,
						paddingX: 8,
						radius: px(8),
						color: "fg",
						weight: "semibold",
						placeholderColor: "muted",
						caretColor: "fg",
						selectionBackground: "accent",
						selectionColor: "bg",
						host: { rune: { autofocus: true, focusFill: "well" } },
					},
				},
				states: {
					hover: { parts: { input: { backgroundOverlay: "tile" } } },
					focusVisible: {
						parts: { input: { shadow: [shadowLayer(0, 0, 0, "focus", { spread: 2 })] } },
					},
				},
			},
		}),
		b.replaceRecipe(paletteItem, {
			parts: {
				control: { kind: "part", hoverGroup: true },
				title: { kind: "part", in: "control" },
			},
			base: {
				root: { layout: "column" },
				parts: {
					control: {
						layout: "row",
						align: "center",
						justify: "center",
						height: PICKER_CHOICE_SIZE,
						radius: px(8),
						color: "muted",
					},
					title: { hidden: true },
				},
				states: {
					focusVisible: { parts: { control: { focusRing: focusRing("fg", 2, -2) } } },
				},
			},
			states: {
				hover: { parts: { control: { backgroundOverlay: "tile-hover" } } },
				pressed: { parts: { control: { scale: 0.9 } } },
				selected: {
					parts: {
						control: {
							background: "accent-wash",
							color: "accent",
							shadow: [shadowLayer(0, 0, 0, "focus", { spread: 1.5, inset: true })],
						},
					},
					states: {
						pressed: { parts: { control: { scale: 0.9 } } },
					},
				},
			},
		}),
	],
})

/** Surface 9: Downloads Card (`Downloads.ts`). */
export const downloadsSurface = b.defineSurface({
	name: "downloads",
	recipes: [
		b.replaceRecipe(paletteList, {
			parts: { start: "part" },
			base: {
				root: { grow: true, padding: 8, overflow: "clip", gap: 0 },
				parts: { start: { width: 0, height: 0 } },
			},
		}),
		b.replaceRecipe(baseGrid, {
			base: {
				root: {
					layout: "row",
					align: "stretch",
					gap: 4,
					paddingTop: 4,
					paddingEnd: 10,
					paddingBottom: 12,
					paddingStart: 10,
					wrap: true,
					overflow: "scrollY",
					shrink: true,
				},
			},
		}),
		b.replaceRecipe(paletteEmptyState, {
			parts: { icon: "part" },
			base: {
				root: {
					grow: true,
					align: "center",
					justify: "center",
					gap: 8,
					padding: 12,
					fontSize: 12.5,
					color: "muted",
				},
				parts: { icon: { size: 22 } },
			},
		}),
		b.replaceRecipe(baseHeading, {
			base: { root: { fontSize: 17, weight: "bold", tracking: -0.255 } },
		}),
		b.replaceRecipe(baseBadge, {
			base: {
				root: {
					paddingX: 7,
					paddingY: 1,
					radius: px(10),
					fontSize: 11.5,
					weight: "header",
					color: "muted",
					numeric: true,
					background: "fg-7",
				},
			},
		}),
		b.replaceRecipe(paletteButton, {
			hoverGroup: true,
			parts: { icon: "part" },
			base: {
				root: { layout: "row", align: "center" },
			},
			options: {
				variant: {
					default: "secondary",
					values: {
						secondary: {
							root: {
								gap: 6,
								height: 28,
								paddingStart: 9,
								paddingEnd: 11,
								radius: px(8),
								fontSize: 12,
								weight: 620,
								background: "fg-7",
							},
							parts: { icon: { size: 14 } },
							states: { hover: { root: { backgroundOverlay: "fg-11" } } },
						},
						ghost: {
							root: {
								gap: 4,
								height: 26,
								paddingX: 10,
								radius: px(8),
								fontSize: 12,
								weight: 620,
								color: "muted",
							},
							parts: { icon: { size: 12 } },
							states: {
								hover: {
									root: { backgroundOverlay: "fg-7" },
									parts: { icon: { color: "fg" } },
								},
							},
						},
						iconOnly: {
							root: {
								justify: "center",
								size: 26,
								radius: px(13),
								color: "muted",
							},
							parts: { icon: { size: 14 } },
							states: {
								hover: {
									root: { backgroundOverlay: "fg-7" },
									parts: { icon: { color: "fg" } },
								},
							},
						},
					},
				},
			},
		}),
	],
})

/** Surface 12: Cards / Theme Editor. */
export const cardsSurface = b.defineSurface({ name: "cards" })
