/**
 * Themes, after Arc's space themes: the window's colour behind the sidebar and around the active tab. A
 * theme is one to three colours (one fills the window, more blend as a gradient), how strongly they show
 * against a plain neutral, film grain, and whether the sidebar draws light or dark on
 * them. Like Arc's, a theme is `Fixed` (the same in light and dark mode) or `Adaptive` (one look for each).
 * Arc's own themes import into this shape (`apps/shell/src/arc-themes.ts`).
 */
import { Match, Schema } from "effect"
import { ThemeShader } from "./shader.ts"

export const ThemeId = Schema.String.pipe(Schema.brand("ThemeId"))
export type ThemeId = typeof ThemeId.Type

/** A colour as lowercase `#rrggbb`. */
export const ThemeColor = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/))
export type ThemeColor = typeof ThemeColor.Type

const Fraction = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

/** The appearance the sidebar draws in on a backdrop: dark text on a `Light` one, light text on `Dark`. */
export const Scheme = Schema.Literals(["Light", "Dark"])
export type Scheme = typeof Scheme.Type

export const MAX_THEME_COLORS = 3

/**
 * How a backdrop lays its colours out: `Smooth`, a plain gradient, or a shape the window's own shader draws
 * (`backdrop.wgsl`) out of those same colours: pools that run together, folds of silk, curtains of
 * light, a sun, or an ordered dither. `Custom` is drawn by the theme's own (`shader.ts`).
 */
export const ThemeTexture = Schema.Literals(["Smooth", "Mesh", "Silk", "Aurora", "Halo", "Dither", "Custom"])
export type ThemeTexture = typeof ThemeTexture.Type

export const Backdrop = Schema.Struct({
	colors: Schema.Array(ThemeColor).check(Schema.isBetweenLength(1, MAX_THEME_COLORS)),
	/**
	 * How much of its colours the theme shows, as Arc's `intensityFactor`: from 0, the scheme's plain
	 * near-white or near-black, to 1, the colours as picked. The window is solid either way.
	 */
	intensity: Fraction,
	/** Film grain over the colours, from 0 (none) to 1. */
	grain: Fraction,
	scheme: Scheme,
	/** Left out for `Smooth`, as every theme saved before there were textures is. */
	texture: Schema.optionalKey(ThemeTexture),
	/** What `Custom` draws. Kept while another texture shows, so going back to it brings it back. */
	shader: Schema.optionalKey(ThemeShader),
})
export type Backdrop = typeof Backdrop.Type

export const ThemeLook = Schema.TaggedUnion({
	/** One backdrop whatever the system's appearance. */
	Fixed: { backdrop: Backdrop },
	/** A backdrop for the system's light mode and one for its dark mode. */
	Adaptive: { light: Backdrop, dark: Backdrop },
})
export type ThemeLook = typeof ThemeLook.Type

export const textureOf = (backdrop: Backdrop): ThemeTexture => backdrop.texture ?? "Smooth"

export const withTexture = ({ texture: _, ...plain }: Backdrop, texture: ThemeTexture): Backdrop =>
	texture === "Smooth" ? plain : { ...plain, texture }

/** Each version a look has. */
export const versionsOf = (look: ThemeLook): ReadonlyArray<Backdrop> =>
	ThemeLook.match(look, {
		Fixed: ({ backdrop }) => [backdrop],
		Adaptive: ({ light, dark }) => [light, dark],
	})

/** The look with each of its backdrops changed by `change`. */
export const mapLook = (look: ThemeLook, change: (backdrop: Backdrop) => Backdrop): ThemeLook =>
	ThemeLook.match(look, {
		Fixed: ({ backdrop }) => ThemeLook.cases.Fixed.make({ backdrop: change(backdrop) }),
		Adaptive: ({ light, dark }) =>
			ThemeLook.cases.Adaptive.make({ light: change(light), dark: change(dark) }),
	})

/** The backdrop drawn by `shader`. */
export const withShader = (backdrop: Backdrop, shader: string): Backdrop => ({
	...backdrop,
	texture: "Custom",
	shader,
})

/** Where a theme came from: Bark's own presets, one the user made, or a space's theme imported from Arc. */
export const ThemeOrigin = Schema.Literals(["Preset", "Custom", "Arc"])
export type ThemeOrigin = typeof ThemeOrigin.Type

export const Theme = Schema.Struct({
	id: ThemeId,
	name: Schema.String,
	origin: ThemeOrigin,
	look: ThemeLook,
})
export type Theme = typeof Theme.Type

