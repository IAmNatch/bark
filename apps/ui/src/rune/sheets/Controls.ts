import { focusRing, lit, pinAnchor, px, ring, shadowLayer } from "@mapletechlabs/tessera/style"
import { b } from "./Tokens.ts"
import { navRow, raisedTile } from "./Travel.ts"

const tilePose = { scale: raisedTile.scale, rotate: raisedTile.turn }

export const paletteChoiceGroup = b.defineRecipe({
	primitive: "choiceGroup",
	parts: {
		choices: "part",
		choice: { kind: "part", in: "choices" },
		icon: { kind: "part", in: "choice" },
	},
	base: {
		root: { layout: "row", align: "center", gap: 6 },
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
				host: { rune: { hoverGroup: true } },
			},
			icon: { size: 13 },
		},
		states: {
			focusVisible: { parts: { choice: { focusRing: focusRing("muted", 2, 2) } } },
			selected: {
				parts: {
					choice: {
						background: "card",
						shadow: "card",
						color: "fg",
						host: { rune: { hoverGroup: null } },
					},
				},
			},
		},
	},
})

export const paletteTextField = b.defineRecipe({
	primitive: "textField",
	parts: { label: "part", input: "part" },
	base: {
		root: { layout: "row", align: "center", gap: 6, fontSize: 12, color: "muted" },
		parts: {
			input: {
				height: 26,
				width: 96,
				paddingX: 8,
				radius: px(7),
				background: "key",
				color: "fg",
				fontSize: 12,
				numeric: true,
				caretColor: "accent",
				selectionBackground: "accent",
				selectionColor: "bg",
				placeholderColor: "muted",
			},
		},
		states: {
			focusVisible: { parts: { input: { focusRing: focusRing("muted", 2, 2) } } },
		},
	},
	states: {
		invalid: {
			parts: {
				input: { ring: ring("error-ring", 1) },
			},
		},
	},
})

export const paletteTextArea = b.defineRecipe({
	primitive: "textArea",
	parts: { label: "part", input: "part" },
	base: {
		root: { layout: "column", gap: 0 },
		parts: {
			label: { hidden: true },
			input: {
				height: 5 * 13 * 1.4 + 16,
				minHeight: 96,
				paddingX: 10,
				paddingY: 8,
				radius: px(8),
				background: "card",
				color: "fg",
				fontSize: 13,
				leading: 13 * 1.4,
				shrink: true,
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
	states: {
		disabled: { parts: { input: { opacity: 0.6 } } },
	},
})

export const paletteToggle = b.defineRecipe({
	primitive: "toggle",
	parts: {
		box: "part",
		check: { kind: "part", in: "box" },
		label: "part",
		description: { kind: "part", in: "label" },
		knob: "part",
	},
	base: {
		parts: {
			box: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 14,
				radius: px(4),
				background: "card",
				color: "bg",
				shadow: [shadowLayer(0, 0, 0, "checkbox-ring", { spread: 1, inset: true })],
			},
			check: { size: 10 },
			label: { layout: "row", align: "center", gap: 0, shrink: true },
			description: { color: "fg", weight: "strong" },
			knob: { size: 16, radius: px(8), background: "card" },
		},
	},
	options: {
		style: {
			default: "switch",
			values: {
				switch: {
					root: {
						layout: "row",
						align: "center",
						justify: "start",
						width: 34,
						height: 20,
						radius: px(10),
						padding: 2,
						background: "line",
					},
					states: {
						focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } },
						checked: { root: { background: "accent", justify: "end" } },
					},
				},
				checkbox: {
					root: {
						layout: "row",
						align: "center",
						gap: 8,
						paddingX: 2,
						paddingY: 4,
						radius: "sm",
						fontSize: 12,
						color: "muted",
						shrink: true,
					},
					states: {
						focusVisible: { root: { focusRing: focusRing("accent", 2, 1) } },
						checked: { parts: { box: { background: "accent", shadow: null } } },
					},
				},
			},
		},
	},
})

export const paletteButton = b.defineRecipe({
	primitive: "button",
	parts: { icon: "part" },
	base: {
		root: {
			layout: "row",
			align: "center",
			justify: "center",
			gap: 5,
			height: 26,
			paddingX: 10,
			radius: px(7),
			background: "key",
			color: "muted",
			fontSize: 12,
		},
		states: {
			hover: { root: { backgroundOverlay: "fg-5" } },
			focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } },
		},
	},
	flags: {
		iconOnly: { root: { size: 28, paddingX: 0 } },
		circle: {
			root: {
				size: 30,
				paddingX: 0,
				radius: px(15),
				background: "key",
				color: "muted",
			},
			parts: { icon: { size: 18, color: "muted" } },
			states: {
				hover: { root: { backgroundOverlay: "fg-5" }, parts: { icon: { color: "fg" } } },
				pressed: { root: { scale: 0.96 } },
				focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } },
			},
		},
	},
	states: {
		selected: { root: { background: "card", shadow: "card", color: "fg" } },
		disabled: { root: { opacity: 0.45 } },
	},
	inert: ["disabled"],
})

