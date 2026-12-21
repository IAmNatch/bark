/**
 * Detects whether a Chromium page's own styles already draw a dark surface, so `bark-chromium` only
 * applies `Emulation.setAutoDarkModeOverride` to genuinely light documents instead of double-darkening
 * dark pages.
 *
 * Blink's auto dark mode skips a document only when it declares `color-scheme: dark`. Many dark sites —
 * notably Google Material Design 3 apps (Google Fonts, Colab, Workspace dark themes), YouTube, Reddit,
 * gradient dark landing pages, Shadow DOM apps, and dark SPA shells — paint dark surfaces without setting
 * `color-scheme`, so Blink runs its paint-time filter on top of them and turns light tonal buttons with
 * dark text (`#a8c7fa` / `#062e6f`) into unreadable pale-on-pale. Because Blink's filter runs at paint
 * time and never alters `getComputedStyle`, this script reads the page's real author colors from Bark's
 * isolated world (`isolated-page.ts`), in the main frame alone, and reports changes on the `dark` channel
 * (`scripts.rs`).
 */

/** What the page tells Chromium's host, on the `dark` channel. */
type Post = (channel: "dark", payload: { readonly nativeDark: boolean }) => void

/**
 * `isolated-page.ts` installs this function by source at document start on Chromium. Keep it self-contained.
 */