/** The backdrop a theme shows while the system is in `appearance`. */
export const backdropOf = (theme: Theme, appearance: Scheme): Backdrop =>
	ThemeLook.match(theme.look, {
		Fixed: ({ backdrop }) => backdrop,
		Adaptive: ({ light, dark }) =>
			Match.value(appearance).pipe(
				Match.when("Light", () => light),
				Match.when("Dark", () => dark),
				Match.exhaustive,
			),
	})

const preset = (id: string, name: string, look: ThemeLook): Theme => ({
	id: ThemeId.make(id),
	name,
	origin: "Preset",
	look,
})

const backdrop = (colors: ReadonlyArray<ThemeColor>, scheme: Scheme, intensity = 1, grain = 0): Backdrop => ({
	colors,
	intensity,
	grain,
	scheme,
})

/** Adaptive: one backdrop for the system's light mode, another for its dark mode. */
const adaptive = (light: Backdrop, dark: Backdrop) => ThemeLook.cases.Adaptive.make({ light, dark })

/** Bark's own: oat and clay by day, dark cedar with a little grain by night. */
export const DEFAULT_THEME = preset(
	"bark",
	"Bark",
	adaptive(
		backdrop(["#f4e6d8", "#ead2bf"], "Light", 1, 0.2),
		backdrop(["#3b2620", "#1e1513"], "Dark", 1, 0.25),
	),
)

export const DEFAULT_THEME_ID = DEFAULT_THEME.id

const fixed = (colors: ReadonlyArray<ThemeColor>, scheme: Scheme, grain = 0.18) =>
	ThemeLook.cases.Fixed.make({ backdrop: backdrop(colors, scheme, 1, grain) })

const textured = (
	texture: ThemeTexture,
	colors: ReadonlyArray<ThemeColor>,
	scheme: Scheme,
	grain: number,
): Backdrop => withTexture(backdrop(colors, scheme, 1, grain), texture)

/** Editing a preset saves a copy. Keep the original adaptive themes and their profile order.
 * The fixed gradients let a space keep its light or dark appearance across system changes. */
