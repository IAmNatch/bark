/**
 * The intro's paper (`Intro.ts`), drawn in one WebGL canvas: the paper, the four fields of colour that
 * flood in from its corners and drift, and the grain over both, as Arc's intro had them.
 *
 * The grain is one speck for every pixel of the screen, so it is as fine on a Retina screen as on any
 * other and the same in WebKit (which draws the overlay in a hybrid build) as in Chromium. CSS could not
 * do that: a tile of noise is drawn at whatever size the engine rasterises it at, and WebKit made the old
 * tile's specks twice as big. The colours are mixed in OKLab and keep their chroma where fields meet, so
 * the paper does not go grey-brown between them.
 *
 * Without WebGL the canvas stays empty and the cover is plain paper (`.intro`'s own background).
 */
import { Scheme } from "@bark/protocol"
import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Match, Schema, Stream } from "effect"
import { Mesh, Program, Renderer, Triangle } from "ogl"
import { INTRO_BEATS } from "../introBeats.ts"
import { motionPreference } from "./motion.ts"
import { type Rgb, toOklab } from "../oklab.ts"

/**
 * How much colour is on the paper: none while only the cover shows, flooding in on the bloom's beat while
 * the dog is built, and all of it once the dog is settled (a skipped build, or the onboarding).
 */
const PaperBloom = Schema.Literals(["Hidden", "Blooming", "Full"])
type PaperBloom = typeof PaperBloom.Type

/** The paper and its four fields, from the top left corner round to the bottom left. */
interface Palette {
	readonly paper: string
	readonly fields: readonly [string, string, string, string]
}

/** The paper matches `--intro-paper` in `styles.css`, which shows before the first frame and without WebGL. */
const PALETTES = {
	Light: { paper: "#f6eee4", fields: ["#ffab73", "#f98aa4", "#ffd071", "#b3a1ff"] },
	Dark: { paper: "#161413", fields: ["#e2601c", "#d2387a", "#dba31c", "#5a44e6"] },
} satisfies Record<Scheme, Palette>

/** How strong the grain is, in sRGB, at its strongest. */
const GRAIN = 0.05
/**
 * A screen of about one pixel to the CSS pixel shows every speck at full size, and the same grain reads
 * twice as harsh there (as `--grain-scale` in `styles.css` says of the other grain).
 */
const LOW_DPI_GRAIN = 0.5
/**
 * Where the drift starts, in seconds: the fields' places at this time are the cover as it was designed,
 * and a still cover (motion reduced) stays there.
 */
const DRIFT_FROM = 12
/** How long the colour takes to flood in on the bloom's beat, and how small it starts as it grows out. */
const BLOOM_SECONDS = 1.7
const BLOOM_FROM_SCALE = 0.35
/** With motion reduced the colour fades in, as the mark does, without growing. */
const FADE_SECONDS = 0.4
/** The most pixels on a side the canvas draws at, which no screen's window reaches at 2x. */
const MAX_SIDE = 8192

