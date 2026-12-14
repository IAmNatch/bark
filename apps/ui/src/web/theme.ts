import { type Hsl, type ThemeColor, type Backdrop } from "@bark/protocol"
import { themeTokens, grainOpacity, averageColor, blendedColors, ringOf } from "../theme.ts"
import { luminanceOf } from "../contrast.ts"
import { isLight } from "../top-bar.ts"
import { themedSitePaint } from "../site-paint.ts"
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const css = ({ h, s, l }: Hsl, alpha = 1) =>
	`hsl(${h.toFixed(1)} ${(s * 100).toFixed(1)}% ${(l * 100).toFixed(1)}%${alpha < 1 ? ` / ${alpha.toFixed(3)}` : ""})`

/**
 * The window's fill, solid, in the blended colours: one colour is flat; two pool from opposite corners
 * over a diagonal between them, so the blend reads as a soft mesh rather than a band; three blend from
 * the corners into the middle one, as Arc's gradients do.
 */
export const backdropFill = (backdrop: Backdrop): string => fillOf(blendedColors(backdrop))

const fillOf = ([first, second, third]: ReadonlyArray<ThemeColor>): string => {
	if (second === undefined) return `linear-gradient(${first}, ${first})`
	if (third === undefined)
		return [
			`radial-gradient(140% 90% at 0% 0%, ${first}, transparent 70%)`,
			`radial-gradient(140% 90% at 100% 100%, ${second}, transparent 70%)`,
			`linear-gradient(155deg, ${first}, ${second})`,
		].join(", ")
	return [
		`radial-gradient(130% 80% at 0% 0%, ${first}, transparent 75%)`,
		`radial-gradient(130% 80% at 100% 100%, ${third}, transparent 75%)`,
		`linear-gradient(${second}, ${second})`,
	].join(", ")
}

/**
 * The CSS custom properties, `color-scheme` and the ink a backdrop sets on the element that takes it.
 * `color` and `--line` are set with the rest, not left to inherit: an inherited `color` was resolved
 * further up, against the system appearance and the default theme's `--text`, so a light theme on a dark
 * system would draw the dark scheme's pale ink on its pale surfaces.
 */
export const themeStyle = (backdrop: Backdrop): Record<string, string> => {
	const { colors, light, text, accent, palette } = themeTokens(backdrop)
	return {
		colorScheme: light ? "light" : "dark",
		"--backdrop": fillOf(colors),
		"--backdrop-solid": averageColor(colors),
		"--grain": grainOpacity(backdrop.grain).toFixed(3),
		color: "var(--text)",
		"--text": css(text),
		"--text-muted": css(text, light ? 0.8 : 0.9),
		"--line": "color-mix(in srgb, var(--text) 12%, transparent)",
		"--accent": css(accent),
		"--focus": "var(--accent)",
		"--palette": css(palette),
		...siteStyle(light, averageColor(colors)),
	}
}

/** `--site-*`, the popovers' and menus' surface, in the theme's colour rather than Bark's. */
const siteStyle = (light: boolean, backdrop: ThemeColor): Record<string, string> => {
	const site = themedSitePaint(light, backdrop)
	return {
		"--site-surface-top": site.sheet,
		"--site-surface-bottom": site["sheet-end"],
		"--site-edge": site.edge,
		"--site-rim": site.rim,
		"--site-arrow-line": site.rule,
		"--site-shadow": [
			`0 1px 2px ${site["drop-near"]}`,
			`0 8px 22px ${site["drop-mid"]}`,
			`0 28px 64px ${site["drop-far"]}`,
		].join(", "),
		"--site-button": site.raised,
		"--site-button-hover": site["raised-hover"],
		"--site-button-edge": site["raised-edge"],
		"--site-button-sheen": site["raised-sheen"],
		"--site-button-shadow": site["raised-shadow"],
		"--site-tile": site.tile,
		"--site-tile-hover": site["tile-hover"],
		"--site-well": site.well,
		"--site-well-hover": site["well-hover"],
		"--site-on": site.on,
		"--site-on-glyph": site["on-glyph"],
		"--site-tip": site.tip,
		"--site-tip-text": site["tip-text"],
	}
}

/** The intensity wave's tile: one period, 36 by 22, its crests this far from the middle at full. */
const WAVE_HEIGHT = 8.5

/**
 * The intensity wave's tile as a CSS mask image: a period of a sine whose height follows the intensity,
 * from a straight line at none to `WAVE_HEIGHT` at full.
 */
export const waveMask = (intensity: number): string => {
	const a = WAVE_HEIGHT * clamp(intensity, 0, 1)
	const n = (value: number) => Number(value.toFixed(2))
	// Four quarter periods, each a cubic close to a sine's, from the middle up, down through it and back.
	const path = `M0 11C3 ${n(11 - a * 0.59)} 6 ${n(11 - a)} 9 ${n(11 - a)}S15 ${n(11 - a * 0.59)} 18 11s6 ${n(a)} 9 ${n(a)} 6 ${n(-a * 0.41)} 9 ${n(-a)}`
	const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 36 22' fill='none' stroke='black' stroke-width='2.6' stroke-linecap='round'><path d='${path}'/></svg>`
	return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

/** A Favorite's ring (`ringOf`) for each scheme the sidebar can draw in. */
export const tintStyle = (tint: ThemeColor) => ({
	"--tint-light": css(ringOf(tint, "Light")),
	"--tint-dark": css(ringOf(tint, "Dark")),
})

/**
 * The bar's colours on a page whose top edge is `color`: the edge's own, with text and hovers that read
 * on it. A page with none known keeps the bar's colours from the stylesheet.
 */
export const barStyle = (color: ThemeColor | null): Record<string, string> => {
	if (color === null) return {}
	const light = isLight(color)
	const ink = light ? "0 0 0" : "255 255 255"
	// Mid-tones need solid ink. Move their hover towards the paper so it preserves contrast.
	const luminance = luminanceOf(color)
	const extreme = light ? luminance > 0.62 : luminance < 0.045
	const wash = extreme ? ink : light ? "255 255 255" : "0 0 0"
	return {
		"--bar": color,
		"--bar-text": extreme ? `rgb(${ink} / 88%)` : `rgb(${ink})`,
		"--bar-muted": extreme ? `rgb(${ink} / 80%)` : `rgb(${ink})`,
		"--bar-hover": `rgb(${wash} / 8%)`,
		"--bar-pressed": `rgb(${wash} / 14%)`,
		"--accent": "var(--bar-text)",
		"--focus": "var(--bar-text)",
		"--card": "var(--bar-pressed)",
		"--bar-scheme": light ? "light" : "dark",
	}
}
