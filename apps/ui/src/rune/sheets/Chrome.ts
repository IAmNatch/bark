import { focusRing, hostColor, pinAnchor, px, ring, shadowLayer } from "@mapletechlabs/tessera/style"
import { SWITCHER_MEASURES, FIND_BAR_HEIGHT, b } from "./Tokens.ts"
import { paletteSheet, paletteSearchField, paletteList, paletteItem } from "./Palette.ts"
import { paletteTextField, paletteButton, paletteBanner, baseHeading } from "./Controls.ts"

/** Surface 1: TopBar adaptive contrast over a webpage's colour (`bar-*` + `bar-scheme`). */
export const topBarSurface = b.defineSurface({
	name: "topBar",
	colorScheme: { hostScheme: "bar-scheme", cssVar: "--bar-scheme" },
	tokens: {
		color: {
			fg: hostColor("bar-text"),
			muted: hostColor("bar-muted"),
			accent: hostColor("bar-accent"),
			bg: hostColor("bar-palette"),
			card: hostColor("bar-card"),
			key: hostColor("bar-key"),
			field: hostColor("bar-field"),
			hover: hostColor("bar-hover"),
			pressed: hostColor("bar-pressed"),
			line: hostColor("bar-line"),
		},
	},
})

/** Surface 3: Narrow Form Sheet (Feedback) — extends `palette`, cleanly replaces fields & buttons. */
export const formSheetSurface = b.defineSurface({
	name: "formSheet",
	extends: "palette",
	recipes: [
		b.replaceRecipe(paletteTextField, {
			parts: { label: "part", input: "part" },
			base: {
				root: { layout: "column", gap: 0 },
				parts: {
					label: { hidden: true },
					input: {
						height: 13 * 1.3 + 16,
						paddingX: 10,
						paddingY: 8,
						radius: px(8),
						background: "card",
						color: "fg",
						fontSize: 13,
						leading: 13 * 1.3,
						caretColor: "accent",
						selectionBackground: "accent",
						selectionColor: "bg",
						placeholderColor: "muted",
						shadow: [shadowLayer(0, 0, 0, "line", { spread: 1, inset: true })],
					},
				},
				states: {
					focusVisible: {
						parts: {
							input: {
								shadow: [
									shadowLayer(0, 0, 0, "accent", { spread: 1, inset: true }),
									shadowLayer(0, 0, 0, "accent-wash", { spread: 3 }),
								],
							},
						},
					},
				},
			},
			states: { disabled: { parts: { input: { opacity: 0.6 } } } },
		}),
		b.replaceRecipe(paletteButton, {
			base: {
				root: {
					layout: "row",
					align: "center",
					justify: "center",
					height: 30,
					paddingX: 14,
					radius: px(8),
					fontSize: 13,
					weight: "strong",
				},
				states: { focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } } },
			},
			options: {
				variant: {
					default: "primary",
					values: {
						primary: {
							root: { background: "fg", color: "bg" },
							states: { hover: { root: { backgroundOverlay: "fg-90" } } },
						},
						quiet: {
							root: { color: "muted" },
							states: { hover: { root: { backgroundOverlay: "key" } } },
						},
						secondary: {
							root: { background: "key", color: "fg" },
							states: { hover: { root: { backgroundOverlay: "fg-5" } } },
						},
					},
				},
			},
			states: { disabled: { root: { opacity: 0.45 } } },
			inert: ["disabled"],
		}),
		b.replaceRecipe(baseHeading, {
			base: { root: { paddingStart: 2, fontSize: 14, weight: "semibold", color: "fg" } },
		}),
	],
})

