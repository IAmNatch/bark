import { MENU_ROW_HEIGHT } from "../../menu-nav.ts"
import { focusRing, pinAnchor, px } from "@mapletechlabs/tessera/style"
import { b } from "./Tokens.ts"
import { paletteTextField, paletteButton, baseFrame } from "./Controls.ts"

const siteRow = b.defineRecipe({
	role: "site.row",
	base: {
		root: {
			layout: "row",
			align: "center",
			gap: 12,
			height: 52,
			marginX: -6,
			paddingX: 6,
			radius: "lg",
		},
		states: { disabled: { root: { opacity: 0.45 } } },
	},
	inert: ["disabled"],
})
const siteRowText = b.role("site.rowText", { grow: true })

export const popoverRoles = [
	b.role("site.actions", { gap: 8, zIndex: 1, host: { rune: { columns: "4", enter: "0" } } }),
	b.role(
		"site.action",
		{
			layout: "row",
			align: "center",
			justify: "center",
			height: 40,
			radius: px(11),
			background: "raised",
			shadow: "key",
			host: { rune: { anchor: true } },
		},
		{
			hover: { backgroundOverlay: "raised-hover" },
			pressed: { scale: 0.96 },
			focusVisible: { focusRing: focusRing("focus", 2, 2) },
		},
	),
	b.role("site.scroll", {
		marginX: -14,
		paddingStart: 14,
		paddingEnd: 14,
		paddingBottom: 12,
		overflow: "scrollY",
		shrink: true,
	}),
	b.role("site.heading", {
		fontSize: 15,
		weight: "bold",
		leading: 20,
		tracking: -0.225,
		marginTop: 18,
		marginBottom: 8,
	}),
	b.role("site.extensions", { gap: 8, host: { rune: { columns: "4" } } }),
	b.defineRecipe({
		role: "site.tile",
		hoverGroup: true,
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				height: 40,
				radius: px(11),
				background: "tile",
				color: "muted",
			},
			states: {
				hover: { root: { backgroundOverlay: "tile-hover" } },
				pressed: { root: { scale: 0.95 } },
				focusVisible: { root: { focusRing: focusRing("focus", 2, 2) } },
			},
		},
	}),
	b.role("site.pin", {
		layout: "row",
		align: "center",
		justify: "center",
		size: 20,
		radius: px(10),
		background: "on",
		color: "on-glyph",
		pin: pinAnchor("bottomEnd", { offsetX: -5, offsetY: -5 }),
	}),
	siteRow,
	b.role("site.glyph", { size: 18 }),
	b.role("site.pinGlyph", { size: 12 }),
	b.role("menu.glyph", { size: 14 }),
	b.role(
		"site.rowIcon",
		{
			layout: "row",
			align: "center",
			justify: "center",
			size: 40,
			radius: px(20),
			background: "well",
			color: "muted",
		},
		{
			invalid: { background: "blocked-wash", color: "blocked" },
			checked: { background: "on", color: "on-glyph" },
		},
	),
	siteRowText,
	b.role("site.rowTitle", { fontSize: 15, weight: "header", leading: 19, tracking: -0.15 }),
	b.role(
		"site.rowState",
		{ fontSize: 13, weight: 450, leading: 17, color: "muted", numeric: true },
		{ invalid: { color: "blocked" } },
	),
	b.role("site.zoom", { layout: "row", align: "center", gap: 6 }),
	b.defineRecipe({
		role: "site.round",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 32,
				radius: px(16),
				background: "well",
				host: { rune: { anchor: true } },
			},
			states: {
				hover: { root: { backgroundOverlay: "well-hover" } },
				pressed: { root: { scale: 0.9 } },
				focusVisible: { root: { focusRing: focusRing("focus", 2, 2) } },
				disabled: { root: { opacity: 0.35 } },
			},
		},
		inert: ["disabled"],
	}),
	b.role("site.footer", {
		layout: "row",
		align: "center",
		justify: "between",
		paddingTop: 13,
		ruleTop: "line",
		host: { rune: { enter: "75" } },
	}),
	b.role("site.secure", {
		layout: "row",
		align: "center",
		gap: 6,
		height: 32,
		paddingStart: 9,
		paddingEnd: 12,
		radius: px(10),
		background: "tile",
		fontSize: 14,
		weight: "header",
		tracking: -0.14,
	}),
	b.role("boost.heading", { layout: "row", align: "center", justify: "between" }),
	b.role("boost.switch", {
		layout: "row",
		align: "center",
		width: 36,
		height: 22,
		radius: px(11),
		marginTop: 10,
	}),
	b.role("boost.settings", { gap: 10, marginBottom: 6 }),
	b.role("boost.setting", { gap: 5 }),
	b.role("boost.settingLabel", { fontSize: 12, weight: "semibold", color: "muted" }),
	b.role("boost.chips", { layout: "row", align: "center", gap: 6 }),
	b.role(
		"boost.chip",
		{
			layout: "row",
			align: "center",
			justify: "center",
			grow: true,
			height: 32,
			radius: px(10),
			background: "tile",
		},
		{
			hover: { backgroundOverlay: "well" },
			pressed: { scale: 0.94 },
			focusVisible: { focusRing: focusRing("focus", 2, 2) },
		},
	),
	b.role("boost.font", { fontSize: 15, weight: "semibold" }),
	b.role("boost.rowButton", { layout: "row", align: "center", gap: 12, grow: true, height: "full" }),
	b.role("boost.code", { gap: 10 }),
	b.role("boost.codeHeader", { layout: "row", align: "center", gap: 10 }),
	b.role("boost.codeTitle", { fontSize: 15, weight: "bold", grow: true }),
	b.role("boost.codeLabel", { gap: 5, fontSize: 12, weight: "semibold", color: "muted" }),
	b.role("boost.codeNote", { fontSize: 12, weight: "strong", leading: 16, color: "muted" }),
	b.role("boost.codeButtons", { layout: "row", align: "center", justify: "between", gap: 8 }),
	b.defineRecipe({
		role: "boost.textButton",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				height: 32,
				paddingX: 14,
				radius: px(10),
				fontSize: 13,
				weight: "header",
				background: "tile",
			},
			states: {
				hover: { root: { backgroundOverlay: "well" } },
				focusVisible: { root: { focusRing: focusRing("focus", 2, 2) } },
				disabled: { root: { opacity: 0.4 } },
			},
		},
		inert: ["disabled"],
	}),
	b.role(
		"boost.codeField",
		{
			height: 132,
			paddingX: 10,
			paddingY: 8,
			radius: px(10),
			background: "tile",
			color: "fg",
			fontSize: 12,
			weight: "regular",
			leading: 12 * 1.45,
			font: "mono",
			caretColor: "fg",
			placeholderColor: "muted",
			selectionBackground: "accent",
			selectionColor: "bg",
		},
		{ focusVisible: { focusRing: focusRing("focus", 2, 0) } },
	),
	b.defineRecipe({
		role: "barkMenu.row",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 6,
				height: MENU_ROW_HEIGHT,
				paddingStart: 4,
				paddingEnd: 8,
				radius: px(7),
			},
			states: {
				pressed: { root: { backgroundOverlay: "well-hover" } },
				disabled: { root: { opacity: 0.4 } },
			},
		},
		inert: ["disabled"],
	}),
	b.role("barkMenu.check", { layout: "row", align: "center", justify: "center", width: 16 }),
	b.role("barkMenu.label", { grow: true }),
	b.role("barkMenu.header", {
		height: 26,
		paddingTop: 6,
		paddingEnd: 8,
		paddingStart: 26,
		fontSize: 11,
		weight: "semibold",
		color: "muted",
	}),
	b.role("barkMenu.rule", { height: 1, marginX: 8, marginY: 4, background: "rule" }),
	b.role("prompt.glyphs", { layout: "row", align: "center", gap: 6 }),
	b.role("prompt.fields", { layout: "column", gap: 8, marginTop: 14 }),
	b.role("prompt.text", {
		fontSize: 14,
		leading: 20,
		marginTop: 14,
		host: { rune: { rich: true } },
		overflowWrap: "anywhere",
	}),
	b.role("prompt.frame", { fontSize: 12, leading: 16, color: "muted", marginTop: 14 }),
	b.role("prompt.buttons", { gap: 8, marginTop: 16 }),
]

