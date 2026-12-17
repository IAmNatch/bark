/**
 * CSS `color-mix()` of two opaque colours, for the web tokens that are mixed from the theme's accent
 * and have no native role to resolve them: `share` of `a` in `b`, as `color-mix(in <space>, a <share>, b)`.
 */
type Triple = readonly [number, number, number]

const channels = (hex: string): Triple => [
	Number.parseInt(hex.slice(1, 3), 16),
	Number.parseInt(hex.slice(3, 5), 16),
	Number.parseInt(hex.slice(5, 7), 16),
]
const hex = (rgb: Triple) =>
	"#" +
	rgb
		.map((channel) =>
			Math.round(Math.min(255, Math.max(0, channel)))
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")
const lerp = (a: Triple, b: Triple, share: number): Triple => [
	b[0] + (a[0] - b[0]) * share,
	b[1] + (a[1] - b[1]) * share,
	b[2] + (a[2] - b[2]) * share,
]

export const mixSrgb = (a: string, share: number, b: string) => hex(lerp(channels(a), channels(b), share))

const linear = (channel: number) => {
	const c = channel / 255
	return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const encoded = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

// Björn Ottosson's matrices, as CSS Color 4 gives them.
const oklab = (rgb: Triple): Triple => {
	const [r, g, b] = [linear(rgb[0]), linear(rgb[1]), linear(rgb[2])]
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	]
}
const rgb = ([L, a, b]: Triple): Triple => {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
	return [
		encoded(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		encoded(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		encoded(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
	]
}

export const mixOklab = (a: string, share: number, b: string) =>
	hex(rgb(lerp(oklab(channels(a)), oklab(channels(b)), share)))