const installDark = () => (post: Post) => {
	if (window.top !== window) return
	type RGBA = { readonly r: number; readonly g: number; readonly b: number; readonly a: number }
	type StyleLike = {
		readonly backgroundColor?: string
		readonly backgroundImage?: string
		readonly color?: string
		readonly colorScheme?: string
		readonly opacity?: string
		readonly visibility?: string
	}
	type ShadowHost = Element & {
		readonly shadowRoot?: {
			readonly elementsFromPoint?: (x: number, y: number) => ArrayLike<Element>
		} | null
	}
	const WHITE: RGBA = { r: 255, g: 255, b: 255, a: 1 }
	const DARK_CANVAS: RGBA = { r: 18, g: 18, b: 18, a: 1 }
	const DARK_BG_LUM = 0.18
	const LIGHT_BG_LUM = 0.45
	const LIGHT_TEXT_LUM = 0.35
	const SKIP_SURFACE = new Set(["IMG", "PICTURE", "SVG"])
	const CANVAS_LIKE = new Set(["CANVAS", "VIDEO", "IFRAME"])
	const HEAD_TAGS = new Set(["STYLE", "LINK", "META"])
	const THEME_ATTRS = [
		"class",
		"style",
		"dark",
		"theme",
		"color-scheme",
		"data-theme",
		"data-color-mode",
		"data-color-scheme",
		"data-mode",
		"data-dark",
		"data-bs-theme",
		"data-mantine-color-scheme",
		"data-joy-color-scheme",
		"data-appearance",
	]
	const THEME_ATTR_SET = new Set(THEME_ATTRS)
	const SAMPLE_POINTS: ReadonlyArray<readonly [number, number]> = [
		[0.5, 0.5],
		[0.15, 0.8],
		[0.15, 0.2],
		[0.85, 0.2],
		[0.85, 0.8],
	]

	const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
	const parseAlpha = (raw: string | undefined): number => {
		if (raw === undefined || raw === "") return 1
		const n = Number.parseFloat(raw)
		if (!Number.isFinite(n)) return 1
		return clamp(raw.endsWith("%") ? n / 100 : n, 0, 1)
	}
	const parseChannel = (raw: string | undefined, scale: number): number => {
		if (raw === undefined || raw === "") return 0
		const n = Number.parseFloat(raw)
		if (!Number.isFinite(n)) return 0
		return raw.endsWith("%") ? (n / 100) * 255 : n * scale
	}
	const parseUnit = (raw: string | undefined): number => {
		if (raw === undefined || raw === "") return 0
		const n = Number.parseFloat(raw)
		if (!Number.isFinite(n)) return 0
		return raw.endsWith("%") ? n / 100 : n
	}
	const linear = (channel: number) => {
		const v = clamp(channel / 255, 0, 1)
		return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
	}
	const srgbFromLinear = (y: number): number => {
		const c = clamp(y, 0, 1)
		const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
		return clamp(v * 255, 0, 255)
	}
	const luminance = (c: RGBA) => 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
	const over = (fg: RGBA, bg: RGBA): RGBA => {
		const a = fg.a
		return {
			r: fg.r * a + bg.r * (1 - a),
			g: fg.g * a + bg.g * (1 - a),
			b: fg.b * a + bg.b * (1 - a),
			a: 1,
		}
	}

	const N = "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?%?"
	const RE_RGB = new RegExp(`^rgba?\\(\\s*(${N})[,\\s]+(${N})[,\\s]+(${N})(?:[,/\\s]+(${N}))?\\s*\\)$`, "i")
	const RE_HSL = new RegExp(
		`^hsla?\\(\\s*(${N})(?:deg|rad|grad|turn)?[,\\s]+(${N})[,\\s]+(${N})(?:[,/\\s]+(${N}))?\\s*\\)$`,
		"i",
	)
	const RE_COLOR = new RegExp(
		`^color\\(\\s*([a-z0-9-]+)\\s+(${N})\\s+(${N})\\s+(${N})(?:\\s*/\\s*(${N}))?\\s*\\)$`,
		"i",
	)
	const RE_OK = new RegExp(`^ok(?:lch|lab)\\(\\s*(${N})[^/)]*(?:/\\s*(${N}))?\\s*\\)$`, "i")
	const RE_LAB = new RegExp(`^(?:lab|lch)\\(\\s*(${N})[^/)]*(?:/\\s*(${N}))?\\s*\\)$`, "i")
	const RE_GRAD_COLOR = /(?:rgba?|hsla?|ok(?:lch|lab)|lab|lch|color)\([^)]+\)/gi

	/** Parses computed CSS colors (`rgb`/`rgba`, `hsl`/`hsla`, `color(...)`, `oklch`/`oklab`, `lab`/`lch`). */
	const parseColor = (value: string | null | undefined): RGBA | null => {
		if (!value || value === "transparent" || value === "none") return null
		const rgb = value.match(RE_RGB)
		if (rgb) {
			return {
				r: clamp(parseChannel(rgb[1], 1), 0, 255),
				g: clamp(parseChannel(rgb[2], 1), 0, 255),
				b: clamp(parseChannel(rgb[3], 1), 0, 255),
				a: parseAlpha(rgb[4]),
			}
		}
		const colorFn = value.match(RE_COLOR)
		if (colorFn && colorFn[1] !== undefined) {
			const space = colorFn[1].toLowerCase()
			const c1 = parseUnit(colorFn[2])
			const c2 = parseUnit(colorFn[3])
			const c3 = parseUnit(colorFn[4])
			const a = parseAlpha(colorFn[5])
			if (space === "srgb-linear") {
				return { r: srgbFromLinear(c1), g: srgbFromLinear(c2), b: srgbFromLinear(c3), a }
			}
			if (space === "display-p3") {
				const pr = linear(c1 * 255)
				const pg = linear(c2 * 255)
				const pb = linear(c3 * 255)
				const y = 0.22897456 * pr + 0.69173852 * pg + 0.07928691 * pb
				const gray = srgbFromLinear(y)
				return { r: gray, g: gray, b: gray, a }
			}
			if (space === "xyz" || space === "xyz-d65" || space === "xyz-d50") {
				const gray = srgbFromLinear(c2)
				return { r: gray, g: gray, b: gray, a }
			}
			// srgb, a98-rgb, prophoto-rgb, rec2020
			return {
				r: clamp(c1 * 255, 0, 255),
				g: clamp(c2 * 255, 0, 255),
				b: clamp(c3 * 255, 0, 255),
				a,
			}
		}
		const ok = value.match(RE_OK)
		if (ok && ok[1] !== undefined) {
			const l = clamp(parseUnit(ok[1]), 0, 1)
			const gray = srgbFromLinear(l * l * l)
			return { r: gray, g: gray, b: gray, a: parseAlpha(ok[2]) }
		}
		const lab = value.match(RE_LAB)
		if (lab && lab[1] !== undefined) {
			const n = Number.parseFloat(lab[1])
			const l = clamp((Number.isFinite(n) ? n : 0) / 100, 0, 1)
			const y = l > 0.08 ? Math.pow((l + 0.16) / 1.16, 3) : l / 9.033
			const gray = srgbFromLinear(y)
			return { r: gray, g: gray, b: gray, a: parseAlpha(lab[2]) }
		}
		const hsl = value.match(RE_HSL)
		if (hsl && hsl[3] !== undefined) {
			const l = clamp(parseUnit(hsl[3]), 0, 1)
			const gray = clamp(l * 255, 0, 255)
			return { r: gray, g: gray, b: gray, a: parseAlpha(hsl[4]) }
		}
		return null
	}

	/** Estimates the painted color of a CSS gradient background by averaging its computed color stops. */
	const parseGradient = (bgImage: string | null | undefined): RGBA | null => {
		if (!bgImage || bgImage === "none" || !bgImage.includes("gradient(")) return null
		const matches = bgImage.match(RE_GRAD_COLOR)
		if (!matches || matches.length === 0) return null
		let r = 0
		let g = 0
		let b = 0
		let a = 0
		let count = 0
		for (let i = 0; i < matches.length; i++) {
			const parsed = parseColor(matches[i])
			if (!parsed) continue
			r += parsed.r
			g += parsed.g
			b += parsed.b
			a += parsed.a
			count++
		}
		if (count === 0 || a / count <= 0.01) return null
		return { r: r / count, g: g / count, b: b / count, a: a / count }
	}

	const parseElementBackground = (style: StyleLike | null | undefined): RGBA | null => {
		if (!style || style.visibility === "hidden") return null
		const rawOpacity = style.opacity
		const parsedOpacity =
			rawOpacity !== undefined && rawOpacity !== "" ? Number.parseFloat(rawOpacity) : 1
		const opacity = Number.isFinite(parsedOpacity) ? clamp(parsedOpacity, 0, 1) : 1
		if (opacity <= 0.01) return null
		const bg = parseColor(style.backgroundColor)
		let result: RGBA | null = bg && bg.a > 0.01 ? bg : null
		if (!result || result.a < 0.9) {
			const grad = parseGradient(style.backgroundImage)
			if (grad) result = result ? over(grad, result) : grad
		}
		if (!result) return null
		return opacity < 1 ? { r: result.r, g: result.g, b: result.b, a: result.a * opacity } : result
	}

	// A single live query also tells us when Chromium starts or stops emulating dark mode.
	const media = window.matchMedia?.("(prefers-color-scheme: dark)")
	let prefersDark = media?.matches

	const resolvesDarkScheme = (scheme: string) => scheme.toLowerCase().split(/\s+/).includes("dark")

	const metaColorScheme = () => {
		const metas = document.querySelectorAll?.('meta[name="color-scheme"]')
		if (!metas || metas.length === 0) return ""
		const last = metas[metas.length - 1]
		return last?.getAttribute("content") ?? ""
	}

	/** Collects elements at `(x, y)` in paint order (topmost first), piercing open Shadow DOM roots. */
	const elementsAt = (x: number, y: number): Array<Element> => {
		const out: Array<Element> = []
		const seen = new Set<Element>()
		const collect = (
			root: { readonly elementsFromPoint?: (px: number, py: number) => ArrayLike<Element> },
			depth: number,
		) => {
			if (typeof root.elementsFromPoint !== "function") return
			const els = root.elementsFromPoint(x, y)
			for (let i = 0; i < els.length; i++) {
				const el = els[i]
				if (!el || seen.has(el)) continue
				seen.add(el)
				const shadow = (el as ShadowHost).shadowRoot
				if (shadow && depth < 4) collect(shadow, depth + 1)
				out.push(el)
			}
		}
		collect(document, 0)
		return out
	}

	const samplePoint = (
		x: number,
		y: number,
		base: RGBA,
		width: number,
		height: number,
		scrollHeight: number,
		rootLight: boolean,
	) => {
		const els = elementsAt(x, y)
		let color = base
		let topStyle: StyleLike | null = null
		let topDarkEl: Element | null = null
		let explicitLight = false
		let mediaDominant = false
		for (let i = els.length - 1; i >= 0; i--) {
			const el = els[i]
			if (!el) continue
			const tag = el.tagName
			if (SKIP_SURFACE.has(tag)) continue
			if (CANVAS_LIKE.has(tag) && typeof el.getBoundingClientRect === "function") {
				const rect = el.getBoundingClientRect()
				if (rect.width >= width * 0.7 && rect.height >= height * 0.7) mediaDominant = true
			}
			const style = getComputedStyle(el) as StyleLike
			const bg = parseElementBackground(style)
			if (bg && bg.a > 0.01) {
				color = over(bg, color)
				topStyle = style
				const curLum = luminance(color)
				if (curLum < DARK_BG_LUM) {
					topDarkEl = el
					explicitLight = false
				} else if (curLum >= LIGHT_BG_LUM && bg.a > 0.5) {
					topDarkEl = null
					explicitLight = true
				}
			}
		}
		const lum = luminance(color)
		const fg = parseColor(topStyle?.color)
		const darkWithLightText =
			lum < DARK_BG_LUM && fg !== null && fg.a > 0.5 && luminance(fg) > LIGHT_TEXT_LUM
		let coversDocument = false
		if (lum < DARK_BG_LUM && topDarkEl !== null && rootLight) {
			if (scrollHeight > 0 && scrollHeight <= height * 1.4) {
				coversDocument = true
			} else if (scrollHeight > 0 && typeof topDarkEl.getBoundingClientRect === "function") {
				const rect = topDarkEl.getBoundingClientRect()
				coversDocument = rect.height >= scrollHeight * 0.6
			}
		}
		return { lum, explicitLight, darkWithLightText, coversDocument, mediaDominant }
	}

	let reported: boolean | undefined
	let sampledViewport = false
	let dirty = false
	let timer: ReturnType<typeof setTimeout> | undefined
	let timerFast = false
	let idleId: number | undefined
	let htmlObserved: Node | null = null
	let bodyObserved: Node | null = null
	let headObserved: Node | null = null
	let appRootObserved: Node | null = null
	let appRootWatchingMount = false

	const findAppRoot = (): Element | null => {
		const body = document.body
		if (!body) return null
		if (typeof document.getElementById === "function") {
			for (const id of ["root", "app", "__next", "___gatsby", "nuxt", "__nuxt"]) {
				const found = document.getElementById(id)
				if (found && found !== body) return found
			}
		}
		const children = body.children
		if (!children) return null
		for (let i = 0; i < children.length && i < 6; i++) {
			const child = children[i]
			if (!child) continue
			const tag = child.tagName
			if (tag !== "SCRIPT" && tag !== "STYLE" && tag !== "LINK" && tag !== "NOSCRIPT") return child
		}
		return null
	}

	const detect = (): boolean | null => {
		const html = document.documentElement
		const body = document.body
		if (!html || !body || document.readyState === "loading" || document.hidden) return null

		const htmlStyle = getComputedStyle(html) as StyleLike
		const bodyStyle = getComputedStyle(body) as StyleLike
		const rawHtmlCS = htmlStyle.colorScheme || ""
		const effectiveHtmlCS = rawHtmlCS === "" || rawHtmlCS === "normal" ? metaColorScheme() : rawHtmlCS
		const htmlSchemeDark = resolvesDarkScheme(effectiveHtmlCS)
		const bodySchemeDark = resolvesDarkScheme(bodyStyle.colorScheme || "")
		const schemeDark = htmlSchemeDark || bodySchemeDark

		const base = htmlSchemeDark ? DARK_CANVAS : WHITE
		const htmlBg = parseElementBackground(htmlStyle)
		const bodyBg = parseElementBackground(bodyStyle)
		const rootExplicit = (htmlBg !== null && htmlBg.a > 0.5) || (bodyBg !== null && bodyBg.a > 0.5)
		let rootColor = base
		if (htmlBg && htmlBg.a > 0.01) rootColor = over(htmlBg, rootColor)
		if (bodyBg && bodyBg.a > 0.01) rootColor = over(bodyBg, rootColor)

		const rootLum = luminance(rootColor)
		const rootDark = (rootExplicit || htmlSchemeDark) && rootLum < DARK_BG_LUM
		const rootLight = rootExplicit && rootLum >= LIGHT_BG_LUM
		const bodyText = parseColor(bodyStyle.color)
		const bodyTextLight = bodyText !== null && bodyText.a > 0.5 && luminance(bodyText) > LIGHT_TEXT_LUM

		// Fast path (0 hit-tests): the page explicitly declared `color-scheme: dark` (or `light dark`
		// resolving to dark) and did not override html/body with a light background.
		if (htmlSchemeDark && (!rootExplicit || rootLum < 0.25)) {
			sampledViewport = true
			return true
		}

		const width = window.innerWidth
		const height = window.innerHeight
		if (width <= 0 || height <= 0 || typeof document.elementsFromPoint !== "function") {
			sampledViewport = false
			return rootDark
		}
		sampledViewport = true

		const rawScrollHeight = (html as { readonly scrollHeight?: number }).scrollHeight
		const scrollHeight = typeof rawScrollHeight === "number" && rawScrollHeight > 0 ? rawScrollHeight : 0

		let darkSamples = 0
		let explicitLightSamples = 0
		let darkWithLightText = 0
		let coversDocSamples = 0
		let mediaDominantSamples = 0
		for (let i = 0; i < SAMPLE_POINTS.length; i++) {
			const pt = SAMPLE_POINTS[i]
			if (!pt) continue
			const sample = samplePoint(
				width * pt[0],
				height * pt[1],
				base,
				width,
				height,
				scrollHeight,
				rootLight,
			)
			if (sample.lum < DARK_BG_LUM) darkSamples++
			if (sample.explicitLight) explicitLightSamples++
			if (sample.darkWithLightText) darkWithLightText++
			if (sample.coversDocument) coversDocSamples++
			if (sample.mediaDominant) mediaDominantSamples++
			// Fast path (2 hit-tests): explicit dark root with light body text whose center and
			// lower-left are not covered by an opaque light wrapper.
			if (i === 1 && rootDark && bodyTextLight && explicitLightSamples === 0) return true
		}

		if (rootDark) return explicitLightSamples < 4
		if (darkSamples >= 4) {
			if (!rootExplicit || bodyTextLight || schemeDark) return true
			if (darkWithLightText >= 3 && coversDocSamples >= 3) return true
		}
		if (!rootLight && mediaDominantSamples >= 4) return true
		return false
	}

	const watchStylesheetLoads = (nodes: ArrayLike<Node> | undefined) => {
		if (!nodes) return false
		let relevant = false
		for (let i = 0; i < nodes.length; i++) {
			const node = nodes[i] as {
				readonly tagName?: unknown
				readonly addEventListener?: (type: string, fn: () => void, opts?: { once: boolean }) => void
			} | null
			const tag = node?.tagName
			if (typeof tag !== "string") continue
			const upper = tag.toUpperCase()
			if (!HEAD_TAGS.has(upper)) continue
			relevant = true
			if (upper === "LINK" && typeof node?.addEventListener === "function") {
				node.addEventListener("load", () => schedule(), { once: true })
			}
		}
		return relevant
	}

	const isThemeAttribute = (attr: string | null | undefined) => {
		if (!attr) return true
		if (THEME_ATTR_SET.has(attr)) return true
		if (attr.startsWith("aria-") || attr === "tabindex") return false
		const lower = attr.toLowerCase()
		return (
			lower.includes("theme") ||
			lower.includes("dark") ||
			lower.includes("scheme") ||
			lower.includes("mode")
		)
	}

	const relevantMutation = (records: ReadonlyArray<MutationRecord> | undefined) => {
		if (!Array.isArray(records)) return true
		for (let i = 0; i < records.length; i++) {
			const record = records[i]
			if (!record) continue
			if (record.type === "attributes") {
				if (isThemeAttribute(record.attributeName)) return true
				continue
			}
			if (record.type === "childList") {
				if (record.target === document.head) {
					const added = watchStylesheetLoads(record.addedNodes)
					const removed = watchStylesheetLoads(record.removedNodes)
					if (added || removed) return true
					continue
				}
				if (record.target === document.body || record.target === appRootObserved) {
					if (reported !== true) return true
					continue
				}
				return true
			}
		}
		return false
	}

	const cancelScheduled = () => {
		if (timer !== undefined) {
			clearTimeout(timer)
			timer = undefined
			timerFast = false
		}
		if (idleId !== undefined && typeof window.cancelIdleCallback === "function") {
			window.cancelIdleCallback(idleId)
			idleId = undefined
		}
	}

	const check = () => {
		cancelScheduled()
		if (!media?.matches) return
		if (document.hidden) {
			dirty = true
			return
		}
		dirty = false
		try {
			attachObservers()
			const nativeDark = detect()
			if (nativeDark === null) return
			if (nativeDark === reported) return
			reported = nativeDark
			post("dark", { nativeDark })
		} catch {}
	}

	const runWhenIdle = () => {
		timer = undefined
		timerFast = false
		if (document.hidden) {
			dirty = true
			return
		}
		if (typeof window.requestIdleCallback === "function") {
			idleId = window.requestIdleCallback(
				() => {
					idleId = undefined
					check()
				},
				{ timeout: 250 },
			)
		} else {
			check()
		}
	}

	// Move the deadline instead of cancelling and creating a timer on every mutation.
	const QUIET_MS = 450
	let quietAt = 0
	const afterChanges = () => {
		const remaining = quietAt - performance.now()
		if (remaining > 0) timer = setTimeout(afterChanges, Math.ceil(remaining))
		else runWhenIdle()
	}

	const schedule = (fast = false) => {
		if (!prefersDark || document.readyState === "loading") return
		if (document.hidden) {
			dirty = true
			return
		}
		const urgent = fast || reported === undefined
		if (urgent) {
			if (timer !== undefined && timerFast) return
			cancelScheduled()
			timerFast = true
			timer = setTimeout(check, 32)
			return
		}
		quietAt = performance.now() + QUIET_MS
		if (timer !== undefined) return
		cancelScheduled()
		timer = setTimeout(afterChanges, QUIET_MS)
	}

	const observer =
		typeof MutationObserver === "function"
			? new MutationObserver((records) => {
					if (relevantMutation(records)) schedule()
				})
			: undefined

	const attachObservers = () => {
		if (!observer) return
		if (document.documentElement && document.documentElement !== htmlObserved) {
			htmlObserved = document.documentElement
			observer.observe(document.documentElement, {
				attributes: true,
				attributeFilter: THEME_ATTRS,
				childList: true,
			})
		}
		if (document.body && document.body !== bodyObserved) {
			bodyObserved = document.body
			observer.observe(document.body, {
				attributes: true,
				attributeFilter: THEME_ATTRS,
				childList: true,
			})
		}
		if (document.head && document.head !== headObserved) {
			headObserved = document.head
			observer.observe(document.head, { childList: true })
		}
		const root = findAppRoot()
		if (root && (root !== appRootObserved || (!appRootWatchingMount && reported !== true))) {
			appRootObserved = root
			appRootWatchingMount = reported !== true
			observer.observe(root, {
				attributes: true,
				attributeFilter: THEME_ATTRS,
				childList: appRootWatchingMount,
			})
		}
	}

	// There is nothing to sample during parsing. Check the first usable document immediately,
	// then give late stylesheets one idle check after load.
	document.addEventListener("DOMContentLoaded", check)
	window.addEventListener("load", () => {
		if (reported === undefined || timer !== undefined) check()
		else if (media?.matches && idleId === undefined) runWhenIdle()
	})
	window.addEventListener("resize", () => {
		if (!sampledViewport && window.innerWidth > 0 && window.innerHeight > 0) schedule(true)
	})
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden && (reported === undefined || dirty)) schedule(reported === undefined)
	})
	window.addEventListener("pageshow", (event: PageTransitionEvent) => {
		if (event?.persisted) {
			prefersDark = media?.matches
			reported = undefined
			schedule(true)
		}
	})
	media?.addEventListener?.("change", () => {
		prefersDark = media.matches
		if (prefersDark) return schedule(true)
		cancelScheduled()
		observer?.disconnect()
		htmlObserved = bodyObserved = headObserved = appRootObserved = null
	})

	if (document.readyState !== "loading") check()
}

/** The script as `isolated-page.ts` runs it, with `post` its own way of telling Chromium's host. */
export const darkPageScript = (post: string) => `(${installDark.toString()})()(${post})`