export const paletteBanner = b.defineRecipe({
	primitive: "banner",
	parts: { description: "part" },
	base: {},
	options: {
		style: {
			default: "callout",
			values: {
				callout: {
					root: {
						paddingTop: 29,
						paddingEnd: 24,
						paddingBottom: 32,
						paddingStart: 24,
						gap: 10,
						align: "center",
						color: "muted",
						fontSize: 13,
						ruleTop: "line",
					},
				},
				bar: {
					root: {
						grow: true,
						shrink: true,
						fontSize: 11.5,
						color: "muted",
					},
				},
			},
		},
		tone: {
			default: "neutral",
			values: {
				neutral: {},
				danger: {},
			},
		},
	},
	compounds: [{ when: { style: "bar", tone: "danger" }, style: { root: { color: "danger-text" } } }],
})

export const paletteEmptyState = b.defineRecipe({
	primitive: "emptyState",
	base: {
		root: {
			paddingTop: 29,
			paddingEnd: 24,
			paddingBottom: 32,
			paddingStart: 24,
			gap: 10,
			align: "center",
			color: "muted",
			fontSize: 13,
			ruleTop: "line",
		},
	},
})

export const paletteScroll = b.defineRecipe({
	primitive: "scroll",
	base: {
		root: {
			paddingTop: 1,
			paddingEnd: 12,
			paddingBottom: 6,
			paddingStart: 12,
			ruleTop: "line",
			maxHeight: 185,
			overflow: "scrollY",
			shrink: true,
		},
	},
})

export const paletteStack = b.defineRecipe({
	primitive: "stack",
	base: { root: { layout: "column", gap: 0 } },
	options: {
		axis: {
			default: "vertical",
			values: {
				vertical: { root: { layout: "column", gap: 0 } },
				horizontal: { root: { layout: "row", align: "center", gap: 6 } },
			},
		},
		align: {
			default: "stretch",
			values: {
				stretch: {},
				center: { root: { align: "center" } },
				start: { root: { align: "start" } },
				end: { root: { align: "end" } },
			},
		},
		density: {
			default: "regular",
			values: {
				regular: {},
				tight: { root: { gap: 2 } },
				relaxed: { root: { gap: 14 } },
			},
		},
	},
})

export const paletteText = b.defineRecipe({
	primitive: "text",
	base: {},
	options: {
		tone: {
			default: "default",
			values: {
				default: {},
				muted: { root: { color: "muted" } },
				danger: { root: { color: "danger-text" } },
			},
		},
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
						height: 20,
						minWidth: 18,
						paddingX: 4,
						radius: px(5),
						background: "key",
						color: "muted",
						fontSize: 11,
						weight: "strong",
						numeric: true,
					},
				},
			},
		},
	},
	flags: {
		strong: { root: { color: "fg", weight: "bold" } },
		truncate: { root: { shrink: true, overflow: "clip" } },
	},
})

export const paletteSpacer = b.defineRecipe({
	primitive: "spacer",
	base: { root: { grow: true } },
})

export const baseHeading = b.defineRecipe({
	primitive: "heading",
	base: { root: { fontSize: 16, weight: "header" } },
})

export const baseTabBar = b.defineRecipe({
	primitive: "tabBar",
	parts: {
		indicator: { kind: "part", layer: "underlay" },
		tab: { kind: "part", hoverGroup: true },
		tile: { kind: "part", in: "tab" },
		label: { kind: "part", in: "tab" },
	},
	base: {
		root: { layout: "column", rowGap: navRow.gap, paddingBottom: 12 },
		parts: {
			indicator: {
				pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
				width: "full",
				height: navRow.height,
				radius: px(11),
				background: "card",
				shadow: "card",
				pointerEvents: "none",
			},
			tab: {
				layout: "row",
				align: "center",
				gap: 10,
				height: navRow.height,
				paddingX: 8,
				radius: px(11),
				fontSize: 13.5,
				host: { rune: { hot: true } },
			},
			tile: {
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
			label: { shrink: true },
		},
		states: {
			hover: { parts: { tab: { backgroundOverlay: "hover" } } },
			focusVisible: { parts: { tab: { focusRing: focusRing("muted", 1, 1) } } },
			selected: {
				parts: {
					tile: {
						...tilePose,
						host: { rune: { hotPose: `${tilePose.scale} ${tilePose.rotate}` } },
					},
				},
			},
		},
		partStates: {
			tab: {
				hover: {
					parts: { tile: tilePose },
				},
			},
		},
	},
})

export const baseFrame = b.defineRecipe({
	primitive: "frame",
	base: {},
})

export const baseProperty = b.defineRecipe({
	primitive: "property",
	parts: { text: "part", label: "part", description: "part", value: "part" },
	base: {},
})

export const baseSelect = b.defineRecipe({
	primitive: "select",
	parts: { option: "part" },
	base: {},
})

export const baseSlider = b.defineRecipe({
	primitive: "slider",
	parts: { input: "part", value: "part" },
	base: {},
})

export const baseBadge = b.defineRecipe({
	primitive: "badge",
	parts: { icon: "part" },
	base: {},
})

export const baseGrid = b.defineRecipe({
	primitive: "grid",
	base: {},
})

export const baseImage = b.defineRecipe({
	primitive: "image",
	base: {},
})

export const baseDivider = b.defineRecipe({
	primitive: "divider",
	base: {},
})

export const basePopover = b.defineRecipe({
	primitive: "popover",
	parts: { backdrop: { kind: "part", layer: "underlay" }, panel: "part", arrow: "part", anchor: "slot" },
	base: {
		parts: {
			backdrop: {
				pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
				width: "full",
				height: "full",
			},
		},
	},
})

export const baseDialog = b.defineRecipe({
	primitive: "dialog",
	parts: { backdrop: "part", panel: "part" },
	base: {},
})
