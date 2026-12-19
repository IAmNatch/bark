/**
 * Bark's declarative Tessera Design Pack (`@mapletechlabs/tessera/style`):
 *
 * - Host colour channels (`ink-*`, `bar-*`, site/popover tokens, brand marks) and `bar-scheme`
 * - Semantic tokens and derived colour expressions that transitively re-evaluate across surfaces
 * - Typed `BarkHost` escape hatches for Rune-only attributes (`drag`, `vibrancy`, `grain`, etc.)
 * - First-class Surfaces (`topBar`, `palette`, `formSheet`, `settings`, `switcher`, `findBar`,
 *   `promptPopover`, `popovers`, `profileEditor`, `downloads`, `cards`, `peek`, `littleArc`)
 * - Cached symbolic runtime resolver (`compileTheme(barkSystem, { colorMode: "symbolic" })`) +
 *   shared `derivedRunePalette` for O(1) theme dragging without re-resolving the UI tree.
 */
import { LITTLE_ARC_TOOLBAR_HEIGHT, PEEK_HEADER_HEIGHT } from "@bark/protocol"
import { MENU_ROW_HEIGHT } from "../menu-nav.ts"
import {
	alpha,
	compileTheme,
	createDerivedRunePalette,
	createStyleBuilder,
	defineTokens,
	focusRing,
	hostColor,
	linearGradient,
	lit,
	mixSrgb,
	parseColor,
	pinAnchor,
	pinFill,
	px,
	ref,
	ring,
	same,
	shadowLayer,
	themed,
	toRuneAttrs,
	type DerivedRunePalette,
	type HostDeclarations,
	type RecipeTarget,
	type ResolvedInteractive,
	type ResolvedShadowLayer,
	type ResolveQuery,
	type Rgba,
	type State,
	type SymbolicColor,
} from "@mapletechlabs/tessera/style"

// ---------------------------------------------------------------------------
// Typed Bark Host Escape Hatches
// ---------------------------------------------------------------------------

export interface BarkHost extends HostDeclarations {
	readonly rune?: {
		readonly windowDrag?: "drag" | "none" | null
		readonly drag?: "drag" | "none" | null
		readonly vibrancy?: string | null
		readonly grain?: number | null
		readonly grainTile?: number | null
		readonly shadowScheme?: string | null
		readonly surfaceMotion?: "palette" | "sheet" | "scrim" | null
		readonly panel?: boolean | null
		readonly anchor?: boolean | null
		readonly hot?: boolean | null
		readonly lip?: string | null
		readonly dash?: string | null
		readonly rich?: boolean | null
		readonly pretty?: "wrap" | null
		readonly wrap?: boolean | null
		readonly givesWay?: boolean | null
		readonly autofocus?: boolean | null
		readonly fillEnd?: string | null
		readonly hoverGroup?: boolean | null
		readonly reveal?: string | null
		readonly resize?: string | null
		readonly before?: string | null
		readonly after?: string | null
		readonly groupBox?: string | null
		readonly select?: string | null
		readonly slider?: string | null
		readonly sliderFade?: string | null
		readonly sliderFill?: string | null
		readonly sliderTrack?: string | null
		readonly sliderEdge?: string | null
		readonly columns?: string | null
		readonly flat?: boolean | null
		readonly backdrop?: string | null
		readonly enter?: string | null
		readonly enterBy?: string | null
		readonly still?: boolean | null
		readonly focusFill?: string | null
		readonly hotPose?: string | null
	}
}

// ---------------------------------------------------------------------------
// Shared Measures (Arc & System Settings)
// ---------------------------------------------------------------------------

export const PALETTE_FIELD = 52
export const SWITCHER_MEASURES = {
	side: 16.5,
	top: 16,
	card: { width: 180, height: 158, pitch: 182 },
	thumb: { width: 158, height: 105, left: 11.5, top: 12 },
} as const
export const FIND_BAR_HEIGHT = 44
export const FIND_BAR_WIDTH = 340
export const PICKER_CHOICE_SIZE = (268 - 2 * 12 - 7 * 2) / 8

// ---------------------------------------------------------------------------
// Tokens & Host Channels
// ---------------------------------------------------------------------------

