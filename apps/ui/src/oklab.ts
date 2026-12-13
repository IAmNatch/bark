/**
 * Colour in OKLab, where mixing two colours looks the way the eye expects instead of going muddy between
 * them. The agent's orb (`AgentOrb.ts`) and the intro's paper (`IntroPaper.ts`) mix their colours here.
 */

/** A colour as three numbers from 0 to 1: sRGB, or OKLab's lightness and its two axes of hue. */
export type Rgb = readonly [number, number, number]

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const toGamma = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)

export const toOklab = (rgb: Rgb): Rgb => {
	const [r, g, b] = [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])]
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	]
}

export const fromOklab = ([L, a, b]: Rgb): Rgb => {
	const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3)
	const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3)
	const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3)
	const gamma = (v: number) => clamp(toGamma(clamp(v, 0, 1)), 0, 1)
	return [
		gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
	]
}
