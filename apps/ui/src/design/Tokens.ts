import {
	alpha,
	createTheme,
	defineTokens,
	mix,
	type AnyTheme,
	type ShadowLayer,
} from "@mapletechlabs/tessera/style"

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

const sh = (
	x: number,
	y: number,
	blur: number,
	color: `#${string}`,
	spread?: number,
	inset?: boolean,
): ShadowLayer<`#${string}`> => ({ x, y, blur, color, spread, inset })

// ---------------------------------------------------------------------------
// Tokens & Host Channels (Unified Tessera v4 `defineTokens(...).extend(...)`)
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
		"ink-text": { light: "#18181b", dark: "#fafafa", cssVar: "--text" },
		"ink-muted": { light: "#52525b", dark: "#a1a1aa", cssVar: "--muted" },
		"ink-accent": { light: "#c2542d", dark: "#c2542d", cssVar: "--accent" },
		"ink-palette": { light: "#f6f4f0", dark: "#1e1d1c", cssVar: "--palette" },
		"ink-card": { light: "#ffffffd6", dark: "#ffffff1c", cssVar: "--card" },
		"ink-key": { light: "#00000012", dark: "#ffffff1a", cssVar: "--key" },
		"ink-field": { light: "#ffffff75", dark: "#ffffff1a", cssVar: "--field" },
		"ink-hover": { light: "#ffffff61", dark: "#ffffff0f", cssVar: "--hover" },
		"ink-pressed": { light: "#ffffff8a", dark: "#ffffff17", cssVar: "--pressed" },
		"ink-line": { light: "#0000001f", dark: "#ffffff1f", cssVar: "--line" },
		// TopBar adaptive contrast channels
		"bar-text": { light: "#000000e0", dark: "#ffffff", cssVar: "--bar-text" },
		"bar-muted": { light: "#000000cc", dark: "#ffffffcc", cssVar: "--bar-muted" },
		"bar-accent": { light: "#000000e0", dark: "#ffffff", cssVar: "--bar-accent" },
		"bar-palette": { light: "#f6f4f0", dark: "#1e1d1c", cssVar: "--bar-palette" },
		"bar-card": { light: "#00000024", dark: "#ffffff24", cssVar: "--bar-card" },
		"bar-key": { light: "#00000012", dark: "#ffffff1a", cssVar: "--bar-key" },
		"bar-field": { light: "#ffffff75", dark: "#ffffff1a", cssVar: "--bar-field" },
		"bar-hover": { light: "#00000014", dark: "#ffffff14", cssVar: "--bar-hover" },
		"bar-pressed": { light: "#00000024", dark: "#ffffff24", cssVar: "--bar-pressed" },
		"bar-line": { light: "#0000001f", dark: "#ffffff1f", cssVar: "--bar-line" },
		// Shell & Site Popover channels
		"new-menu": { light: "#1d1c1f", dark: "#1d1c1f" },
		scrim: { light: "#00000033", dark: "#00000080", cssVar: "--palette-dim" },
		sheet: { light: "#ffffff", dark: "#262626", cssVar: "--site-surface-start" },
		"sheet-end": { light: "#f7f7f7", dark: "#1f1f1f", cssVar: "--site-surface-end" },
		tile: { light: "#0000000a", dark: "#ffffff0f", cssVar: "--site-tile" },
		"tile-hover": { light: "#00000014", dark: "#ffffff1a", cssVar: "--site-tile-hover" },
		well: { light: "#00000010", dark: "#ffffff14", cssVar: "--site-well" },
		"well-hover": { light: "#0000001a", dark: "#ffffff20", cssVar: "--site-well-hover" },
		raised: { light: "#ffffff", dark: "#333333", cssVar: "--site-button" },
		"raised-hover": { light: "#f5f5f5", dark: "#3d3d3d", cssVar: "--site-button-hover" },
		on: { light: "#18181b", dark: "#fafafa", cssVar: "--site-on" },
		"on-glyph": { light: "#ffffff", dark: "#18181b", cssVar: "--site-on-glyph" },
		blocked: { light: "#d92d20", dark: "#ff6b6b", cssVar: "--site-blocked" },
		rule: { light: "#00000014", dark: "#ffffff14", cssVar: "--site-arrow-line" },
		focus: { light: "#c2542d", dark: "#c2542d", cssVar: "--focus" },
		surface: { light: "#ffffff", dark: "#1c1c1e", cssVar: "--surface" },
		// Bark marks
		cedar: { light: "#c2542d", dark: "#c2542d", cssVar: "--cedar" },
		amber: { light: "#f2a541", dark: "#f2a541", cssVar: "--amber" },
		"cedar-deep": { light: "#78280a", dark: "#78280a", cssVar: "--cedar-deep" },
	},
	hostScheme: {
		"bar-scheme": { fallback: "light", cssVar: "--bar-scheme" },
	},
	font: {
		sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif',
		mono: '"SF Mono", ui-monospace, monospace',
	},
	weight: { regular: 400, strong: 500, semibold: 600, header: 650, bold: 700 },
	text: {
		body: { size: 13.5, lineHeight: 19 },
		caption: { size: 12, lineHeight: 16 },
		heading: { size: 22, lineHeight: 28, tracking: -0.55 },
		kbd: { size: 11, lineHeight: 16, numeric: true },
	},
	space: { xs: 4, sm: 8, md: 12, lg: 16 },
	radius: { sm: 6, md: 9, lg: 14, xl: 18, full: 9999 },
	duration: { fast: 150, shift: 230 },
	easing: { out: [0.23, 1, 0.32, 1], glide: [0.32, 0.72, 0, 1] },
	shadow: {
		card: {
			light: [sh(0, 1, 3, "#00000014")],
			dark: [sh(0, 1, 3, "#00000040")],
		},
		palette: {
			light: [sh(0, 12, 32, "#00000024")],
			dark: [sh(0, 16, 40, "#00000066")],
		},
		site: {
			light: [sh(0, 10, 28, "#00000024")],
			dark: [sh(0, 14, 34, "#00000066")],
		},
		key: {
			light: [sh(0, 1, 2, "#00000012")],
			dark: [sh(0, 1, 2, "#00000038")],
		},
		button: {
			light: [sh(0, 1, 2, "#00000014")],
			dark: [sh(0, 1, 2, "#00000040")],
		},
		bar: {
			light: [sh(0, 6, 18, "#0000001e")],
			dark: [sh(0, 8, 22, "#00000054")],
		},
		field: {
			light: [sh(0, 0, 1, "#00000014")],
			dark: [sh(0, 0, 1, "#00000033")],
		},
		page: {
			light: [sh(0, 2, 10, "#00000018")],
			dark: [sh(0, 2, 12, "#0000004d")],
		},
	},
	breakpoint: { regular: 700 },
	reducedMotion: "instant",
})
	.extend((t, p) => ({
		color: {
			fg: t.hostColor["ink-text"],
			muted: t.hostColor["ink-muted"],
			accent: t.hostColor["ink-accent"],
			bg: t.hostColor["ink-palette"],
			card: t.hostColor["ink-card"],
			key: t.hostColor["ink-key"],
			field: t.hostColor["ink-field"],
			hover: t.hostColor["ink-hover"],
			pressed: t.hostColor["ink-pressed"],
			line: t.hostColor["ink-line"],
			scrim: t.hostColor.scrim,
			sheet: t.hostColor.sheet,
			"sheet-end": t.hostColor["sheet-end"],
			tile: t.hostColor.tile,
			"tile-hover": t.hostColor["tile-hover"],
			well: t.hostColor.well,
			"well-hover": t.hostColor["well-hover"],
			raised: t.hostColor.raised,
			"raised-hover": t.hostColor["raised-hover"],
			on: t.hostColor.on,
			"on-glyph": t.hostColor["on-glyph"],
			blocked: t.hostColor.blocked,
			rule: t.hostColor.rule,
			focus: t.hostColor.focus,
			surface: t.hostColor.surface,
			cedar: t.hostColor.cedar,
			amber: t.hostColor.amber,
			"cedar-deep": t.hostColor["cedar-deep"],
			danger: p.danger,
			"danger-hover": p.dangerHover,
			"danger-text": { light: p.dangerTextLight, dark: p.dangerTextDark },
			"destructive-text": { light: p.destructiveLight, dark: p.destructiveDark },
			"success-text": { light: p.successLight, dark: p.successDark },
			"error-ring": p.errorRed,
			white: p.white,
			black: p.black,
		},
	}))
	.extend((t, p) => ({
		color: {
			// Derived tokens that transitively re-evaluate under any scoped theme (e.g. `topBarTheme`)
			"blocked-wash": alpha(t.color.blocked, 0.18),
			divider: alpha(t.color.fg, 0.09),
			"fg-4": alpha(t.color.fg, 0.04),
			"fg-5": alpha(t.color.fg, 0.05),
			"fg-7": alpha(t.color.fg, 0.07),
			"fg-11": alpha(t.color.fg, 0.11),
			"fg-20": alpha(t.color.fg, 0.2),
			"fg-90": alpha(t.color.fg, 0.9),
			"accent-row": mix(t.color.accent, t.color.bg, 0.84, { space: "srgb" }),
			"accent-ring": alpha(t.color.accent, 0.15),
			"accent-wash": alpha(t.color.accent, 0.18),
			"accent-completion": alpha(t.color.accent, 0.3),
			"settings-surface": {
				light: mix(t.color.bg, p.white, 0.6, { space: "srgb" }),
				dark: mix(t.color.bg, p.white, 0.05, { space: "srgb" }),
			},
			"settings-control": {
				light: mix(t.color.bg, p.white, 0.8, { space: "srgb" }),
				dark: "#ffffff1a",
			},
			"switch-track-off": { light: "#00000029", dark: "#ffffff2e" },
			"card-lit": { light: "#00000012", dark: "#ffffff1c" },
			"swatch-ring": { light: "#00000024", dark: "#ffffff2e" },
			"checkbox-ring": { light: alpha(t.color.fg, 0.25), dark: "#ffffff40" },
		},
		material: {
			floating: { kind: "glass", variant: "regular", fallback: t.color.sheet },
			elevated: { kind: "glass", variant: "regular", fallback: t.color.bg },
			menu: { kind: "glass", variant: "regular", fallback: t.hostColor["new-menu"] },
			preview: { kind: "glass", variant: "regular", fallback: "#1d1c1f" },
		},
	}))