export const barkTokens = defineTokens({
	palette: {
		white: "#ffffff",
		black: "#000000",
		danger: "#bf3029",
		dangerHover: "#a3211b",
		dangerTextLight: "#c4321f",
		dangerTextDark: "#ff7a66",
		destructiveLight: "#b32922",
		destructiveDark: "#ff9685",
		successLight: "#17803d",
		successDark: "#4fe07a",
		errorRed: "#ff3b30",
	},
	hostColor: {
		// Window ink channels (live theme palette)
		"ink-text": { fallback: themed(lit("#18181b"), lit("#fafafa")), cssVar: "--text" },
		"ink-muted": { fallback: themed(lit("#52525b"), lit("#a1a1aa")), cssVar: "--muted" },
		"ink-accent": { fallback: same(lit("#c2542d")), cssVar: "--accent" },
		"ink-palette": { fallback: themed(lit("#f6f4f0"), lit("#1e1d1c")), cssVar: "--palette" },
		"ink-card": { fallback: themed(lit("#ffffffd6"), lit("#ffffff1c")), cssVar: "--card" },
		"ink-key": { fallback: themed(lit("#00000012"), lit("#ffffff1a")), cssVar: "--key" },
		"ink-field": { fallback: themed(lit("#ffffff75"), lit("#ffffff1a")), cssVar: "--field" },
		"ink-hover": { fallback: themed(lit("#ffffff61"), lit("#ffffff0f")), cssVar: "--hover" },
		"ink-pressed": { fallback: themed(lit("#ffffff8a"), lit("#ffffff17")), cssVar: "--pressed" },
		"ink-line": { fallback: themed(lit("#0000001f"), lit("#ffffff1f")), cssVar: "--line" },
		// TopBar adaptive contrast channels
		"bar-text": { fallback: themed(lit("#000000e0"), lit("#ffffff")), cssVar: "--bar-text" },
		"bar-muted": { fallback: themed(lit("#000000cc"), lit("#ffffffcc")), cssVar: "--bar-muted" },
		"bar-accent": { fallback: themed(lit("#000000e0"), lit("#ffffff")), cssVar: "--bar-accent" },
		"bar-palette": { fallback: themed(lit("#f6f4f0"), lit("#1e1d1c")), cssVar: "--bar-palette" },
		"bar-card": { fallback: themed(lit("#00000024"), lit("#ffffff24")), cssVar: "--bar-card" },
		"bar-key": { fallback: themed(lit("#00000012"), lit("#ffffff1a")), cssVar: "--bar-key" },
		"bar-field": { fallback: themed(lit("#ffffff75"), lit("#ffffff1a")), cssVar: "--bar-field" },
		"bar-hover": { fallback: themed(lit("#00000014"), lit("#ffffff14")), cssVar: "--bar-hover" },
		"bar-pressed": { fallback: themed(lit("#00000024"), lit("#ffffff24")), cssVar: "--bar-pressed" },
		"bar-line": { fallback: themed(lit("#0000001f"), lit("#ffffff1f")), cssVar: "--bar-line" },
		// Shell & Site Popover channels
		scrim: { fallback: themed(lit("#00000033"), lit("#00000080")), cssVar: "--palette-dim" },
		sheet: { fallback: themed(lit("#ffffff"), lit("#262626")), cssVar: "--site-surface-start" },
		"sheet-end": { fallback: themed(lit("#f7f7f7"), lit("#1f1f1f")), cssVar: "--site-surface-end" },
		tile: { fallback: themed(lit("#0000000a"), lit("#ffffff0f")), cssVar: "--site-tile" },
		"tile-hover": { fallback: themed(lit("#00000014"), lit("#ffffff1a")), cssVar: "--site-tile-hover" },
		well: { fallback: themed(lit("#00000010"), lit("#ffffff14")), cssVar: "--site-well" },
		"well-hover": { fallback: themed(lit("#0000001a"), lit("#ffffff20")), cssVar: "--site-well-hover" },
		raised: { fallback: themed(lit("#ffffff"), lit("#333333")), cssVar: "--site-button" },
		"raised-hover": { fallback: themed(lit("#f5f5f5"), lit("#3d3d3d")), cssVar: "--site-button-hover" },
		on: { fallback: themed(lit("#18181b"), lit("#fafafa")), cssVar: "--site-on" },
		"on-glyph": { fallback: themed(lit("#ffffff"), lit("#18181b")), cssVar: "--site-on-glyph" },
		blocked: { fallback: themed(lit("#d92d20"), lit("#ff6b6b")), cssVar: "--site-blocked" },
		rule: { fallback: themed(lit("#00000014"), lit("#ffffff14")), cssVar: "--site-arrow-line" },
		focus: { fallback: same(lit("#c2542d")), cssVar: "--focus" },
		surface: { fallback: themed(lit("#ffffff"), lit("#1c1c1e")), cssVar: "--surface" },
		// Bark marks
		cedar: { fallback: same(lit("#c2542d")), cssVar: "--cedar" },
		amber: { fallback: same(lit("#f2a541")), cssVar: "--amber" },
		"cedar-deep": { fallback: same(lit("#78280a")), cssVar: "--cedar-deep" },
	},
	hostScheme: {
		"bar-scheme": { fallback: "light", cssVar: "--bar-scheme" },
	},
	color: {
		fg: same(hostColor("ink-text")),
		muted: same(hostColor("ink-muted")),
		accent: same(hostColor("ink-accent")),
		bg: same(hostColor("ink-palette")),
		card: same(hostColor("ink-card")),
		key: same(hostColor("ink-key")),
		field: same(hostColor("ink-field")),
		hover: same(hostColor("ink-hover")),
		pressed: same(hostColor("ink-pressed")),
		line: same(hostColor("ink-line")),
		scrim: same(hostColor("scrim")),
		sheet: same(hostColor("sheet")),
		"sheet-end": same(hostColor("sheet-end")),
		tile: same(hostColor("tile")),
		"tile-hover": same(hostColor("tile-hover")),
		well: same(hostColor("well")),
		"well-hover": same(hostColor("well-hover")),
		raised: same(hostColor("raised")),
		"raised-hover": same(hostColor("raised-hover")),
		on: same(hostColor("on")),
		"on-glyph": same(hostColor("on-glyph")),
		blocked: same(hostColor("blocked")),
		rule: same(hostColor("rule")),
		focus: same(hostColor("focus")),
		surface: same(hostColor("surface")),
		cedar: same(hostColor("cedar")),
		amber: same(hostColor("amber")),
		"cedar-deep": same(hostColor("cedar-deep")),
		// Derived tokens that transitively re-evaluate on any surface!
		divider: same(alpha(ref("fg"), 0.09)),
		"fg-4": same(alpha(ref("fg"), 0.04)),
		"fg-5": same(alpha(ref("fg"), 0.05)),
		"fg-7": same(alpha(ref("fg"), 0.07)),
		"fg-11": same(alpha(ref("fg"), 0.11)),
		"fg-20": same(alpha(ref("fg"), 0.2)),
		"fg-90": same(alpha(ref("fg"), 0.9)),
		"accent-row": same(mixSrgb(ref("accent"), 16, ref("bg"))),
		"accent-ring": same(alpha(ref("accent"), 0.15)),
		"accent-wash": same(alpha(ref("accent"), 0.18)),
		"accent-completion": same(alpha(ref("accent"), 0.3)),
		"settings-surface": themed(
			mixSrgb(ref("bg"), 40, ref("palette.white")),
			mixSrgb(ref("bg"), 95, ref("palette.white")),
		),
		"settings-control": themed(mixSrgb(ref("bg"), 20, ref("palette.white")), lit("#ffffff1a")),
		"switch-track-off": themed(lit("#00000029"), lit("#ffffff2e")),
		"card-lit": themed(lit("#00000012"), lit("#ffffff1c")),
		"swatch-ring": themed(lit("#00000024"), lit("#ffffff2e")),
		"checkbox-ring": themed(alpha(ref("fg"), 0.25), lit("#ffffff40")),
		danger: same(ref("palette.danger")),
		"danger-hover": same(ref("palette.dangerHover")),
		"danger-text": themed(ref("palette.dangerTextLight"), ref("palette.dangerTextDark")),
		"destructive-text": themed(ref("palette.destructiveLight"), ref("palette.destructiveDark")),
		"success-text": themed(ref("palette.successLight"), ref("palette.successDark")),
		"error-ring": same(ref("palette.errorRed")),
		white: same(ref("palette.white")),
		black: same(ref("palette.black")),
	},
	font: {
		sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif',
		mono: '"SF Mono", ui-monospace, monospace',
		weight: { regular: 400, strong: 500, semibold: 600, header: 650, bold: 700 },
	},
	text: {
		body: { compact: { size: 13.5, lineHeight: 19 }, regular: { size: 13.5, lineHeight: 19 } },
		caption: { compact: { size: 12, lineHeight: 16 }, regular: { size: 12, lineHeight: 16 } },
		heading: {
			compact: { size: 22, lineHeight: 28, tracking: -0.55 },
			regular: { size: 22, lineHeight: 28, tracking: -0.55 },
		},
		kbd: { compact: { size: 11, lineHeight: 16 }, regular: { size: 11, lineHeight: 16 }, numeric: true },
	},
	space: { xs: 4, sm: 8, md: 12, lg: 16 },
	radius: { sm: 6, md: 9, lg: 14, xl: 18, full: 9999 },
	duration: { fast: 150, shift: 230 },
	easing: { out: [0.23, 1, 0.32, 1], glide: [0.32, 0.72, 0, 1] },
	shadow: {
		card: {
			light: [shadowLayer(0, 1, 3, lit("#00000014"))],
			dark: [shadowLayer(0, 1, 3, lit("#00000040"))],
		},
		palette: {
			light: [shadowLayer(0, 12, 32, lit("#00000024"))],
			dark: [shadowLayer(0, 16, 40, lit("#00000066"))],
		},
		site: {
			light: [shadowLayer(0, 10, 28, lit("#00000024"))],
			dark: [shadowLayer(0, 14, 34, lit("#00000066"))],
		},
		key: {
			light: [shadowLayer(0, 1, 2, lit("#00000012"))],
			dark: [shadowLayer(0, 1, 2, lit("#00000038"))],
		},
		button: {
			light: [shadowLayer(0, 1, 2, lit("#00000014"))],
			dark: [shadowLayer(0, 1, 2, lit("#00000040"))],
		},
		bar: {
			light: [shadowLayer(0, 6, 18, lit("#0000001e"))],
			dark: [shadowLayer(0, 8, 22, lit("#00000054"))],
		},
		field: {
			light: [shadowLayer(0, 0, 1, lit("#00000014"))],
			dark: [shadowLayer(0, 0, 1, lit("#00000033"))],
		},
		page: {
			light: [shadowLayer(0, 2, 10, lit("#00000018"))],
			dark: [shadowLayer(0, 2, 12, lit("#0000004d"))],
		},
	},
	keyframes: {},
	motion: {},
	reducedMotion: "instant",
	regularBreakpoint: 700,
})

