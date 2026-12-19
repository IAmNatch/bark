import { focusRing, lit, mixSrgb, pinAnchor, px, ring, shadowLayer } from "@mapletechlabs/tessera/style"
import { b } from "./Tokens.ts"
import { paletteSheet, paletteSection, paletteItem } from "./Palette.ts"
import {
	paletteChoiceGroup,
	paletteTextField,
	paletteTextArea,
	paletteToggle,
	paletteButton,
	paletteBanner,
	paletteEmptyState,
	paletteText,
	baseFrame,
	baseProperty,
	baseSelect,
	baseSlider,
	baseBadge,
} from "./Controls.ts"

export const settingsRoles = [
	b.skin("settings.rootSplit", { layout: "row", align: "stretch", gap: 0, width: "full", height: "full" }),
	b.skin("settings.nav", {
		paddingEnd: 13,
		paddingBottom: 12,
		paddingStart: 12,
		overflow: "scrollY",
		scrollbar: "auto",
	}),
	b.skin("settings.navHeader", { layout: "row", align: "center", gap: 9, paddingX: 8 }),
	b.skin("settings.navTitle", { fontSize: 16, weight: 640, tracking: -0.4 }),
	b.skin("settings.panel", { layout: "column", grow: true }),
	b.skin("settings.panelHeader", { layout: "row", align: "center", justify: "between" }),
	b.skin("settings.panelTitle", { fontSize: 22, weight: "header", tracking: -0.55 }),
	b.skin(
		"settings.closeButton",
		{
			layout: "row",
			align: "center",
			justify: "center",
			size: 28,
			radius: px(14),
			color: "muted",
		},
		{
			hover: { backgroundOverlay: "line" },
			pressed: { scale: 0.96 },
			focusVisible: { focusRing: focusRing("muted", 2, 2) },
		},
	),
	b.skin("settings.page", {
		grow: true,
		overflow: "scrollY",
		scrollPadding: 8,
		scrollbar: "auto",
		paddingTop: 4,
		paddingBottom: 28,
	}),
	b.defineRecipe({
		role: "settings.groupFoot",
		base: {
			root: { layout: "row", align: "center", justify: "end", gap: 12, marginTop: 14 },
		},
		flags: {
			split: { root: { justify: "between" } },
		},
	}),
	b.skin("settings.tabRow", {
		layout: "row",
		justify: "between",
		align: "center",
		gap: 10,
		wrap: true,
		marginBottom: 14,
	}),
	b.skin("settings.sectionLine", {
		layout: "row",
		justify: "between",
		align: "center",
		gap: 10,
		wrap: true,
		marginBottom: 8,
		color: "muted",
		fontSize: 11.5,
	}),
	b.skin("settings.sectionHeading", {
		fontSize: 12,
		weight: "header",
		color: "fg",
		marginBottom: 0,
		tracking: -0.18,
	}),
	b.skin("settings.companionBanner", {
		layout: "row",
		justify: "between",
		align: "center",
		wrap: true,
		gap: 10,
		marginBottom: 14,
		paddingX: 14,
		paddingY: 12,
		radius: px(10),
		background: "key",
	}),
	b.defineRecipe({
		role: "settings.cardRow",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 16,
				minHeight: 52,
				marginX: 16,
				paddingY: 12,
			},
		},
		flags: {
			subsequent: { root: { ruleTop: "divider", paddingTop: 13 } },
		},
	}),
	b.skin(
		"settings.storeSearch",
		{
			layout: "row",
			align: "center",
			gap: 8,
			marginTop: 0,
			marginBottom: 17,
			paddingTop: 4,
			paddingEnd: 6,
			paddingBottom: 4,
			paddingStart: 12,
			radius: px(11),
			background: "key",
			color: "muted",
		},
		{ focusWithin: { focusRing: focusRing("focus", 2, 0) } },
	),
	b.defineRecipe({
		role: "settings.fieldBar",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 8,
				paddingTop: 4,
				paddingEnd: 4,
				paddingBottom: 4,
				paddingStart: 12,
				radius: px(11),
				background: "key",
				color: "muted",
			},
			states: { focusWithin: { root: { focusRing: focusRing("focus", 2, 0) } } },
		},
		options: {
			place: {
				default: "standalone",
				values: {
					standalone: { root: { marginTop: 14 } },
					inCard: {},
				},
			},
		},
	}),
	b.skin("settings.aboutHeader", { layout: "row", align: "center", gap: 14, marginBottom: 20 }),
	b.skin("settings.detailHeader", { layout: "row", align: "center", gap: 14, width: "full" }),
	b.defineRecipe({
		role: "settings.cardBody",
		base: { root: { layout: "column", align: "stretch", gap: 10, padding: 16 } },
		options: {
			density: {
				default: "regular",
				values: {
					regular: {},
					relaxed: { root: { gap: 14, padding: 19 } },
				},
			},
			align: {
				default: "stretch",
				values: {
					stretch: {},
					start: { root: { align: "start" } },
				},
			},
		},
	}),
	b.defineRecipe({
		role: "settings.cardSubSection",
		base: {
			root: {
				layout: "column",
				align: "stretch",
				gap: 8,
				marginX: 16,
				paddingY: 12,
			},
		},
		flags: {
			subsequent: { root: { ruleTop: "divider", paddingTop: 13 } },
		},
	}),
	b.skin("settings.popularCard", {
		layout: "row",
		align: "center",
		gap: 10,
		padding: 13,
		radius: px(15),
		background: "settings-surface",
		borderColor: "divider",
		borderWidth: 1,
		shadow: [shadowLayer(0, 1, 2, lit("#00000008"))],
	}),
	b.skin(
		"settings.themeDelete",
		{
			pin: pinAnchor("topEnd", { offsetX: 4, offsetY: 4 }),
			size: 20,
			radius: px(10),
			align: "center",
			justify: "center",
			background: lit("#00000094"),
			color: "white",
			opacity: 0,
		},
		{ groupHover: { opacity: 1 } },
	),
	b.defineRecipe({
		role: "settings.intro",
		base: {
			root: {
				marginBottom: 16,
				color: "muted",
				fontSize: 13,
				weight: "regular",
				leading: 13 * 1.5,
			},
		},
		flags: {
			inSection: { root: { marginTop: -4, marginBottom: 12 } },
		},
	}),
	b.skin("settings.appIconHero", { size: 64, marginY: -4 }),
]

