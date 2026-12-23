/**
 * The orb of an agent at work, as Bark for Mac plays it (`apps/ui/native/rune/Orb.swift`): a shader draws one
 * round of its motion once, as the frames of a single small image, and the browser's compositor plays them
 * over Rune's canvas. Rune says where each orb is after every frame it draws (`orb.rs`).
 */
import { element } from "./document.ts"

const FRAMES = 180
const COLUMNS = 15
const ROWS = FRAMES / COLUMNS
const RATE = 30
/** How much wider than the ball a frame is, for its glow. */
const ROOM = 1.75

const VERTEX = `#version 300 es
void main() {
	gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}`

/** The Mac's shader, in GLSL. Change it with the one in `Orb.swift`. */
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 accent;
uniform vec4 grid;
uniform vec2 room;
out vec4 result;
const float PI = 3.14159265359;

vec3 linear(vec3 c) {
	return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(0.04045))));
}
vec3 gamma(vec3 c) {
	return mix(1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
}
vec3 to_oklab(vec3 c) {
	vec3 lms = pow(max(mat3(0.4122214708, 0.2119034982, 0.0883024619,
		0.5363325363, 0.6806995451, 0.2817188376,
		0.0514459929, 0.1073969566, 0.6299787005) * c, 0.0), vec3(1.0 / 3.0));
	return mat3(0.2104542553, 1.9779984951, 0.0259040371,
		0.7936177850, -2.4285922050, 0.7827717662,
		-0.0040720468, 0.4505937099, -0.8086757660) * lms;
}
vec3 from_oklab(vec3 lab) {
	vec3 lms = mat3(1.0, 1.0, 1.0,
		0.3963377774, -0.1055613458, -0.0894841775,
		0.2158037573, -0.0638541728, -1.2914855480) * lab;
	lms = lms * lms * lms;
	return max(mat3(4.0767416621, -1.2684380046, -0.0041960863,
		-3.3077115913, 2.6097574011, -0.7034186147,
		0.2309699292, -0.3413193965, 1.7076147010) * lms, 0.0);
}
vec3 tone(vec3 lab, float turn, float lightness, float chroma) {
	vec2 way = vec2(cos(turn), sin(turn));
	vec2 ab = vec2(lab.y * way.x - lab.z * way.y, lab.y * way.y + lab.z * way.x) * chroma;
	return from_oklab(vec3(lightness, ab));
}
vec2 turned(vec2 p, float angle) {
	return vec2(p.x * cos(angle) - p.y * sin(angle), p.x * sin(angle) + p.y * cos(angle));
}

void main() {
	// Metal counts pixels from the top, WebGL from the bottom.
	vec2 at = vec2(gl_FragCoord.x, grid.y * grid.z - gl_FragCoord.y);
	vec2 place = floor(at / grid.z);
	vec2 p = ((at - place * grid.z) / grid.z * 2.0 - 1.0) * room.x;
	p.y = -p.y;
	float t = (place.y * grid.x + place.x) / grid.w * PI * 2.0;
	bool light = accent.w > 0.5;
	vec3 lab = to_oklab(linear(accent.rgb));
	float vivid = clamp(0.14 / max(length(lab.yz), 0.02), 1.0, 1.6);

	float r = length(p);
	float edge = 2.0 / room.y;
	float inside = 1.0 - smoothstep(1.0 - edge, 1.0 + edge * 0.35, r);
	float z = sqrt(max(1.0 - r * r, 0.0));

	vec2 q = turned(p * (0.85 + 0.6 * (1.0 - z)), t);
	q += 0.5 * vec2(sin(q.y * 1.7 + t), cos(q.x * 1.5 - t));
	q += 0.22 * vec2(sin(q.y * 2.6 - t * 2.0 + 1.7), cos(q.x * 2.4 + t * 2.0));
	float a = 0.5 + 0.5 * sin(q.x * 1.9 + q.y * 1.1 + t);
	float b = 0.5 + 0.5 * sin(q.y * 2.1 - q.x * 1.2 - t + 0.9);

	vec3 deep = tone(lab, -0.3, light ? 0.44 : 0.27, vivid * 0.9);
	vec3 body = tone(lab, 0.0, light ? 0.62 : 0.58, vivid * 1.15);
	vec3 warm = tone(lab, 0.55, light ? 0.72 : 0.74, vivid);
	vec3 cool = tone(lab, -0.6, light ? 0.74 : 0.78, vivid * 0.9);
	vec3 hot = tone(lab, 0.1, 0.96, 0.3);

	vec3 colour = mix(deep, body, smoothstep(0.15, 0.85, a));
	colour = mix(colour, warm, smoothstep(0.55, 1.05, a * 0.55 + b * 0.55));
	colour = mix(colour, cool, smoothstep(0.62, 1.0, b * (1.25 - a)) * 0.9);
	float apart = (a - b) * 4.5;
	float meet = exp(-apart * apart) * smoothstep(0.35, 0.9, a);
	colour += hot * meet * 0.42 * z;
	colour *= 0.62 + 0.5 * smoothstep(-1.0, 0.9, p.y + 0.35 * z);

	float angle = atan(p.y, p.x);
	float behind = fract((angle + t * 2.0) / (PI * 2.0));
	float run = pow(behind, 3.5) * (1.0 - smoothstep(0.8, 1.0, behind)) * 2.1;
	float rim = smoothstep(0.55, 1.0, r);
	colour += mix(warm, hot, 0.7) * rim * (0.2 + run);
	vec2 to = (p - vec2(-0.32, 0.46)) * vec2(1.0, 1.4);
	colour += exp(-dot(to, to) * 14.0) * 0.6;

	float breath = 0.5 + 0.5 * sin(t * 2.0);
	float beyond = max(r - 1.0, 0.0);
	float reach = 1.0 - smoothstep(0.0, room.x - 1.0, beyond);
	float glow = exp(-beyond * 4.5) * reach * ((light ? 0.24 : 0.40) + 0.16 * breath + 0.4 * run);
	vec3 halo = mix(body, warm, min(run, 1.0));

	vec3 shown = gamma(min(colour, 1.0));
	vec3 around = gamma(min(halo, 1.0));
	float cover = inside + glow * (1.0 - inside);
	float grain = fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453) / 255.0 - 0.5 / 255.0;
	result = vec4(clamp(shown * inside + around * glow * (1.0 - inside) + grain * cover, 0.0, cover), cover);
}`

function program(gl: WebGL2RenderingContext) {
	const made = gl.createProgram()
	for (const [type, source] of [
		[gl.VERTEX_SHADER, VERTEX],
		[gl.FRAGMENT_SHADER, FRAGMENT],
	] as const) {
		const shader = gl.createShader(type)
		if (!shader) return null
		gl.shaderSource(shader, source)
		gl.compileShader(shader)
		gl.attachShader(made, shader)
	}
	gl.linkProgram(made)
	return gl.getProgramParameter(made, gl.LINK_STATUS) ? made : null
}

/** Draws the films, or null where there is no WebGL 2. */
function studio() {
	const canvas = new OffscreenCanvas(1, 1)
	const gl = canvas.getContext("webgl2")
	const shader = gl && program(gl)
	if (!gl || !shader) return null
	gl.useProgram(shader)
	const at = (name: string) => gl.getUniformLocation(shader, name)
	return {
		/** The film for a ball `pixels` wide, as an image's address. */
		async film(accent: number, light: boolean, pixels: number) {
			const cell = Math.ceil(pixels * ROOM)
			canvas.width = cell * COLUMNS
			canvas.height = cell * ROWS
			gl.viewport(0, 0, canvas.width, canvas.height)
			const channel = (shift: number) => ((accent >> shift) & 255) / 255
			gl.uniform4f(at("accent"), channel(16), channel(8), channel(0), light ? 1 : 0)
			gl.uniform4f(at("grid"), COLUMNS, ROWS, cell, FRAMES)
			gl.uniform2f(at("room"), cell / pixels, pixels)
			gl.drawArrays(gl.TRIANGLES, 0, 3)
			return URL.createObjectURL(await canvas.convertToBlob())
		},
		close: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
	}
}

interface Orb {
	readonly clip: HTMLElement
	readonly ball: HTMLElement
	readonly film: HTMLElement
	line: string
	look: string
}

const box = (style: CSSStyleDeclaration, x: number, y: number, width: number, height: number) => {
	style.left = x + "px"
	style.top = y + "px"
	style.width = width + "px"
	style.height = height + "px"
}

export function orbLayer() {
	const layer = element("div", "orbs")
	const draws = studio()
	const orbs = new Map<string, Orb>()
	const films = new Map<string, string>()
	const still = matchMedia("(prefers-reduced-motion: reduce)")
	let drawing = false
	let closed = false

	const paint = () => {
		for (const { film, look } of orbs.values()) {
			const image = films.get(look)
			const background = image ? `url("${image}")` : ""
			if (image && film.style.backgroundImage !== background) film.style.backgroundImage = background
		}
	}
	/** Draws one missing film at a time: a theme's dial asks for many, of which only the last is wanted. */
	const draw = async () => {
		if (drawing || !draws) return
		drawing = true
		for (;;) {
			const look = Array.from(orbs.values(), (orb) => orb.look).find((each) => !films.has(each))
			if (look === undefined || closed) break
			const [accent, light, pixels] = look.split(" ")
			films.set(look, await draws.film(Number(accent), light === "true", Number(pixels)))
			paint()
			const wanted = new Set(Array.from(orbs.values(), (orb) => orb.look))
			for (const [old, image] of films) {
				if (wanted.has(old) && !closed) continue
				URL.revokeObjectURL(image)
				films.delete(old)
			}
		}
		drawing = false
	}
	const play = (film: HTMLElement) => {
		for (const running of film.getAnimations()) running.cancel()
		if (still.matches) return
		// Across a row of frames, and down a row each time. All orbs are at the same place in their round.
		const seconds = FRAMES / RATE
		for (const [property, steps, duration] of [
			["translate", COLUMNS, seconds / ROWS],
			["transform", ROWS, seconds],
		] as const) {
			const frames =
				property === "translate" ? ["0 0", "-100% 0"] : ["translateY(0)", "translateY(-100%)"]
			film.animate(
				{ [property]: frames },
				{ duration: duration * 1000, easing: `steps(${steps})`, iterations: Infinity },
			).startTime = 0
		}
	}
	const replay = () => {
		for (const { film } of orbs.values()) play(film)
	}
	still.addEventListener("change", replay)

	const add = (): Orb => {
		const [clip, ball, film] = [element("div", "orb"), element("div", ""), element("div", "")]
		ball.append(film)
		clip.append(ball)
		layer.append(clip)
		play(film)
		return { clip, ball, film, line: "", look: "" }
	}

	return {
		layer,
		/** Whether orbs are played here. Where they are not, Rune draws a ring of light in their place. */
		plays: draws !== null,
		/** Takes `orb <id> <ball> <cut> <alpha> <size> <accent> <light>`; a ball of no size has gone. */
		show(line: string) {
			const [, id = "", ...rest] = line.split(" ")
			const [x = 0, y = 0, w = 0, h = 0, cutX = 0, cutY = 0, cutW = 0, cutH = 0, alpha = 0, size = 0] =
				rest.map(Number)
			if (w <= 0 || h <= 0) {
				orbs.get(id)?.clip.remove()
				orbs.delete(id)
				return
			}
			const orb = orbs.get(id) ?? add()
			orbs.set(id, orb)
			if (orb.line === line) return
			orb.line = line
			box(orb.clip.style, cutX, cutY, cutW, cutH)
			// The film has a margin on every side, for the glow.
			const margin = (w * (ROOM - 1)) / 2
			box(orb.ball.style, x - margin - cutX, y - margin - cutY, w + margin * 2, h + margin * 2)
			orb.ball.style.opacity = String(alpha)
			orb.look = `${rest[10]} ${rest[11]} ${Math.round(size * devicePixelRatio)}`
			if (films.has(orb.look)) paint()
			else void draw()
		},
		close() {
			closed = true
			still.removeEventListener("change", replay)
			for (const image of films.values()) URL.revokeObjectURL(image)
			films.clear()
			draws?.close()
		},
	}
}