const b = createStyleBuilder(barkTokens).withHost<BarkHost>()

// ---------------------------------------------------------------------------
// Base Primitive Recipes (Palette / Sheets default)
// ---------------------------------------------------------------------------

const paletteSheet = b.defineRecipe({
	primitive: "sheet",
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
				background: "bg",
				radius: "xl",
				shadow: "palette",
				overflow: "clip",
				host: { rune: { panel: true, surfaceMotion: "palette" } },
			},
		},
	},
})

const paletteSearchField = b.defineRecipe({
	primitive: "searchField",
	parts: {
		icon: "part",
		token: "part",
		box: "part",
		input: { kind: "part", in: "box" },
		completion: { kind: "part", in: "box", layer: "overlay" },
		typed: { kind: "part", in: "completion" },
		rest: { kind: "part", in: "completion" },
		leading: "slot",
		trailing: "slot",
		leadingIcon: "part",
	},
	base: {
		parts: {
			icon: { size: 18, color: "muted" },
			token: {
				layout: "row",
				align: "center",
				gap: 6,
				height: 24,
				paddingX: 8,
				radius: "sm",
				fontSize: 13,
				weight: "semibold",
				background: "accent",
				color: "white",
			},
			box: { grow: true, height: "full", justify: "center", overflow: "clip" },
			input: {
				width: "full",
				height: PALETTE_FIELD,
				paddingY: (PALETTE_FIELD - 17 * 1.3) / 2,
				fontSize: 17,
				weight: "regular",
				tracking: -0.17,
				caretColor: "accent",
				selectionBackground: "accent",
				selectionColor: "bg",
				placeholderColor: "muted",
				host: { rune: { autofocus: true } },
			},
			completion: {
				pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
				width: "full",
				height: "full",
				layout: "row",
				align: "center",
				gap: 0,
				fontSize: 17,
				weight: "regular",
				tracking: -0.17,
				pointerEvents: "none",
			},
			typed: { opacity: 0 },
			rest: { background: "accent-completion", shrink: true },
			leading: { layout: "row", align: "center", gap: 6 },
			trailing: { layout: "row", align: "center", gap: 6, color: "muted", fontSize: 13 },
			leadingIcon: { size: 18, color: "muted" },
		},
	},
	options: {
		style: {
			default: "default",
			values: {
				default: {},
				bare: {
					root: {
						layout: "row",
						align: "center",
						gap: 12,
						height: PALETTE_FIELD,
						paddingX: 16,
					},
				},
			},
		},
	},
})

const paletteList = b.defineRecipe({
	primitive: "list",
	parts: { start: "part" },
	base: {
		root: {
			paddingTop: 3,
			paddingStart: 8,
			paddingEnd: 8,
			paddingBottom: 8,
			overflow: "scrollY",
			scrollPadding: 8,
			ruleTop: "line",
			shrink: true,
		},
		parts: {
			start: { width: 0, height: 0 },
		},
	},
})

const paletteSection = b.defineRecipe({
	primitive: "section",
	parts: { title: "part", content: "part" },
	base: {
		root: { layout: "column", gap: 0 },
		parts: { content: { layout: "column", gap: 0 } },
	},
	options: {
		style: {
			default: "default",
			values: {
				default: {},
				eyebrow: {
					parts: {
						title: {
							color: "muted",
							fontSize: 11,
							weight: "semibold",
							tracking: 0.22,
							paddingTop: 10,
							paddingStart: 10,
							paddingEnd: 10,
							paddingBottom: 4,
						},
					},
				},
				list: {
					parts: {
						title: {
							color: "muted",
							fontSize: 12,
							weight: "semibold",
							tracking: 0,
							paddingTop: 14,
							paddingStart: 10,
							paddingEnd: 10,
							paddingBottom: 6,
						},
					},
				},
			},
		},
	},
	flags: {
		subsequent: {
			root: { marginTop: 8, paddingTop: 1, ruleTop: "line" },
		},
	},
})

const paletteItem = b.defineRecipe({
	primitive: "item",
	parts: {
		control: "part",
		title: { kind: "part", in: "control" },
		detail: { kind: "part", in: "control" },
		trailing: { kind: "slot", in: "control" },
		actions: { kind: "slot", in: "control" },
		shortcut: { kind: "part", in: "control" },
		kbd: { kind: "part", in: "shortcut" },
		glyph: { kind: "part", in: "control" },
		favicon: { kind: "part", in: "control" },
		rowAction: { kind: "part", in: "actions" },
		rowActionIcon: { kind: "part", in: "rowAction" },
	},
	base: {
		root: { layout: "column", gap: 0 },
		parts: {
			control: {
				layout: "row",
				align: "center",
				gap: 12,
				height: 40,
				paddingX: 10,
				radius: "md",
				fontSize: 14,
				host: { rune: { anchor: true } },
			},
			title: { overflow: "clip" },
			detail: { grow: true, color: "muted", fontSize: 13, weight: "regular" },
			trailing: { layout: "row", align: "center", gap: 0, color: "muted", fontSize: 12 },
			actions: { layout: "row", align: "center", gap: 6 },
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
			glyph: { size: 18, color: "muted" },
			favicon: { size: 18 },
			rowAction: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 22,
				radius: "sm",
				opacity: 0,
			},
			rowActionIcon: { size: 14, color: "muted" },
		},
		states: {
			hover: { parts: { rowAction: { backgroundOverlay: "line" } } },
		},
		partStates: {
			rowAction: {
				hover: { parts: { rowActionIcon: { color: "fg" } } },
			},
		},
	},
	options: {
		kind: {
			default: "option",
			values: {
				option: {},
				list: {
					parts: {
						control: {
							layout: "row",
							align: "center",
							justify: "between",
							gap: 12,
							height: 36,
							paddingX: 10,
							radius: "md",
							fontSize: 13,
							host: { rune: { anchor: null } },
						},
					},
					states: {
						hover: { parts: { control: { backgroundOverlay: "key" } } },
					},
				},
			},
		},
	},
	states: {
		current: {
			parts: {
				control: {
					background: "accent-row",
					ring: ring("accent-ring", 1),
				},
				trailing: { color: "fg" },
				glyph: { color: "fg" },
				kbd: { background: "card", color: "fg" },
				rowAction: { opacity: 1 },
			},
		},
	},
})