/** Surface 7: Permission Prompt & Sign In (`PermissionPrompt.ts`, `SignIn.ts`). */
export const promptPopoverSurface = b.defineSurface({
	name: "promptPopover",
	recipes: [
		b.replaceRecipe(baseFrame, {
			base: {
				root: {
					layout: "row",
					align: "center",
					justify: "center",
					size: 40,
					radius: px(20),
					background: "well",
					color: "muted",
				},
			},
		}),
		b.replaceRecipe(paletteButton, {
			base: {
				root: {
					layout: "row",
					align: "center",
					justify: "center",
					height: 32,
					radius: px(10),
					background: "raised",
					shadow: "button",
					fontSize: 13,
					weight: "semibold",
				},
				states: {
					hover: { root: { backgroundOverlay: "raised-hover" } },
					pressed: { root: { scale: 0.97 } },
					focusVisible: { root: { focusRing: focusRing("focus", 2, 2) } },
				},
			},
			options: {
				variant: {
					default: "primary",
					values: {
						secondary: {},
						primary: {
							root: { background: "on", color: "on-glyph" },
							states: { hover: { root: { backgroundOverlay: null } } },
						},
					},
				},
			},
			states: { disabled: { root: { opacity: 0.55 } } },
			inert: ["disabled"],
		}),
		b.replaceRecipe(paletteTextField, {
			parts: { label: "part", input: "part" },
			base: {
				root: { layout: "column" },
				parts: {
					label: { hidden: true },
					input: {
						height: 32,
						paddingY: (32 - 13 * 1.3) / 2,
						paddingX: 10,
						radius: px(10),
						background: "well",
						color: "fg",
						fontSize: 13,
						placeholderColor: "muted",
						caretColor: "fg",
						selectionBackground: "accent",
						selectionColor: "bg",
					},
				},
				states: {
					focusVisible: { parts: { input: { focusRing: focusRing("focus", 4, 0) } } },
				},
			},
		}),
	],
})