/** Surface 5: Tab Switcher (`TabSwitcher.ts`) — exact Arc 1.170 fractional measures & overlay favicon. */
export const switcherSurface = b.defineSurface({
	name: "switcher",
	recipes: [
		b.replaceRecipe(paletteSheet, {
			parts: { backdrop: { kind: "part", layer: "underlay" }, panel: "part" },
			base: {
				parts: {
					backdrop: {
						pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
						width: "full",
						height: "full",
					},
					panel: {
						layout: "row",
						align: "center",
						gap: SWITCHER_MEASURES.card.pitch - SWITCHER_MEASURES.card.width,
						paddingY: SWITCHER_MEASURES.top,
						paddingX: SWITCHER_MEASURES.side,
						radius: px(26),
						background: "bg",
						shadow: "palette",
						ring: ring("line", 0.5),
						host: { rune: { panel: true } },
					},
				},
			},
		}),
		b.replaceRecipe(paletteList, {
			parts: { start: "part" },
			base: {
				root: {
					layout: "row",
					align: "center",
					gap: SWITCHER_MEASURES.card.pitch - SWITCHER_MEASURES.card.width,
				},
				parts: { start: { width: 0, height: 0 } },
			},
		}),
		b.replaceRecipe(paletteItem, {
			parts: {
				control: "part",
				thumb: { kind: "part", in: "control" },
				img: { kind: "part", in: "thumb" },
				fallback: { kind: "part", in: "thumb" },
				fallbackIcon: { kind: "part", in: "fallback" },
				title: { kind: "part", in: "control" },
				trailing: { kind: "slot", in: "control", layer: "overlay" },
				favicon: { kind: "part", in: "trailing" },
			},
			base: {
				root: { layout: "column" },
				parts: {
					control: {
						layout: "column",
						width: SWITCHER_MEASURES.card.width,
						height: SWITCHER_MEASURES.card.height,
						paddingTop: SWITCHER_MEASURES.thumb.top,
						paddingStart: SWITCHER_MEASURES.thumb.left,
						paddingEnd: SWITCHER_MEASURES.thumb.left,
						gap: 0,
						radius: px(8),
					},
					thumb: {
						layout: "row",
						align: "center",
						justify: "center",
						width: SWITCHER_MEASURES.thumb.width,
						height: SWITCHER_MEASURES.thumb.height,
						radius: px(6.5),
						background: "key",
						shadow: "card",
						overflow: "clip",
					},
					img: { width: "full", height: "full", objectFit: "cover", objectPosition: "top" },
					fallback: { layout: "row", align: "center", justify: "center", size: 32, radius: px(8) },
					fallbackIcon: { size: 32 },
					title: {
						layout: "row",
						align: "center",
						width: SWITCHER_MEASURES.thumb.width,
						height: 41,
						paddingStart: 26,
						paddingEnd: 2,
						fontSize: 14,
						weight: "strong",
					},
					trailing: {
						pin: pinAnchor("topStart", {
							offsetX: SWITCHER_MEASURES.thumb.left + 2,
							offsetY: SWITCHER_MEASURES.thumb.top + SWITCHER_MEASURES.thumb.height + 12.5,
						}),
						size: 16,
					},
					favicon: { size: 16 },
				},
			},
			states: {
				current: {
					parts: {
						control: { background: "card-lit" },
					},
				},
			},
		}),
	],
})

/** Surface 6: Find Bar (`FindBar.ts`). */
export const findBarSurface = b.defineSurface({
	name: "findBar",
	recipes: [
		b.replaceRecipe(paletteSearchField, {
			parts: { icon: "part", box: "part", input: "part", trailing: "slot" },
			base: {
				root: { layout: "row", align: "center", grow: true, gap: 2 },
				parts: {
					icon: { color: "muted", marginEnd: 8 },
					box: { layout: "row", align: "center", grow: true, shrink: true },
					input: {
						grow: true,
						paddingY: (FIND_BAR_HEIGHT - 14 * 1.3) / 2,
						color: "fg",
						fontSize: 14,
						placeholderColor: "muted",
						caretColor: "accent",
						selectionBackground: "accent",
						selectionColor: "bg",
					},
					trailing: { layout: "row", align: "center", gap: 2 },
				},
			},
		}),
		b.replaceRecipe(paletteBanner, {
			parts: { description: "part" },
			base: {
				root: { fontSize: 12, color: "muted", numeric: true, marginX: 6 },
				parts: { description: { fontSize: 12, color: "muted", numeric: true, marginX: 6 } },
			},
		}),
		b.replaceRecipe(paletteButton, {
			hoverGroup: true,
			parts: { icon: "part" },
			base: {
				root: {
					layout: "row",
					align: "center",
					justify: "center",
					size: 28,
					radius: px(8),
					color: "muted",
				},
				states: {
					hover: { root: { backgroundOverlay: "tile" }, parts: { icon: { color: "fg" } } },
					pressed: { root: { backgroundOverlay: "tile-hover" } },
				},
			},
			states: { disabled: { root: { opacity: 0.4 } } },
			inert: ["disabled"],
		}),
	],
})