const paletteChoiceGroup = b.defineRecipe({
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

const paletteTextField = b.defineRecipe({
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

const paletteTextArea = b.defineRecipe({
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

const paletteToggle = b.defineRecipe({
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

const paletteButton = b.defineRecipe({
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

const paletteBanner = b.defineRecipe({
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

const paletteEmptyState = b.defineRecipe({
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

const paletteScroll = b.defineRecipe({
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

const paletteStack = b.defineRecipe({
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

const paletteText = b.defineRecipe({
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

const paletteSpacer = b.defineRecipe({
	primitive: "spacer",
	base: { root: { grow: true } },
})

const baseHeading = b.defineRecipe({
	primitive: "heading",
	base: { root: { fontSize: 16, weight: "header" } },
})

const baseTabBar = b.defineRecipe({
	primitive: "tabBar",
	parts: {
		indicator: { kind: "part", layer: "underlay" },
		tab: { kind: "part", hoverGroup: true },
		tile: { kind: "part", in: "tab" },
		label: { kind: "part", in: "tab" },
	},
	base: {
		root: { layout: "column", rowGap: 2, paddingBottom: 12 },
		parts: {
			indicator: {
				pin: pinAnchor("topStart", { offsetX: 0, offsetY: 0 }),
				width: "full",
				height: 40,
				radius: px(11),
				background: "card",
				shadow: "card",
				pointerEvents: "none",
			},
			tab: {
				layout: "row",
				align: "center",
				gap: 10,
				height: 40,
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
				parts: { tile: { scale: 1.06, rotate: -4, host: { rune: { hotPose: "1.06 -4" } } } },
			},
		},
		partStates: {
			tab: {
				hover: {
					parts: { tile: { scale: 1.06, rotate: -4 } },
				},
			},
		},
	},
})

const baseFrame = b.defineRecipe({
	primitive: "frame",
	base: {},
})

const baseProperty = b.defineRecipe({
	primitive: "property",
	parts: { text: "part", label: "part", description: "part", value: "part" },
	base: {},
})

const baseSelect = b.defineRecipe({
	primitive: "select",
	parts: { option: "part" },
	base: {},
})

const baseSlider = b.defineRecipe({
	primitive: "slider",
	parts: { input: "part", value: "part" },
	base: {},
})

const baseBadge = b.defineRecipe({
	primitive: "badge",
	parts: { icon: "part" },
	base: {},
})

const baseGrid = b.defineRecipe({
	primitive: "grid",
	base: {},
})

const baseImage = b.defineRecipe({
	primitive: "image",
	base: {},
})

const baseDivider = b.defineRecipe({
	primitive: "divider",
	base: {},
})

const basePopover = b.defineRecipe({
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

const baseDialog = b.defineRecipe({
	primitive: "dialog",
	parts: { backdrop: "part", panel: "part" },
	base: {},
})

// ---------------------------------------------------------------------------
// Palette / FormSheet Semantic Roles
// ---------------------------------------------------------------------------

const paletteBandRole = b.defineRecipe({
	role: "palette.band",
	base: {
		root: {
			layout: "row",
			align: "center",
			gap: 10,
			paddingTop: 9,
			paddingEnd: 16,
			paddingBottom: 8,
			paddingStart: 16,
			fontSize: 12,
			ruleTop: "line",
		},
	},
})

const paletteHeaderRole = b.defineRecipe({
	role: "palette.header",
	base: {
		root: {
			layout: "row",
			align: "center",
			gap: 6,
			height: 48,
			paddingX: 12,
			color: "muted",
			fontSize: 12,
			ruleBottom: "line",
		},
	},
})

const paletteBandTextRole = b.defineRecipe({
	role: "palette.bandText",
	base: { root: { grow: true, shrink: true } },
})

const paletteBannerActionRole = b.defineRecipe({
	role: "palette.bannerAction",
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
			color: "fg",
			fontSize: 12,
		},
		states: {
			hover: { root: { backgroundOverlay: "fg-5" } },
			focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } },
		},
	},
})

const formHeaderRole = b.defineRecipe({
	role: "formSheet.header",
	base: { root: { layout: "row", align: "center", justify: "between", gap: 12 } },
})

const formFooterRole = b.defineRecipe({
	role: "formSheet.footer",
	base: { root: { layout: "row", align: "center", gap: 8, paddingTop: 2 } },
})

const formStatusRole = b.defineRecipe({
	role: "formSheet.status",
	base: { root: { grow: true, shrink: true, fontSize: 11.5, color: "muted" } },
})

// ---------------------------------------------------------------------------
// Settings Semantic Roles (eliminates all 4-level parent?.parent forensics!)
// ---------------------------------------------------------------------------

const settingsRoles = [
	b.defineRecipe({
		role: "settings.rootSplit",
		base: { root: { layout: "row", align: "stretch", gap: 0, width: "full", height: "full" } },
	}),
	b.defineRecipe({
		role: "settings.nav",
		base: {
			root: {
				paddingEnd: 13,
				paddingBottom: 12,
				paddingStart: 12,
				overflow: "scrollY",
				scrollbar: "auto",
			},
		},
	}),
	b.defineRecipe({
		role: "settings.navHeader",
		base: { root: { layout: "row", align: "center", gap: 9, paddingX: 8 } },
	}),
	b.defineRecipe({
		role: "settings.navTitle",
		base: { root: { fontSize: 16, weight: 640, tracking: -0.4 } },
	}),
	b.defineRecipe({
		role: "settings.panel",
		base: { root: { layout: "column", grow: true } },
	}),
	b.defineRecipe({
		role: "settings.panelHeader",
		base: { root: { layout: "row", align: "center", justify: "between" } },
	}),
	b.defineRecipe({
		role: "settings.panelTitle",
		base: { root: { fontSize: 22, weight: "header", tracking: -0.55 } },
	}),
	b.defineRecipe({
		role: "settings.closeButton",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 28,
				radius: px(14),
				color: "muted",
			},
			states: {
				hover: { root: { backgroundOverlay: "line" } },
				pressed: { root: { scale: 0.96 } },
				focusVisible: { root: { focusRing: focusRing("muted", 2, 2) } },
			},
		},
	}),
	b.defineRecipe({
		role: "settings.page",
		base: {
			root: {
				grow: true,
				overflow: "scrollY",
				scrollPadding: 8,
				scrollbar: "auto",
				paddingTop: 4,
				paddingBottom: 28,
			},
		},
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
	b.defineRecipe({
		role: "settings.tabRow",
		base: {
			root: {
				layout: "row",
				justify: "between",
				align: "center",
				gap: 10,
				wrap: true,
				marginBottom: 14,
			},
		},
	}),
	b.defineRecipe({
		role: "settings.sectionLine",
		base: {
			root: {
				layout: "row",
				justify: "between",
				align: "center",
				gap: 10,
				wrap: true,
				marginBottom: 8,
				color: "muted",
				fontSize: 11.5,
			},
		},
	}),
	b.defineRecipe({
		role: "settings.sectionHeading",
		base: {
			root: {
				fontSize: 12,
				weight: "header",
				color: "fg",
				marginBottom: 0,
				tracking: -0.18,
			},
		},
	}),
	b.defineRecipe({
		role: "settings.companionBanner",
		base: {
			root: {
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
			},
		},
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
	b.defineRecipe({
		role: "settings.storeSearch",
		base: {
			root: {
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
			states: { focusWithin: { root: { focusRing: focusRing("focus", 2, 0) } } },
		},
	}),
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
	b.defineRecipe({
		role: "settings.aboutHeader",
		base: { root: { layout: "row", align: "center", gap: 14, marginBottom: 20 } },
	}),
	b.defineRecipe({
		role: "settings.detailHeader",
		base: { root: { layout: "row", align: "center", gap: 14, width: "full" } },
	}),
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
	b.defineRecipe({
		role: "settings.popularCard",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 10,
				padding: 13,
				radius: px(15),
				background: "settings-surface",
				borderColor: "divider",
				borderWidth: 1,
				shadow: [shadowLayer(0, 1, 2, lit("#00000008"))],
			},
		},
	}),
	b.defineRecipe({
		role: "settings.themeDelete",
		base: {
			root: {
				pin: pinAnchor("topEnd", { offsetX: 4, offsetY: 4 }),
				size: 20,
				radius: px(10),
				align: "center",
				justify: "center",
				background: lit("#00000094"),
				color: "white",
				opacity: 0,
			},
			states: { groupHover: { root: { opacity: 1 } } },
		},
	}),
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
	b.defineRecipe({
		role: "settings.appIconHero",
		base: { root: { size: 64, marginY: -4 } },
	}),
]

// ---------------------------------------------------------------------------
// Extension Recipes (`bark.*`)
// ---------------------------------------------------------------------------

const barkMarkExt = b.defineRecipe({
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

const barkTileExt = b.defineRecipe({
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

const barkProfileMarkExt = b.defineRecipe({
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

const barkThemeSwatchExt = b.defineRecipe({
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

const barkWindowPreviewExt = b.defineRecipe({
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

// ---------------------------------------------------------------------------
// Popover, Cards & Peek/LittleArc Named Roles
// ---------------------------------------------------------------------------

const popoverRoles = [
	b.defineRecipe({
		role: "site.actions",
		base: { root: { gap: 8, zIndex: 1, host: { rune: { columns: "4", enter: "0" } } } },
	}),
	b.defineRecipe({
		role: "site.action",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				height: 40,
				radius: px(11),
				background: "raised",
				shadow: "key",
				host: { rune: { anchor: true } },
			},
			states: {
				hover: { root: { backgroundOverlay: "raised-hover" } },
				pressed: { root: { scale: 0.96 } },
				focusVisible: { root: { focusRing: focusRing("focus", 2, 2) } },
			},
		},
	}),
	b.defineRecipe({
		role: "site.scroll",
		base: {
			root: {
				marginX: -14,
				paddingStart: 14,
				paddingEnd: 14,
				paddingBottom: 12,
				overflow: "scrollY",
				shrink: true,
			},
		},
	}),
	b.defineRecipe({
		role: "site.heading",
		base: {
			root: {
				fontSize: 15,
				weight: "bold",
				leading: 20,
				tracking: -0.225,
				marginTop: 18,
				marginBottom: 8,
			},
		},
	}),
	b.defineRecipe({ role: "site.extensions", base: { root: { gap: 8, host: { rune: { columns: "4" } } } } }),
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
	b.defineRecipe({
		role: "site.pin",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 20,
				radius: px(10),
				background: "on",
				color: "on-glyph",
				pin: pinAnchor("bottomEnd", { offsetX: -5, offsetY: -5 }),
			},
		},
	}),
	b.defineRecipe({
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
	}),
	b.defineRecipe({
		role: "site.rowIcon",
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
	b.defineRecipe({ role: "site.rowText", base: { root: { grow: true } } }),
	b.defineRecipe({
		role: "site.rowTitle",
		base: { root: { fontSize: 15, weight: "header", leading: 19, tracking: -0.15 } },
	}),
	b.defineRecipe({
		role: "site.rowState",
		base: { root: { fontSize: 13, weight: 450, leading: 17, color: "muted", numeric: true } },
	}),
	b.defineRecipe({ role: "site.zoom", base: { root: { layout: "row", align: "center", gap: 6 } } }),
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
	b.defineRecipe({
		role: "site.footer",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "between",
				paddingTop: 13,
				ruleTop: "line",
				host: { rune: { enter: "75" } },
			},
		},
	}),
	b.defineRecipe({
		role: "site.secure",
		base: {
			root: {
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
			},
		},
	}),
	b.defineRecipe({
		role: "boost.heading",
		base: { root: { layout: "row", align: "center", justify: "between" } },
	}),
	b.defineRecipe({
		role: "boost.switch",
		base: {
			root: { layout: "row", align: "center", width: 36, height: 22, radius: px(11), marginTop: 10 },
		},
	}),
	b.defineRecipe({ role: "boost.settings", base: { root: { gap: 10, marginBottom: 6 } } }),
	b.defineRecipe({ role: "boost.setting", base: { root: { gap: 5 } } }),
	b.defineRecipe({
		role: "boost.settingLabel",
		base: { root: { fontSize: 12, weight: "semibold", color: "muted" } },
	}),
	b.defineRecipe({ role: "boost.chips", base: { root: { layout: "row", align: "center", gap: 6 } } }),
	b.defineRecipe({
		role: "boost.chip",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				grow: true,
				height: 32,
				radius: px(10),
				background: "tile",
			},
			states: {
				hover: { root: { backgroundOverlay: "well" } },
				pressed: { root: { scale: 0.94 } },
				focusVisible: { root: { focusRing: focusRing("focus", 2, 2) } },
			},
		},
	}),
	b.defineRecipe({ role: "boost.font", base: { root: { fontSize: 15, weight: "semibold" } } }),
	b.defineRecipe({
		role: "boost.rowButton",
		base: { root: { layout: "row", align: "center", gap: 12, grow: true, height: "full" } },
	}),
	b.defineRecipe({ role: "boost.code", base: { root: { gap: 10 } } }),
	b.defineRecipe({ role: "boost.codeHeader", base: { root: { layout: "row", align: "center", gap: 10 } } }),
	b.defineRecipe({ role: "boost.codeTitle", base: { root: { fontSize: 15, weight: "bold", grow: true } } }),
	b.defineRecipe({
		role: "boost.codeLabel",
		base: { root: { gap: 5, fontSize: 12, weight: "semibold", color: "muted" } },
	}),
	b.defineRecipe({
		role: "boost.codeNote",
		base: { root: { fontSize: 12, weight: "strong", leading: 16, color: "muted" } },
	}),
	b.defineRecipe({
		role: "boost.codeButtons",
		base: { root: { layout: "row", align: "center", justify: "between", gap: 8 } },
	}),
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
	b.defineRecipe({
		role: "boost.codeField",
		base: {
			root: {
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
			states: { focusVisible: { root: { focusRing: focusRing("focus", 2, 0) } } },
		},
	}),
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
	b.defineRecipe({
		role: "barkMenu.check",
		base: { root: { layout: "row", align: "center", justify: "center", width: 16 } },
	}),
	b.defineRecipe({ role: "barkMenu.label", base: { root: { grow: true } } }),
	b.defineRecipe({
		role: "barkMenu.header",
		base: {
			root: {
				height: 26,
				paddingTop: 6,
				paddingEnd: 8,
				paddingStart: 26,
				fontSize: 11,
				weight: "semibold",
				color: "muted",
			},
		},
	}),
	b.defineRecipe({
		role: "barkMenu.rule",
		base: { root: { height: 1, marginX: 8, marginY: 4, background: "rule" } },
	}),
	b.defineRecipe({
		role: "findBar.bar",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 2,
				width: FIND_BAR_WIDTH,
				height: FIND_BAR_HEIGHT,
				paddingStart: 14,
				paddingEnd: 6,
				radius: "lg",
				background: "sheet",
				shadow: "bar",
				pin: pinAnchor("topStart", { offsetX: 16, offsetY: 16 }),
				host: { rune: { fillEnd: "sheet-end" } },
			},
		},
	}),
	b.defineRecipe({ role: "prompt.glyphs", base: { root: { layout: "row", align: "center", gap: 6 } } }),
	b.defineRecipe({ role: "prompt.fields", base: { root: { layout: "column", gap: 8, marginTop: 14 } } }),
	b.defineRecipe({
		role: "prompt.text",
		base: {
			root: {
				fontSize: 14,
				leading: 20,
				marginTop: 14,
				host: { rune: { rich: true } },
				overflowWrap: "anywhere",
			},
		},
	}),
	b.defineRecipe({
		role: "prompt.frame",
		base: { root: { fontSize: 12, leading: 16, color: "muted", marginTop: 14 } },
	}),
	b.defineRecipe({ role: "prompt.buttons", base: { root: { gap: 8, marginTop: 16 } } }),
]

const cardRoles = [
	b.defineRecipe({
		role: "te.pad",
		base: {
			root: {
				height: 278,
				radius: "lg",
				overflow: "clip",
				ring: ring(themed(lit("#00000014"), lit("#ffffff0f")), 0.5),
			},
		},
	}),
	b.defineRecipe({
		role: "te.modes",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 6,
				pin: pinAnchor("topStart", { offsetX: 0, offsetY: 18 }),
			},
		},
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
	b.defineRecipe({
		role: "te.padButtons",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 10,
				pin: pinAnchor("topStart", { offsetX: 0, offsetY: 238 }),
			},
		},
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
	b.defineRecipe({
		role: "te.row",
		base: { root: { layout: "row", align: "center", gap: 2, paddingTop: 12, paddingBottom: 6 } },
	}),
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
	b.defineRecipe({
		role: "te.themes",
		base: {
			root: { layout: "row", align: "center", justify: "center", gap: 6, paddingY: 4, grow: true },
		},
	}),
	b.defineRecipe({ role: "te.theme", hoverGroup: true, base: { root: { size: 24 } } }),
	b.defineRecipe({
		role: "te.swatch",
		base: {
			root: { layout: "row", align: "center", justify: "center", size: 24, radius: px(12) },
			states: { hover: { root: { scale: 1.12 } } },
		},
	}),
	b.defineRecipe({
		role: "te.themeDelete",
		base: {
			root: {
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
			states: { groupHover: { root: { opacity: 1 } } },
		},
	}),
	b.defineRecipe({
		role: "te.dials",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 14,
				paddingTop: 4,
				paddingEnd: 10,
				paddingBottom: 8,
				paddingStart: 12,
			},
		},
	}),
	b.defineRecipe({ role: "te.wave", base: { root: { grow: true, height: 52 } } }),
	b.defineRecipe({ role: "te.dial", base: { root: { size: 60, radius: px(30) } } }),
	b.defineRecipe({ role: "dl.list", base: { root: { grow: true, padding: 8, overflow: "clip", gap: 0 } } }),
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
	b.defineRecipe({
		role: "dl.thumb",
		base: {
			root: {
				size: 40,
				radius: px(7),
				background: "bg",
				shadow: [
					shadowLayer(0, 0, 0, lit("#00000024"), { spread: 0.5 }),
					shadowLayer(0, 1, 3, lit("#00000024")),
				],
			},
		},
	}),
	b.defineRecipe({
		role: "dl.kind",
		base: {
			root: {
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
			},
		},
	}),
	b.defineRecipe({ role: "dl.ring", base: { root: { color: "accent", pointerEvents: "none" } } }),
	b.defineRecipe({ role: "dl.text", base: { root: { grow: true, shrink: true, gap: 1 } } }),
	b.defineRecipe({ role: "dl.name", base: { root: { fontSize: 13.5, weight: 620, tracking: -0.0675 } } }),
	b.defineRecipe({
		role: "dl.detail",
		base: { root: { fontSize: 12, weight: "strong", color: "muted", numeric: true } },
	}),
	b.defineRecipe({
		role: "dl.bar",
		base: { root: { height: 3, radius: px(2), marginTop: 4, background: "accent-wash" } },
	}),
	b.defineRecipe({
		role: "dl.round",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 26,
				radius: px(13),
				color: "muted",
			},
			states: { hover: { root: { backgroundOverlay: "fg-7" } } },
		},
	}),
	b.defineRecipe({
		role: "dl.peekFooter",
		base: { root: { layout: "row", align: "center", justify: "center", height: 40, ruleTop: "line" } },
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
	b.defineRecipe({
		role: "dl.empty",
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
		},
	}),
	b.defineRecipe({
		role: "dl.header",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 8,
				paddingTop: 14,
				paddingEnd: 12,
				paddingBottom: 8,
				paddingStart: 18,
			},
		},
	}),
	b.defineRecipe({
		role: "dl.count",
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
	b.defineRecipe({
		role: "dl.folder",
		base: {
			root: {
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
			states: { hover: { root: { backgroundOverlay: "fg-11" } } },
		},
	}),
]

const peekLittleRoles = [
	b.defineRecipe({
		role: "littleArc.toolbar",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 2,
				height: LITTLE_ARC_TOOLBAR_HEIGHT,
				paddingStart: 4,
				paddingEnd: 8,
				host: { rune: { windowDrag: "drag" } },
			},
		},
	}),
	b.defineRecipe({
		role: "littleArc.site",
		base: { root: { layout: "row", align: "center", grow: true, paddingX: 8, overflow: "clip" } },
	}),
	b.defineRecipe({
		role: "littleArc.page",
		base: { root: { layout: "row", align: "center", gap: 8, grow: true } },
	}),
	b.defineRecipe({
		role: "littleArc.said",
		base: {
			root: { layout: "row", align: "center", justify: "center", grow: true, pointerEvents: "none" },
		},
	}),
	b.defineRecipe({
		role: "littleArc.title",
		base: { root: { weight: "semibold", overflow: "clip", host: { rune: { givesWay: true } } } },
	}),
	b.defineRecipe({ role: "littleArc.address", base: { root: { color: "muted", shrink: true } } }),
	b.defineRecipe({
		role: "littleArc.open",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 6,
				height: 28,
				paddingStart: 10,
				paddingEnd: 4,
				marginStart: 4,
				radius: px(7),
				weight: "semibold",
				background: "field",
				ring: ring("line", 0.5),
			},
			states: {
				hover: { root: { background: "hover" } },
				pressed: { root: { background: "pressed" } },
			},
		},
	}),
	b.defineRecipe({ role: "littleArc.keys", base: { root: { layout: "row", align: "center", gap: 2 } } }),
	b.defineRecipe({
		role: "littleArc.toast",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 6,
				height: 26,
				paddingStart: 10,
				paddingEnd: 12,
				radius: px(8),
				weight: "semibold",
				background: "field",
				ring: ring("line", 0.5),
				shrink: true,
			},
		},
	}),
	b.defineRecipe({
		role: "peek.header",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 6,
				height: PEEK_HEADER_HEIGHT,
				paddingStart: 14,
				paddingEnd: 6,
			},
		},
	}),
	b.defineRecipe({
		role: "peek.heading",
		base: { root: { layout: "row", align: "center", gap: 8, grow: true, overflow: "clip" } },
	}),
	b.defineRecipe({
		role: "peek.title",
		base: { root: { weight: "semibold", overflow: "clip", shrink: true } },
		states: { loading: { root: { opacity: 0.6 } } },
	}),
	b.defineRecipe({ role: "peek.address", base: { root: { color: "muted" } } }),
	b.defineRecipe({
		role: "peek.open",
		base: {
			root: {
				layout: "row",
				align: "center",
				gap: 6,
				height: 28,
				paddingX: 10,
				radius: px(7),
				weight: "semibold",
				background: "field",
				ring: ring("line", 0.5),
			},
			states: {
				hover: { root: { background: "hover" } },
				pressed: { root: { background: "pressed" } },
			},
		},
	}),
	b.defineRecipe({
		role: "peek.close",
		base: {
			root: {
				layout: "row",
				align: "center",
				justify: "center",
				size: 28,
				radius: px(7),
				color: "muted",
			},
			states: {
				hover: { root: { backgroundOverlay: "hover", color: "fg" } },
				pressed: { root: { backgroundOverlay: "pressed" } },
			},
		},
	}),
]

// ---------------------------------------------------------------------------
// Surfaces (Cascading Scoped Themes + Clean Recipe Replacements)
// ---------------------------------------------------------------------------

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

/** Surface 2: Palette / Archive / History / Shortcuts sheets (uses base palette recipes). */
export const paletteSurface = b.defineSurface({
	name: "palette",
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

/** Surface 10: Peek Dialog (`Peek.ts`). */
export const peekSurface = b.defineSurface({
	name: "peek",
	recipes: [
		b.replaceRecipe(paletteButton, {
			base: {
				root: {
					layout: "row",
					align: "center",
					justify: "center",
					size: 28,
					radius: px(7),
					color: "muted",
				},
				states: {
					hover: { root: { backgroundOverlay: "hover", color: "fg" } },
					pressed: { root: { backgroundOverlay: "pressed" } },
				},
			},
		}),
	],
})

/** Surface 11: Popovers / SiteControls / Bark Menus. */
export const popoversSurface = b.defineSurface({ name: "popovers" })

/** Surface 12: Cards / Theme Editor. */
export const cardsSurface = b.defineSurface({ name: "cards" })

/** Surface 13: Little Arc toolbar. */
export const littleArcSurface = b.defineSurface({ name: "littleArc" })

// ---------------------------------------------------------------------------
// Compiled Bark StyleSystem & Cached Symbolic Rune Resolver
// ---------------------------------------------------------------------------

export const barkSystem = b.defineSystem({
	name: "bark",
	recipes: [
		paletteSheet,
		paletteSearchField,
		paletteList,
		paletteSection,
		paletteItem,
		paletteChoiceGroup,
		paletteTextField,
		paletteTextArea,
		paletteToggle,
		paletteButton,
		paletteBanner,
		paletteEmptyState,
		paletteScroll,
		paletteStack,
		paletteText,
		paletteSpacer,
		baseHeading,
		baseTabBar,
		baseFrame,
		baseProperty,
		baseSelect,
		baseSlider,
		baseBadge,
		baseGrid,
		baseImage,
		baseDivider,
		basePopover,
		baseDialog,
		paletteBandRole,
		paletteHeaderRole,
		paletteBandTextRole,
		paletteBannerActionRole,
		formHeaderRole,
		formFooterRole,
		formStatusRole,
		barkMarkExt,
		barkTileExt,
		barkProfileMarkExt,
		barkThemeSwatchExt,
		barkWindowPreviewExt,
		...settingsRoles,
		...popoverRoles,
		...cardRoles,
		...peekLittleRoles,
	],
	surfaces: [
		topBarSurface,
		paletteSurface,
		formSheetSurface,
		settingsSurface,
		switcherSurface,
		findBarSurface,
		promptPopoverSurface,
		profileEditorSurface,
		downloadsSurface,
		peekSurface,
		popoversSurface,
		cardsSurface,
		littleArcSurface,
	],
})

/** Compiled immutable symbolic theme snapshot for Bark's Rune renderer. */
export const barkTheme = compileTheme(barkSystem, { colorMode: "symbolic" })

/** Shared derived palette table for any complex/oklab symbolic colours interned across Bark + Widgets. */
export const derivedRunePalette: DerivedRunePalette = createDerivedRunePalette()

/** Number of derived palette entries currently interned (checked by `Host.ts` to sync root palette). */
export const derivedPaletteSize = () => derivedRunePalette.entries().length

const OPAQUE_HEX = /#([0-9a-f]{6})ff\b/gi
const COLOR_ATTRS = new Set([
	"fill",
	"color",
	"border",
	"ruleTop",
	"ruleBottom",
	"ring",
	"shadows",
	"focusShadows",
	"focusRing",
	"hover",
	"hoverFill",
	"hoverColor",
	"press",
	"pressFill",
	"groupFill",
	"linear",
	"caret",
	"placeholderInk",
	"selection",
	"selectionInk",
])

/** Normalizes 8-digit opaque hex `#rrggbbff` to 6-digit `#rrggbb` to match Rune's canonical wire format. */
export const normalizeRuneColor = (value: string): string => value.replace(OPAQUE_HEX, "#$1")

const formatNum = (n: number): string => String(Math.round(n * 10000) / 10000)

const formatThemedShadow = (
	light: ReadonlyArray<ResolvedShadowLayer<SymbolicColor>>,
	dark: ReadonlyArray<ResolvedShadowLayer<SymbolicColor>> | undefined,
	derived: DerivedRunePalette,
): string =>
	light
		.map((l, i) => {
			const d = dark?.[i]
			const lc = normalizeRuneColor(derived.intern(l.color))
			const dc = d !== undefined ? normalizeRuneColor(derived.intern(d.color)) : lc
			const c =
				d !== undefined && lc !== dc
					? normalizeRuneColor(derived.intern({ kind: "themed", light: l.color, dark: d.color }))
					: lc
			return `${formatNum(l.x)} ${formatNum(l.y)} ${formatNum(l.blur)} ${formatNum(l.spread)} ${c}${l.inset ? " inset" : ""}`
		})
		.join(";")

/** Converts a `ResolvedInteractive<SymbolicColor>` into Rune wire attributes with Bark conventions. */
export const toBarkRuneAttrs = (
	resolved: ResolvedInteractive<SymbolicColor>,
	derived: DerivedRunePalette = derivedRunePalette,
): Record<string, string> => {
	const attrs = toRuneAttrs(resolved, derived)
	// Preserve dual-scheme inline shadows when light and dark layers differ
	if (
		resolved.rest.shadow !== undefined &&
		resolved.rest.shadow.token === undefined &&
		resolved.rest.shadow.dark !== undefined &&
		resolved.rest.shadow.light.length > 0
	) {
		attrs.shadows = formatThemedShadow(resolved.rest.shadow.light, resolved.rest.shadow.dark, derived)
	}
	const focusShadow =
		resolved.focusVisible?.set.shadow ?? resolved.focusWithin?.set.shadow ?? resolved.focus?.set.shadow
	if (focusShadow !== undefined && focusShadow.dark !== undefined && focusShadow.light.length > 0) {
		attrs.focusShadows = formatThemedShadow(focusShadow.light, focusShadow.dark, derived)
	}
	// Map `windowDrag` escape hatch to Rune's `drag` wire attribute
	if (attrs.windowDrag !== undefined) {
		attrs.drag = attrs.windowDrag
		delete attrs.windowDrag
	}
	// Normalize opaque `#rrggbbff` -> `#rrggbb` in color-bearing attributes
	for (const key of Object.keys(attrs)) {
		if (COLOR_ATTRS.has(key) && attrs[key] !== undefined) {
			attrs[key] = normalizeRuneColor(attrs[key])
		}
	}
	if (attrs.opacity === "1") delete attrs.opacity
	return attrs
}

// Fast bounded cache from serialized query key -> frozen Rune attribute map
const runeAttrCache = new Map<string, Readonly<Record<string, string>>>()
const CACHE_MAX = 2048

const cacheKeyFor = (query: ResolveQuery): string => {
	const t =
		typeof query.target === "string"
			? `p:${query.target}`
			: `${query.target.kind[0]}:${query.target.name}`
	const opts = query.options
		? Object.entries(query.options)
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.map(([k, v]) => `${k}=${v}`)
				.join(",")
		: ""
	const flags = query.flags ? [...query.flags].sort().join(",") : ""
	const states = query.states ? [...query.states].sort().join(",") : ""
	const pStates = query.partStates
		? Object.entries(query.partStates)
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.map(([p, s]) => `${p}:${[...s].sort().join(",")}`)
				.join(";")
		: ""
	return `${query.surface ?? ""}|${t}|${query.part ?? ""}|${opts}|${flags}|${states}|${pStates}|${query.sizeClass ?? ""}`
}

/**
 * Resolves a Bark primitive, extension, or named role in `barkTheme` (symbolic mode) into Rune wire
 * attributes, memoized across frames and O(1) invariant to live theme drags.
 */
export const resolveForRune = (query: ResolveQuery): Readonly<Record<string, string>> => {
	const key = cacheKeyFor(query)
	const hit = runeAttrCache.get(key)
	if (hit !== undefined) return hit
	const resolved = barkTheme.resolveInteractive(query)
	const attrs = toBarkRuneAttrs(resolved, derivedRunePalette)
	if (runeAttrCache.size >= CACHE_MAX) runeAttrCache.clear()
	runeAttrCache.set(key, attrs)
	return attrs
}

/** Resolves a named Bark role (`role: "..."`) directly into Rune attributes. */
export const resolveRole = (
	name: string,
	options?: {
		readonly surface?: string
		readonly options?: Readonly<Record<string, string>>
		readonly flags?: ReadonlyArray<string>
		readonly states?: ReadonlyArray<State>
	},
): Readonly<Record<string, string>> =>
	resolveForRune({
		target: { kind: "role", name } satisfies RecipeTarget,
		...options,
	})

/** Resolves a Bark extension (`extension: "bark.*"`) directly into Rune attributes. */
export const resolveExtension = (
	name: string,
	options?: {
		readonly surface?: string
		readonly part?: string
		readonly options?: Readonly<Record<string, string>>
		readonly flags?: ReadonlyArray<string>
		readonly states?: ReadonlyArray<State>
	},
): Readonly<Record<string, string>> =>
	resolveForRune({
		target: { kind: "extension", name } satisfies RecipeTarget,
		...options,
	})

/**
 * Evaluates every interned `ts-derived-*` colour against the current root palette table in one O(derived)
 * pass so theme drags update complex/oklab expressions without re-resolving any UI node.
 */
export const evaluateDerivedPalette = (
	paint: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> => {
	if (derivedRunePalette.entries().length === 0) return {}
	const hostRgba: Record<string, Rgba> = {}
	for (const [key, value] of Object.entries(paint)) {
		if (!value.startsWith("#")) continue
		try {
			hostRgba[key] = parseColor(value)
		} catch {
			// Ignore non-colour attributes
		}
	}
	const scheme = paint.scheme === "dark" ? "dark" : "light"
	const evaluated = derivedRunePalette.evaluateAll(hostRgba, scheme)
	const out: Record<string, string> = {}
	for (const [key, hex] of Object.entries(evaluated)) {
		out[key] = normalizeRuneColor(hex)
	}
	return out
}
