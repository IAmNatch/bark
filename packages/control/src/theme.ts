/**
 * Themes as an agent designs them: the fields `theme_save` and `theme_preview` share, and the theme they
 * make. An agent names only what it cares about; the rest is the theme's own, or a good start.
 */
import {
	type Backdrop,
	backdropFor,
	backdropOf,
	modeOf,
	type Scheme,
	SHADER_GUIDE,
	textureOf,
	Theme,
	ThemeColor,
	ThemeId,
	ThemeLook,
	ThemeMode,
	ThemeShader,
	ThemeTexture,
	withShader,
	withTexture,
	MAX_THEME_COLORS,
} from "@bark/protocol"
import { Match, Schema } from "effect"

const colors = Schema.Array(ThemeColor).check(Schema.isBetweenLength(1, MAX_THEME_COLORS))
const fraction = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
const field = <S extends Schema.Top>(schema: S, description: string) =>
	Schema.optionalKey(schema.annotate({ description }))

export const ThemeDesign = Schema.Struct({
	colors: field(
		colors,
		"One to three #rrggbb colors, blended in this order. Needed for a new theme. In a light theme keep them pale (lightness over 70%), in a dark one deep (under 34%)",
	),
	darkColors: field(colors, "Auto's colors in dark mode; left out, they are made from colors"),
	mode: field(ThemeMode, "Auto (default) follows the system, with a light and a dark version"),
	texture: field(ThemeTexture, "How the colors lie: Smooth is a plain gradient; Custom is the shader's"),
	shader: field(ThemeShader, SHADER_GUIDE),
	grain: field(fraction, "Film grain, default 0.4"),
	intensity: field(fraction, "How much of the colors shows against a plain neutral, default 1"),
})
export type ThemeDesign = typeof ThemeDesign.Type

/** One scheme's version of a designed theme, as `Desktop.texture` pictured it. */
export const ThemePicture = Schema.Struct({ scheme: Schema.String, image: Schema.Uint8ArrayFromBase64 })

export const ThemeList = Schema.Struct({
	/** The theme of the profile on screen. */
	wearing: ThemeId,
	themes: Schema.Array(Theme),
})
export type ThemeList = typeof ThemeList.Type

/** The longest name a theme is given. */
export const MAX_THEME_NAME = 60

/** What a new theme starts from, before its colours. */
const START = { intensity: 1, grain: 0.4 } as const

/** The look `design` makes, starting from `base`'s when it changes a theme; none for a new one with no colours. */
export const designedLook = (design: ThemeDesign, base: Theme | undefined): ThemeLook | undefined => {
	const mode = design.mode ?? (base === undefined ? "Auto" : modeOf(base))
	/** The version for `scheme` in the colours it is given, else those made for it from `from`'s. */
	const version = (scheme: Scheme): Backdrop | undefined => {
		const kept = base === undefined ? undefined : backdropOf(base, scheme)
		// A theme that is always dark is given its colours as `colors`, as one that is always light is.
		const own =
			scheme === "Light"
				? design.colors
				: (design.darkColors ?? (mode === "Dark" ? design.colors : undefined))
		const start =
			own !== undefined
				? { ...START, ...kept, scheme, colors: own }
				: design.colors !== undefined
					? backdropFor({ ...START, ...kept, scheme: "Light", colors: design.colors }, scheme)
					: kept && (kept.scheme === scheme ? kept : backdropFor(kept, scheme))
		if (start === undefined) return undefined
		const dialled = {
			...start,
			intensity: design.intensity ?? start.intensity,
			grain: design.grain ?? start.grain,
		}
		const drawn = design.shader === undefined ? dialled : withShader(dialled, design.shader)
		return design.texture === undefined ? drawn : withTexture(drawn, design.texture)
	}
	const fixed = (scheme: Scheme) => {
		const backdrop = version(scheme)
		return backdrop && ThemeLook.cases.Fixed.make({ backdrop })
	}
	return Match.value(mode).pipe(
		Match.when("Light", () => fixed("Light")),
		Match.when("Dark", () => fixed("Dark")),
		Match.when("Auto", () => {
			const [light, dark] = [version("Light"), version("Dark")]
			return light && dark && ThemeLook.cases.Adaptive.make({ light, dark })
		}),
		Match.exhaustive,
	)
}

/** Each version a look has. */
export const versionsOf = (look: ThemeLook): ReadonlyArray<Backdrop> =>
	ThemeLook.match(look, {
		Fixed: ({ backdrop }) => [backdrop],
		Adaptive: ({ light, dark }) => [light, dark],
	})

/** One line for a theme: `custom-1 "Dusk" · Custom · Auto · Silk · #ff8a5c #3b2a8c`. */
export const themeLine = (theme: Theme): string => {
	const backdrop = backdropOf(theme, "Light")
	return [
		`${theme.id} ${JSON.stringify(theme.name)}`,
		theme.origin,
		modeOf(theme),
		textureOf(backdrop),
		backdrop.colors.join(" "),
	].join(" · ")
}
