import {
	alpha,
	createStyleBuilder,
	defineTokens,
	hostColor,
	lit,
	mixSrgb,
	ref,
	same,
	shadowLayer,
	themed,
	type HostDeclarations,
} from "@mapletechlabs/tessera/style"

// ---------------------------------------------------------------------------
// Typed Bark Host Escape Hatches
// ---------------------------------------------------------------------------

export interface BarkHost extends HostDeclarations {
	readonly rune?: {
		readonly windowDrag?: "drag" | "none" | null
		readonly drag?: "drag" | "none" | null
		readonly vibrancy?: string | null
		readonly appearance?: "dark" | null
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
		"new-menu": { fallback: same(lit("#1d1c1f")) },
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
		"blocked-wash": same(alpha(ref("blocked"), 0.18)),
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
	material: {
		floating: { kind: "glass", variant: "regular", fallback: "sheet" },
		elevated: { kind: "glass", variant: "regular", fallback: "bg" },
		menu: { kind: "glass", variant: "regular", fallback: hostColor("new-menu") },
		preview: { kind: "glass", variant: "regular", fallback: lit("#1d1c1f") },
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

export const b = createStyleBuilder(barkTokens).withHost<BarkHost>()
