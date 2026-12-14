/**
 * The site surface, where popovers and menus are drawn (the shell roles in `rune/Styles.ts`), in Bark's
 * warm colours and turned to any other theme's.
 */
import { hexOfHsl, hslOfHex } from "@bark/protocol"

/** Bark's own site surface on a light window. */
const SITE_LIGHT = {
	scrim: "#2c1a1124",
	sheet: "#fff9f3f7",
	"sheet-end": "#fbeee3f7",
	tile: "#5c2c1412",
	"tile-hover": "#5c2c141f",
	well: "#5c2c141c",
	"well-hover": "#5c2c142b",
	raised: "#fffdfb",
	"raised-hover": "#ffffff",
	on: "#4a2a1b",
	"on-glyph": "#fff6ee",
	blocked: "#b3261e",
	rule: "#421e0c33",
	tip: "#3a2116",
	"tip-text": "#fff6ee",
	// The web's edges and shadows on the surface: `--site-edge`, `--site-rim`, `--site-button-*` and
	// `--site-shadow`'s three drops.
	edge: "#421e0c33",
	rim: "#ffffffd9",
	"raised-edge": "#421e0c26",
	"raised-sheen": "#ffffff",
	"raised-shadow": "#421e0c1a",
	"drop-near": "#28120814",
	"drop-mid": "#28120821",
	"drop-far": "#28120838",
	// `--palette-shadow`'s umber, which the palette's sheets cast in either scheme.
	shade: "#281208",
}
type SiteRole = keyof typeof SITE_LIGHT
/** Bark's own site surface on a dark window. */
const SITE_DARK = {
	scrim: "#00000057",
	sheet: "#42261cf7",
	"sheet-end": "#2f1a13f7",
	tile: "#ffece014",
	"tile-hover": "#ffece021",
	well: "#ffece01f",
	"well-hover": "#ffece030",
	raised: "#180b0794",
	"raised-hover": "#28150e9e",
	on: "#fbeadc",
	"on-glyph": "#4a2a1b",
	blocked: "#ff9c8f",
	rule: "#ffe2d03d",
	tip: "#fbeadc",
	"tip-text": "#3a2116",
	edge: "#00000080",
	rim: "#ffe2d033",
	"raised-edge": "#0000008c",
	"raised-sheen": "#ffece01c",
	"raised-shadow": "#00000052",
	"drop-near": "#00000047",
	"drop-mid": "#00000052",
	"drop-far": "#00000075",
	shade: "#281208",
} satisfies Record<SiteRole, string>

/** The site surface's colours for a light or a dark window, for a part that does not wear the theme. */
export const sitePaint = (light: boolean): Record<SiteRole, string> => (light ? SITE_LIGHT : SITE_DARK)

// Bark's own backdrop, whose hue and saturation the tables above were drawn in, exactly, so Bark's theme
// turns nothing.
const BARK_TINT = { light: hslOfHex("#efdccc"), dark: hslOfHex("#2d1e1a") } as const

/**
 * Any of Bark's warm colours in the theme's: turned round the wheel by as far as the theme's backdrop (its
 * colours' average) lies from Bark's, and as much more grey as the backdrop is, keeping its lightness and
 * alpha so every contrast stays. Bark's own theme gets its colours back as they are.
 */
export const siteTurn = (light: boolean, backdrop: string): ((color: string) => string) => {
	const own = light ? BARK_TINT.light : BARK_TINT.dark
	const theme = hslOfHex(backdrop)
	const turn = theme.h - own.h
	const grey = Math.min(1, theme.s / own.s)
	if (turn === 0 && grey === 1) return (color) => color
	return (color) => {
		const hsl = hslOfHex(color.slice(0, 7))
		return hexOfHsl({ h: (hsl.h + turn + 360) % 360, s: hsl.s * grey, l: hsl.l }) + color.slice(7)
	}
}

/** The site surface in the theme's colour (`siteTurn`). The refusal red keeps its hue. */
export const themedSitePaint = (light: boolean, backdrop: string): Record<SiteRole, string> => {
	const turned = siteTurn(light, backdrop)
	const table = sitePaint(light)
	const paint = { ...table }
	// SAFETY: both tables are typed with SiteRole's keys and no others, so their keys are SiteRoles.
	for (const role of Object.keys(table) as ReadonlyArray<SiteRole>)
		if (role !== "blocked") paint[role] = turned(table[role])
	return paint
}