/** Surface 11: Popovers / SiteControls / Bark Menus. */
export const popoversSurface = b.defineSurface({ name: "popovers" })

export const macPopoverSurface = b.defineSurface({
	name: "macPopovers",
	extends: "popovers",
	recipes: [
		// On Mac the whole popover is one material. Use quiet controls within it and
		// keep permission values in a trailing column, like a menu's key equivalents.
		b.role(
			"site.action",
			{
				layout: "row",
				align: "center",
				justify: "center",
				height: 32,
				radius: px(16),
				background: "fg-7",
				host: { rune: { anchor: true } },
			},
			{
				hover: { backgroundOverlay: "fg-11" },
				pressed: { backgroundOverlay: "fg-20", scale: 0.97 },
				focusVisible: { focusRing: focusRing("focus", 2, 2) },
			},
		),
		b.role("site.heading", {
			fontSize: 11,
			weight: "semibold",
			color: "muted",
			leading: 15,
			marginTop: 14,
			marginBottom: 5,
		}),
		b.role("site.glyph", { size: 16 }),
		b.role(
			"site.rowIcon",
			{
				layout: "row",
				align: "center",
				justify: "center",
				size: 22,
				color: "muted",
			},
			{
				invalid: { color: "blocked" },
				checked: { color: "accent" },
			},
		),
		b.role("site.rowTitle", { fontSize: 13, weight: "strong", leading: 17 }),
		b.role(
			"site.rowState",
			{ fontSize: 12, leading: 16, color: "muted", numeric: true },
			{ invalid: { color: "blocked" } },
		),
		b.role("site.secure", {
			layout: "row",
			align: "center",
			gap: 5,
			height: 28,
			paddingStart: 3,
			paddingEnd: 6,
			radius: px(7),
			color: "muted",
			fontSize: 12,
			weight: "strong",
		}),
	].map((recipe) => ({ mode: "replace", target: recipe.target, recipe })),
})
export const macSettingsSurface = b.defineSurface({
	name: "macSettings",
	extends: "macPopovers",
	recipes: [
		b.extendRecipe(siteRow, { base: { root: { height: 32, gap: 8, radius: px(9) } } }),
		b.extendRecipe(siteRowText, {
			base: { root: { layout: "row", align: "center", justify: "between", gap: 6 } },
		}),
	],
})