export const PRESET_THEMES: ReadonlyArray<Theme> = [
	DEFAULT_THEME,
	preset(
		"graphite",
		"Graphite",
		adaptive(
			backdrop(["#ededef", "#e0e0e4"], "Light", 1, 0.15),
			backdrop(["#27272a", "#18181b"], "Dark", 1, 0.15),
		),
	),
	preset(
		"paper",
		"Paper",
		adaptive(
			backdrop(["#f4f0e8", "#e9e3d6"], "Light", 1, 0.4),
			backdrop(["#2b2824", "#1b1917"], "Dark", 1, 0.4),
		),
	),
	preset(
		"sky",
		"Sky",
		adaptive(backdrop(["#e1ecf8", "#cfdaf3"], "Light"), backdrop(["#1d2c46", "#12182b"], "Dark")),
	),
	preset(
		"ocean",
		"Ocean",
		adaptive(
			backdrop(["#d6ecec", "#cbdcef"], "Light"),
			backdrop(["#123538", "#121d33"], "Dark", 1, 0.15),
		),
	),
	preset(
		"moss",
		"Moss",
		adaptive(
			backdrop(["#e3ecd9", "#d0e1cc"], "Light", 1, 0.3),
			backdrop(["#24321f", "#131b15"], "Dark", 1, 0.3),
		),
	),
	preset(
		"rose",
		"Rose",
		adaptive(backdrop(["#f6e1e3", "#ecd2da"], "Light"), backdrop(["#3c202a", "#20131a"], "Dark")),
	),
	preset(
		"dusk",
		"Dusk",
		adaptive(backdrop(["#e8dff4", "#d9d5f1"], "Light"), backdrop(["#2b2046", "#16122a"], "Dark", 1, 0.2)),
	),
	preset(
		"sunset",
		"Sunset",
		adaptive(
			backdrop(["#f8e3d0", "#f2d3d8", "#e0d6f0"], "Light", 1, 0.15),
			backdrop(["#3f2620", "#351c2c", "#211b38"], "Dark", 1, 0.2),
		),
	),
	preset(
		"aurora",
		"Aurora",
		adaptive(
			backdrop(["#d8efe7", "#d5e3f3", "#e4daf2"], "Light"),
			backdrop(["#113a35", "#15234a", "#2a1a45"], "Dark", 1, 0.2),
		),
	),
	preset("honey", "Honey", fixed(["#fff1a8", "#ffcf82", "#ffb290"], "Light")),
	preset("poppy", "Poppy", fixed(["#ffcca8", "#ffabb7", "#eda4d9"], "Light")),
	preset("lilac", "Lilac", fixed(["#c2bcff", "#f6c2ee", "#ffdcad"], "Light")),
	preset("mint", "Mint", fixed(["#d5ffc0", "#82e6c6", "#80caef"], "Light")),
	preset("lagoon", "Lagoon", fixed(["#105450", "#0b3049", "#171931"], "Dark")),
	preset("midnight", "Midnight", fixed(["#34417c", "#212053", "#0b1024"], "Dark")),
	preset("orchid", "Orchid", fixed(["#472483", "#762863", "#34102c"], "Dark")),
	preset("ember", "Ember", fixed(["#7a311b", "#511931", "#25111f"], "Dark", 0.26)),
	preset(
		"afterglow",
		"Afterglow",
		adaptive(
			textured("Mesh", ["#ffb99a", "#ffa3cb", "#bfb0ff"], "Light", 0.6),
			textured("Mesh", ["#8e1f4e", "#4b1a8c", "#120a24"], "Dark", 0.6),
		),
	),
	preset(
		"sherbet",
		"Sherbet",
		ThemeLook.cases.Fixed.make({
			backdrop: textured("Mesh", ["#ffe08a", "#9fe0c8", "#9cc7ff"], "Light", 0.6),
		}),
	),
	preset(
		"satin",
		"Satin",
		adaptive(
			textured("Silk", ["#fff4ea", "#f3d6dc", "#cfc0e8"], "Light", 0.35),
			textured("Silk", ["#7d1f2c", "#4a1220", "#14080e"], "Dark", 0.45),
		),
	),
	preset(
		"borealis",
		"Borealis",
		adaptive(
			textured("Aurora", ["#f6fffb", "#bfeadd", "#b9c8f7"], "Light", 0.4),
			textured("Aurora", ["#0a5140", "#1b3f7c", "#0b0b20"], "Dark", 0.45),
		),
	),
	preset(
		"solstice",
		"Solstice",
		adaptive(
			textured("Halo", ["#ffd08a", "#ffb0a8", "#e9d4f5"], "Light", 0.6),
			textured("Halo", ["#8a2a10", "#5a1636", "#140a1c"], "Dark", 0.5),
		),
	),
	preset(
		"arcade",
		"Arcade",
		adaptive(
			textured("Dither", ["#d9f2b8", "#a9dcc0", "#9cc7ea"], "Light", 0.2),
			textured("Dither", ["#5b2a9c", "#1c2f7a", "#0a0d24"], "Dark", 0.2),
		),
	),
]

/**
 * The Private profile's theme: near-black in light and dark mode alike, so a private window is never
 * mistaken for another. It is not a preset: the theme pickers leave it out, and no other profile takes it.
 */
export const PRIVATE_THEME: Theme = {
	id: ThemeId.make("private"),
	name: "Private",
	origin: "Preset",
	look: ThemeLook.cases.Fixed.make({ backdrop: backdrop(["#25222b", "#131117"], "Dark", 1, 0.35) }),
}

export const PRIVATE_THEME_ID = PRIVATE_THEME.id

/** The themes a profile can be given, in the pickers: all but the Private profile's. */
export const pickableThemes = (themes: ReadonlyArray<Theme>): ReadonlyArray<Theme> =>
	themes.filter((theme) => theme.id !== PRIVATE_THEME_ID)

/**
 * How solid the window's backdrop is drawn, behind the sidebar and around the page: 1 is solid, and less
 * lets the desktop show through it. Pages themselves stay solid. Never so clear that the sidebar's text
 * loses what it sits on.
 */
export const MIN_WINDOW_OPACITY = 0.3

export const clampWindowOpacity = (opacity: number) =>
	Math.round(Math.min(1, Math.max(MIN_WINDOW_OPACITY, opacity)) * 100) / 100

/**
 * Whether the window can show what is behind it: `Live` now (macOS's blur, Windows 11's acrylic, a Linux
 * window made transparent at launch), `AfterRestart` on Linux, whose window is only made transparent as it
 * opens, or `Unsupported` (Windows before 11 22H2, which has no backdrop to draw behind it).
 */
export const WindowTranslucency = Schema.Literals(["Live", "AfterRestart", "Unsupported"])
export type WindowTranslucency = typeof WindowTranslucency.Type