// ---------------------------------------------------------------------------
// Scoped Bark Themes (`.theme(...)`)
// ---------------------------------------------------------------------------

const t = barkTokens

export const barkThemes = {
	/** TopBar adaptive contrast over a webpage's colour (`bar-*` + `bar-scheme`). */
	topBar: createTheme(t, {
		name: "topBar",
		colorScheme: t.hostScheme["bar-scheme"],
		color: {
			fg: t.hostColor["bar-text"],
			muted: t.hostColor["bar-muted"],
			accent: t.hostColor["bar-accent"],
			bg: t.hostColor["bar-palette"],
			card: t.hostColor["bar-card"],
			key: t.hostColor["bar-key"],
			field: t.hostColor["bar-field"],
			hover: t.hostColor["bar-hover"],
			pressed: t.hostColor["bar-pressed"],
			line: t.hostColor["bar-line"],
		},
	}),
	palette: createTheme(t, { name: "palette" }),
	formSheet: createTheme(t, { name: "formSheet" }),
	settings: createTheme(t, { name: "settings" }),
	switcher: createTheme(t, { name: "switcher" }),
	findBar: createTheme(t, { name: "findBar" }),
	promptPopover: createTheme(t, { name: "promptPopover" }),
	profileEditor: createTheme(t, { name: "profileEditor" }),
	downloads: createTheme(t, { name: "downloads" }),
	peek: createTheme(t, { name: "peek" }),
	littleArc: createTheme(t, { name: "littleArc" }),
	popovers: createTheme(t, { name: "popovers" }),
	macPopovers: createTheme(t, { name: "macPopovers" }),
	macSettings: createTheme(t, { name: "macSettings" }),
	cards: createTheme(t, { name: "cards" }),
} as const

export type BarkThemeName = keyof typeof barkThemes

const themesByName = new Map<string, AnyTheme>(Object.entries(barkThemes))
export const barkThemeByName = (name: string | undefined): AnyTheme | undefined =>
	name !== undefined ? themesByName.get(name) : undefined