/** Surface 4: Settings sheet & pages — clean `replaceRecipe` for every Settings control (ZERO `delete a[...]`!). */
export const settingsSurface = b.defineSurface({
	name: "settings",
	recipes: [
		b.replaceRecipe(paletteSheet, {
			parts: { backdrop: { kind: "part", layer: "underlay" }, panel: "part" },
			base: {
				parts: {
					backdrop: {
						pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
						width: "full",
						height: "full",
						background: "scrim",
						host: { rune: { surfaceMotion: "scrim" } },
					},
					panel: {
						layout: "row",
						align: "stretch",
						gap: 0,
						radius: px(22),
						background: "bg",
						shadow: "palette",
						overflow: "clip",
						host: { rune: { panel: true, surfaceMotion: "sheet" } },
					},
				},
			},
		}),
		b.replaceRecipe(paletteSection, {
			parts: { title: "part", content: "part" },
			base: {
				root: { layout: "column", gap: 0, marginBottom: 24 },
				parts: {
					title: { marginBottom: 9, fontSize: 14, weight: "header", tracking: -0.21 },
					content: { layout: "column", gap: 0 },
				},
			},
		}),
		b.replaceRecipe(baseFrame, {
			base: {
				root: {
					radius: px(15),
					padding: 1,
					background: "settings-surface",
					borderColor: "divider",
					borderWidth: 1,
					shadow: [shadowLayer(0, 1, 2, lit("#00000008"))],
				},
			},
			flags: {
				fullWidth: { root: { width: "full" } },
			},
		}),
		b.replaceRecipe(baseProperty, {
			parts: { text: "part", label: "part", description: "part", value: "part" },
			base: {
				root: {
					layout: "row",
					align: "center",
					gap: 16,
					minHeight: 52,
					marginX: 16,
					paddingY: 12,
				},
				parts: {
					text: { gap: 3, grow: true },
					label: { fontSize: 13.5, weight: "strong", tracking: -0.135 },
					description: { color: "muted", fontSize: 12.5, weight: "regular", leading: 12.5 * 1.4 },
					value: { layout: "row", align: "center", gap: 10 },
				},
			},
			flags: {
				subsequent: { root: { ruleTop: "divider", paddingTop: 13 } },
			},
		}),
		b.replaceRecipe(paletteToggle, {
			parts: { knob: "part" },
			base: {
				root: {
					layout: "row",
					align: "center",
					justify: "start",
					width: 36,
					height: 21,
					radius: px(10.5),
					padding: 2,
					background: "switch-track-off",
				},
				parts: {
					knob: {
						size: 17,
						radius: px(8.5),
						background: "white",
						shadow: [shadowLayer(0, 1, 2, lit("#00000040"))],
					},
				},
				states: {
					focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } },
					checked: { root: { background: "accent", justify: "end" } },
				},
			},
			states: { disabled: { root: { opacity: 0.45 } } },
			inert: ["disabled"],
		}),
		b.replaceRecipe(paletteButton, {
			parts: { icon: "part", shortcut: "part", kbd: "part" },
			base: {
				root: { layout: "row", align: "center" },
				parts: {
					shortcut: { layout: "row", align: "center", gap: 3 },
					kbd: {
						layout: "row",
						align: "center",
						justify: "center",
						height: 22,
						minWidth: 22,
						paddingX: 5,
						radius: "sm",
						fontSize: 12,
						weight: "strong",
						numeric: true,
						background: "fg-4",
						color: "muted",
						ring: ring("line", 1),
						host: { rune: { lip: "ink-line" } },
					},
				},
				states: {
					focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } },
				},
			},
			options: {
				variant: {
					default: "primary",
					values: {
						secondary: {
							root: {
								justify: "center",
								height: 30,
								paddingX: 12,
								radius: "md",
								background: "settings-control",
								color: "fg",
								fontSize: 12.5,
								shadow: [
									shadowLayer(0, 0, 0, "line", { spread: 1 }),
									shadowLayer(0, 1, 3, lit("#00000014")),
								],
							},
							parts: { icon: { size: 15 } },
							states: {
								hover: { root: { background: "key" } },
								pressed: { root: { scale: 0.96 } },
							},
						},
						primary: {
							root: {
								justify: "center",
								height: 30,
								paddingX: 12,
								radius: "md",
								background: "fg",
								color: "bg",
								fontSize: 12.5,
							},
							parts: { icon: { size: 15 } },
							states: {
								hover: { root: { background: mixSrgb("fg", 86, "bg") } },
								pressed: { root: { scale: 0.96 } },
							},
						},
						danger: {
							root: {
								justify: "center",
								height: 30,
								paddingX: 12,
								radius: "md",
								background: "danger",
								color: "white",
								fontSize: 12.5,
							},
							parts: { icon: { size: 15 } },
							states: {
								hover: { root: { background: "danger-hover" } },
								pressed: { root: { scale: 0.96 } },
							},
						},
						ghost: {
							root: {
								justify: "center",
								height: 30,
								paddingX: 12,
								radius: "md",
								background: "transparent",
								color: "muted",
								fontSize: 12.5,
							},
							parts: { icon: { size: 15 } },
							states: {
								hover: { root: { background: "key" } },
								pressed: { root: { scale: 0.96 } },
							},
						},
						chip: {
							root: {
								minHeight: 23,
								gap: 3,
								paddingX: 6,
								paddingY: 2,
								radius: "sm",
								background: "key",
								color: "muted",
								fontSize: 11,
							},
							parts: { icon: { size: 12, opacity: 0 } },
							states: {
								hover: { root: { background: "hover" } },
								selected: {
									root: { background: "card", color: "fg" },
									parts: { icon: { opacity: 1 } },
								},
							},
						},
						iconOnly: {
							root: {
								justify: "center",
								size: 30,
								radius: "md",
								color: "muted",
								host: { rune: { anchor: true } },
							},
							states: {
								hover: { root: { backgroundOverlay: "line" } },
								pressed: { root: { scale: 0.96 } },
							},
						},
					},
				},
			},
			flags: {
				hasIcon: { root: { gap: 7 } },
			},
			states: {
				destructive: { root: { color: "destructive-text" } },
				disabled: { root: { opacity: 0.46 } },
			},
			inert: ["disabled"],
		}),
		b.replaceRecipe(baseSelect, {
			parts: { option: "part" },
			base: {
				root: {
					layout: "row",
					align: "center",
					justify: "center",
					height: 30,
					paddingX: 12,
					radius: "md",
					background: "settings-control",
					color: "fg",
					fontSize: 12.5,
					shadow: [
						shadowLayer(0, 0, 0, "line", { spread: 1 }),
						shadowLayer(0, 1, 3, lit("#00000014")),
					],
				},
				parts: {
					option: {
						layout: "row",
						align: "center",
						height: 28,
						paddingStart: 26,
						paddingEnd: 8,
						radius: px(7),
						color: "fg",
						fontSize: 13,
					},
				},
				states: {
					hover: { root: { background: "key" } },
					pressed: { root: { scale: 0.96 } },
					focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } },
				},
			},
			states: { disabled: { root: { opacity: 0.46 } } },
			inert: ["disabled"],
		}),
		b.replaceRecipe(baseSlider, {
			parts: { input: "part", value: "part" },
			base: {
				root: { layout: "row", align: "center", gap: 8 },
				parts: {
					input: { width: 140, height: 16 },
					value: {
						layout: "row",
						align: "center",
						justify: "end",
						color: "muted",
						fontSize: 12.5,
						numeric: true,
						minWidth: 40.5,
					},
				},
			},
		}),
		b.replaceRecipe(baseBadge, {
			parts: { icon: "part" },
			base: {
				root: { layout: "row", align: "center", gap: 5, color: "muted", fontSize: 12 },
				parts: { icon: { size: 14, color: "accent" } },
			},
		}),
		b.replaceRecipe(paletteTextField, {
			parts: { label: "part", input: "part" },
			base: {
				root: { layout: "row" },
				parts: {
					label: { hidden: true },
					input: {
						height: 28,
						grow: true,
						fontSize: 13,
						color: "fg",
						caretColor: "accent",
						selectionBackground: "accent",
						selectionColor: "bg",
						placeholderColor: "muted",
					},
				},
			},
			options: {
				place: {
					default: "standalone",
					values: {
						standalone: {
							root: {
								align: "center",
								gap: 8,
								marginTop: 14,
								paddingTop: 4,
								paddingEnd: 4,
								paddingBottom: 4,
								paddingStart: 12,
								radius: px(11),
								background: "key",
								color: "muted",
							},
							states: { focusWithin: { root: { focusRing: focusRing("focus", 2, 0) } } },
						},
						inBar: {
							root: { grow: true },
						},
					},
				},
			},
		}),
		b.replaceRecipe(paletteTextArea, {
			parts: { label: "part", input: "part" },
			base: {
				root: { layout: "column" },
				parts: {
					label: { hidden: true },
					input: {
						height: 198,
						background: "card",
						overflow: "clip",
						radius: "md",
						padding: 10,
						fontSize: 12.5,
						color: "fg",
						caretColor: "accent",
						selectionBackground: "accent",
						selectionColor: "bg",
						placeholderColor: "muted",
						borderColor: "divider",
						borderWidth: 1,
					},
				},
			},
		}),
		b.replaceRecipe(paletteBanner, {
			parts: { description: "part" },
			base: {},
			options: {
				place: {
					default: "note",
					values: {
						note: { root: { marginTop: 8, marginX: 2, color: "muted", fontSize: 12 } },
						inFoot: {
							root: {
								color: "muted",
								fontSize: 12.5,
								weight: "regular",
								leading: 12.5 * 1.4,
								shrink: true,
							},
							parts: {
								description: {
									color: "muted",
									fontSize: 12.5,
									weight: "regular",
									leading: 12.5 * 1.4,
									shrink: true,
								},
							},
						},
					},
				},
				tone: {
					default: "neutral",
					values: {
						neutral: {},
						danger: { root: { color: "danger-text" } },
						success: { root: { color: "success-text" } },
					},
				},
			},
		}),
		b.replaceRecipe(paletteEmptyState, {
			parts: { icon: "part" },
			base: {
				root: {
					paddingX: 17,
					paddingY: 21,
					radius: "lg",
					align: "center",
					gap: 12,
					color: "muted",
					fontSize: 13,
					host: { rune: { dash: "1 ink-text@0.2 4 3" } },
				},
				parts: { icon: { size: 30 } },
			},
		}),
		b.replaceRecipe(paletteChoiceGroup, {
			parts: {
				choices: "part",
				choice: { kind: "part", in: "choices" },
				picture: { kind: "part", in: "choice" },
				img: { kind: "part", in: "picture" },
				check: { kind: "part", in: "picture", layer: "overlay" },
				checkIcon: { kind: "part", in: "check" },
				name: { kind: "part", in: "choice" },
			},
			base: {
				parts: {
					picture: { size: 52 },
					img: { size: 52 },
					check: {
						pin: pinAnchor("topStart", { offsetX: 35, offsetY: 35 }),
						background: "fg",
						color: "bg",
						size: 18,
						radius: "md",
						align: "center",
						justify: "center",
						zIndex: 1,
						shadow: [shadowLayer(0, 0, 0, "bg", { spread: 2 })],
					},
					checkIcon: { size: 11, color: "bg" },
					name: { fontSize: 11.5, marginX: -8 },
				},
			},
			options: {
				style: {
					default: "segmented",
					values: {
						segmented: {
							root: { layout: "row" },
							parts: {
								choices: {
									layout: "row",
									align: "center",
									gap: 2,
									padding: 3,
									radius: px(10),
									background: "key",
								},
								choice: {
									layout: "row",
									align: "center",
									justify: "center",
									gap: 5,
									height: 26,
									paddingX: 10,
									radius: px(7),
									color: "muted",
									fontSize: 12,
									host: { rune: { hoverGroup: true } },
								},
							},
							states: {
								focusVisible: { parts: { choice: { focusRing: focusRing("muted", 2, 2) } } },
								selected: {
									parts: { choice: { background: "card", shadow: "card", color: "fg" } },
								},
							},
						},
						cards: {
							root: { layout: "column" },
							parts: {
								choices: {
									paddingTop: 11,
									paddingEnd: 8,
									paddingBottom: 10,
									paddingStart: 8,
									ruleTop: "line",
									gap: 2,
								},
								choice: {
									layout: "column",
									align: "center",
									gap: 5,
									paddingTop: 8,
									paddingEnd: 2,
									paddingBottom: 6,
									paddingStart: 2,
									radius: px(10),
									color: "muted",
									shrink: true,
								},
							},
							states: {
								hover: { parts: { choice: { backgroundOverlay: "hover" } } },
								selected: { parts: { choice: { color: "fg" } } },
							},
						},
						previews: {
							root: { layout: "column" },
							parts: {
								choices: {
									layout: "row",
									gap: 14,
									padding: 4,
								},
								choice: {
									layout: "column",
									align: "center",
									gap: 8,
									fontSize: 12,
									color: "muted",
									host: { rune: { hoverGroup: true } },
								},
							},
							states: {
								focusVisible: { parts: { choice: { focusRing: focusRing("muted", 2, 2) } } },
								selected: { parts: { choice: { color: "fg" } } },
							},
						},
					},
				},
			},
		}),
		b.replaceRecipe(paletteItem, {
			parts: {
				control: "part",
				words: { kind: "part", in: "control" },
				title: { kind: "part", in: "control" },
				subtitle: { kind: "part", in: "words" },
				trailing: { kind: "slot", in: "control" },
				trailingIcon: { kind: "part", in: "trailing" },
			},
			base: {},
			options: {
				style: {
					default: "theme",
					values: {
						theme: {
							root: { layout: "column", shrink: true, host: { rune: { hoverGroup: true } } },
							parts: {
								control: {
									layout: "column",
									gap: 6,
									radius: "md",
									color: "fg",
									shrink: true,
								},
								title: { fontSize: 12, shrink: true },
							},
							states: {
								focusVisible: { parts: { control: { focusRing: focusRing("muted", 2, 2) } } },
							},
						},
						catalog: {
							root: { layout: "column", shrink: true, host: { rune: { hoverGroup: true } } },
							parts: {
								control: {
									layout: "row",
									align: "start",
									gap: 10,
									paddingTop: 10,
									paddingEnd: 11,
									paddingBottom: 9,
									paddingStart: 13,
									radius: px(12),
									background: "key",
									color: "fg",
								},
								words: { layout: "column", gap: 2, grow: true, shrink: true },
								title: { fontSize: 13, weight: "semibold", leading: 18 },
								subtitle: {
									color: "muted",
									fontSize: 12.5,
									weight: "regular",
									leading: 12.5 * 1.4,
								},
								trailing: {
									size: 23,
									radius: px(11.5),
									align: "center",
									justify: "center",
									marginTop: -2,
									background: "card",
									color: "fg",
								},
								trailingIcon: { size: 15 },
							},
							states: {
								hover: { parts: { control: { background: "hover" } } },
								pressed: { parts: { control: { background: "pressed" } } },
								focusVisible: {
									parts: { control: { focusRing: focusRing("accent", 2, 1) } },
								},
								groupHover: {
									parts: {
										trailing: { background: "accent" },
										trailingIcon: { color: "bg" },
									},
								},
								selected: {
									parts: {
										trailing: { background: "transparent", color: "muted" },
									},
								},
							},
						},
						account: {
							parts: {
								control: {
									layout: "row",
									align: "center",
									gap: 10,
									padding: 8,
									radius: px(11),
									fontSize: 13.5,
								},
								title: { shrink: true },
							},
							states: {
								hover: { parts: { control: { backgroundOverlay: "hover" } } },
								focusVisible: { parts: { control: { focusRing: focusRing("muted", 2, 2) } } },
							},
						},
					},
				},
			},
		}),
		b.replaceRecipe(paletteText, {
			base: {},
			options: {
				role: {
					default: "body",
					values: {
						body: {},
						caption: { root: { color: "muted", fontSize: 12.5, numeric: true } },
						kbd: {
							root: {
								layout: "row",
								align: "center",
								justify: "center",
								height: 22,
								minWidth: 22,
								paddingX: 5,
								radius: "sm",
								fontSize: 12,
								weight: "strong",
								numeric: true,
								background: "fg-4",
								color: "muted",
								ring: ring("line", 1),
								host: { rune: { lip: "ink-line" } },
							},
						},
					},
				},
				tone: {
					default: "default",
					values: {
						default: {},
						muted: {
							root: { color: "muted", fontSize: 12.5, weight: "regular", leading: 12.5 * 1.4 },
						},
						danger: { root: { marginTop: 8, marginX: 2, fontSize: 12, color: "danger-text" } },
					},
				},
			},
			flags: {
				strong: { root: { fontSize: 13.5, weight: "strong", tracking: -0.135 } },
			},
		}),
	],
})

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