const rgbOfHex = (hex: string): Rgb => {
	const n = Number.parseInt(hex.slice(1, 7), 16)
	return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** `cubic-bezier(x1, y1, x2, y2)` as a function of time, for the curves `styles.css` eases by. */
const cubicBezier = (x1: number, y1: number, x2: number, y2: number) => {
	const at = (t: number, a: number, b: number) =>
		3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t
	return (x: number) => {
		if (x <= 0) return 0
		if (x >= 1) return 1
		let lo = 0
		let hi = 1
		for (let i = 0; i < 24; i++) {
			const mid = (lo + hi) / 2
			if (at(mid, x1, x2) < x) lo = mid
			else hi = mid
		}
		return at((lo + hi) / 2, y1, y2)
	}
}

/** `--ease-out` in `styles.css`. */
const easeOut = cubicBezier(0.32, 0.72, 0, 1)

const vertex = /* glsl */ `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`

const fragment = /* glsl */ `
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uGrain;
uniform float uBloom;
uniform float uScale;
uniform vec3 uPaper;
uniform vec3 uField1;
uniform vec3 uField2;
uniform vec3 uField3;
uniform vec3 uField4;

vec3 linearToSrgb(vec3 c) {
	c = clamp(c, 0.0, 1.0);
	return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 fromOklab(vec3 c) {
	vec3 lms = mat3(1.0, 1.0, 1.0,
	                0.3963377774, -0.1055613458, -0.0894841775,
	                0.2158037573, -0.0638541728, -1.2914855480) * c;
	lms = lms * lms * lms;
	return mat3(4.0767416621, -1.2684380046, -0.0041960863,
	            -3.3077115913, 2.6097574011, -0.7034186147,
	            0.2309699292, -0.3413193965, 1.7076248734) * lms;
}

// One number per pixel of the screen: the grain stays put on the paper, as real grain does, and only the
// colour moves under it.
float hash(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}

// A soft field of colour from one corner, drifting slowly about it.
float field(vec2 uv, vec2 home, vec2 drift, float speed, float phase, float aspect) {
	vec2 at = home + drift * vec2(sin(uTime * speed + phase), cos(uTime * speed * 0.83 + phase * 1.7));
	vec2 d = (uv - at) * vec2(aspect, 1.0);
	return exp(-dot(d, d) * 1.55);
}

void main() {
	vec2 uv = gl_FragCoord.xy / uResolution;
	float aspect = uResolution.x / uResolution.y;
	// The colour grows out from the middle as it floods in.
	vec2 bloomUv = 0.5 + (uv - 0.5) / uScale;

	// The canvas's y runs up: the first field is the top left one.
	float w1 = field(bloomUv, vec2(0.0, 1.0), vec2(0.10, 0.07), 0.21, 0.0, aspect);
	float w2 = field(bloomUv, vec2(1.0, 1.0), vec2(0.09, 0.10), 0.17, 1.3, aspect);
	float w3 = field(bloomUv, vec2(1.0, 0.0), vec2(0.11, 0.07), 0.24, 2.1, aspect);
	float w4 = field(bloomUv, vec2(0.0, 0.0), vec2(0.08, 0.10), 0.19, 3.7, aspect);
	float total = max(w1 + w2 + w3 + w4, 1e-4);

	vec3 lab = (uField1 * w1 + uField2 * w2 + uField3 * w3 + uField4 * w4) / total;
	// Averaging hues across the wheel cancels their chroma: keep the fields' own, so the colour stays
	// vivid all the way between them.
	float chroma = (length(uField1.yz) * w1 + length(uField2.yz) * w2 + length(uField3.yz) * w3
		+ length(uField4.yz) * w4) / total;
	lab.yz *= chroma / max(length(lab.yz), 1e-4);

	float cover = (1.0 - exp(-total * 1.6)) * uBloom;
	vec3 color = mix(uPaper, lab, cover);
	// Light from above, as on the sidebar's backdrop.
	color.x += 0.035 * smoothstep(0.35, 1.1, uv.y) * uBloom;

	vec3 srgb = linearToSrgb(fromOklab(color));

	// Film grain: two numbers summed spread it softly about nothing, not as hard salt and pepper. It moves
	// lightness alone, and less in the shadows, so dark paper does not turn to static.
	vec2 px = floor(gl_FragCoord.xy);
	float grain = hash(px) + hash(px + 71.3) - 1.0;
	float luma = dot(srgb, vec3(0.299, 0.587, 0.114));
	srgb += grain * uGrain * (0.45 + 0.55 * smoothstep(0.0, 0.6, luma));
	// And a last trace of noise smooths away any banding in the gradient.
	srgb += (hash(px + 13.7) - 0.5) / 255.0;

	gl_FragColor = vec4(srgb, 1.0);
}
`

interface PaperLook {
	readonly scheme: Scheme
	readonly bloom: PaperBloom
}

/** The paper drawing into its canvas, until it is let go. */
interface Paper {
	readonly restyle: (look: PaperLook) => void
	readonly release: () => void
}

const makeRenderer = (canvas: HTMLCanvasElement) => {
	try {
		return new Renderer({
			canvas,
			alpha: false,
			depth: false,
			antialias: false,
			powerPreference: "low-power",
		})
	} catch {
		// ogl fails while it sets itself up when the canvas has no WebGL context to give.
		return null
	}
}

/** Draws the paper into `canvas`, which `styles.css` stretches over the whole cover, until released. */
const attachPaper = (canvas: HTMLCanvasElement, initial: PaperLook): Paper | null => {
	const reducedMotion = motionPreference()
	const renderer = makeRenderer(canvas)
	if (renderer === null) return null
	const gl = renderer.gl
	const lab = (hex: string) => [...toOklab(rgbOfHex(hex))]
	const uniforms = {
		uResolution: { value: [1, 1] },
		uTime: { value: DRIFT_FROM },
		uGrain: { value: GRAIN },
		uBloom: { value: 0 },
		uScale: { value: 1 },
		uPaper: { value: [0, 0, 0] },
		uField1: { value: [0, 0, 0] },
		uField2: { value: [0, 0, 0] },
		uField3: { value: [0, 0, 0] },
		uField4: { value: [0, 0, 0] },
	}
	const program = new Program(gl, { vertex, fragment, uniforms, depthTest: false, depthWrite: false })
	const mesh = new Mesh(gl, { geometry: new Triangle(gl), program })

	let look = initial
	/** When the colour started to flood in, by the frame clock, or null until it does. */
	let bloomStart: number | null = null
	const start = performance.now()
	let raf = 0

	const recolor = () => {
		const palette = PALETTES[look.scheme]
		uniforms.uPaper.value = lab(palette.paper)
		uniforms.uField1.value = lab(palette.fields[0])
		uniforms.uField2.value = lab(palette.fields[1])
		uniforms.uField3.value = lab(palette.fields[2])
		uniforms.uField4.value = lab(palette.fields[3])
	}

	/** How far the colour has flooded in at `now`, and whether it is still on its way. */
	const bloomAt = (
		now: number,
	): { readonly amount: number; readonly scale: number; readonly moving: boolean } =>
		Match.value(look.bloom).pipe(
			Match.when("Hidden", () => ({ amount: 0, scale: 1, moving: false })),
			Match.when("Full", () => ({ amount: 1, scale: 1, moving: false })),
			Match.when("Blooming", () => {
				const elapsed = (now - (bloomStart ?? now)) / 1000
				if (reducedMotion.matches) {
					const t = Math.min(1, Math.max(0, (elapsed - INTRO_BEATS.dot) / FADE_SECONDS))
					return { amount: easeOut(t), scale: 1, moving: t < 1 }
				}
				const t = Math.min(1, Math.max(0, (elapsed - INTRO_BEATS.bloom) / BLOOM_SECONDS))
				const eased = easeOut(t)
				return {
					amount: eased,
					scale: BLOOM_FROM_SCALE + (1 - BLOOM_FROM_SCALE) * eased,
					moving: t < 1,
				}
			}),
			Match.exhaustive,
		)

	const frame = (now: number) => {
		raf = 0
		// One canvas pixel to each pixel of the screen, so each speck of grain is exactly one.
		const dpr = window.devicePixelRatio || 1
		const width = Math.max(1, canvas.clientWidth)
		const height = Math.max(1, canvas.clientHeight)
		renderer.dpr = Math.min(dpr, MAX_SIDE / Math.max(width, height))
		if (
			renderer.width !== width ||
			renderer.height !== height ||
			canvas.width !== Math.round(width * renderer.dpr)
		) {
			renderer.setSize(width, height)
			// `setSize` pins the canvas's size in pixels: let `styles.css` keep it stretched over the cover.
			canvas.style.removeProperty("width")
			canvas.style.removeProperty("height")
		}
		uniforms.uResolution.value = [gl.canvas.width, gl.canvas.height]
		uniforms.uGrain.value = GRAIN * (dpr < 1.5 ? LOW_DPI_GRAIN : 1)
		const still = reducedMotion.matches
		uniforms.uTime.value = still ? DRIFT_FROM : DRIFT_FROM + (now - start) / 1000
		const bloom = bloomAt(now)
		uniforms.uBloom.value = bloom.amount
		uniforms.uScale.value = bloom.scale
		renderer.render({ scene: mesh })
		// The drift keeps it drawing; a still cover draws again only while its colour fades in.
		if (!still || bloom.moving) raf = requestAnimationFrame(frame)
	}
	const wake = () => {
		if (raf === 0) raf = requestAnimationFrame(frame)
	}
	const resized = new ResizeObserver(wake)
	resized.observe(canvas)
	reducedMotion.addEventListener("change", wake)

	const restyle = (next: PaperLook) => {
		if (next.bloom === "Blooming" && look.bloom !== "Blooming") bloomStart = performance.now()
		const recolored = next.scheme !== look.scheme
		look = next
		if (recolored) recolor()
		wake()
	}
	if (look.bloom === "Blooming") bloomStart = start
	recolor()
	wake()

	return {
		restyle,
		release: () => {
			cancelAnimationFrame(raf)
			resized.disconnect()
			reducedMotion.removeEventListener("change", wake)
			mesh.geometry.remove()
			program.remove()
			gl.getExtension("WEBGL_lose_context")?.loseContext()
		},
	}
}

/** Keeps the paper drawing in the canvas while the cover is up, following its scheme and its bloom. */
const DrawIntroPaper = Mount.makeStream(
	"DrawIntroPaper",
	{ args: { scheme: Scheme, bloom: PaperBloom } },
	(node: HTMLCanvasElement, initial, changes) =>
		Stream.callback<never>(
			Effect.fnUntraced(function* () {
				const paper = yield* Effect.acquireRelease(
					Effect.sync(() => attachPaper(node, initial)),
					(paper) => Effect.sync(() => paper?.release()),
				)
				if (paper === null) return
				yield* Stream.runForEach(changes, (look) => Effect.sync(() => paper.restyle(look))).pipe(
					Effect.forkScoped,
				)
			}),
		),
)

/** The paper as an element: a canvas over the whole cover, under the dog and the steps. */
export const IntroPaper = <M>(h: Html.H<M>, look: PaperLook) =>
	h.canvas.key("paper").class("intro-paper").attr("aria-hidden", "true").onMount(DrawIntroPaper(look))
