/**
 * Detects whether a Chromium page's own styles already draw a dark surface, so `bark-chromium` can clear
 * `Emulation.setAutoDarkModeOverride` instead of double-darkening it.
 *
 * Blink's auto dark mode skips a document only when it declares `color-scheme: dark`. Many dark sites —
 * notably Google Material Design 3 apps (Google Fonts, Colab, Workspace dark themes) — paint dark surfaces
 * without setting `color-scheme`, so Blink runs its paint-time filter on top of them and turns light tonal
 * buttons with dark text (`#a8c7fa` / `#062e6f`) into unreadable pale-on-pale. Because Blink's filter runs
 * at paint time and never alters `getComputedStyle`, this script reads the page's real author colors from
 * Bark's isolated world (`isolated-page.ts`), in the main frame alone, and reports changes on the `dark`
 * channel (`scripts.rs`).
 */

/** What the page tells Chromium's host, on the `dark` channel. */
type Post = (channel: "dark", payload: { readonly nativeDark: boolean }) => void

/**
 * `isolated-page.ts` installs this function by source at document start on Chromium. Keep it self-contained.
 */
const installDark = () => (post: Post) => {
	if (window.top !== window) return
	type RGBA = { readonly r: number; readonly g: number; readonly b: number; readonly a: number }
	const WHITE: RGBA = { r: 255, g: 255, b: 255, a: 1 }
	const DARK_CANVAS: RGBA = { r: 18, g: 18, b: 18, a: 1 }
	const MEDIA = new Set(["IMG", "VIDEO", "CANVAS", "SVG", "PICTURE", "IFRAME"])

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
	const srgbFromLinear = (y: number): number => {
		const c = clamp(y, 0, 1)
		const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
		return clamp(v * 255, 0, 255)
	}

	/** Parses computed CSS colors (`rgb`/`rgba`, `color(srgb ...)`, `oklch`/`oklab`, `lab`/`lch`). */
	const parseColor = (value: string | null | undefined): RGBA | null => {
		if (!value || value === "transparent" || value === "none") return null
		const rgb = value.match(
			/^rgba?\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)(?:[,/\s]+([\d.]+%?))?\s*\)$/i,
		)
		if (rgb) {
			return {
				r: clamp(parseChannel(rgb[1], 1), 0, 255),
				g: clamp(parseChannel(rgb[2], 1), 0, 255),
				b: clamp(parseChannel(rgb[3], 1), 0, 255),
				a: parseAlpha(rgb[4]),
			}
		}
		const srgb = value.match(
			/^color\(\s*srgb\s+([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+%?)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i,
		)
		if (srgb) {
			return {
				r: clamp(parseChannel(srgb[1], 255), 0, 255),
				g: clamp(parseChannel(srgb[2], 255), 0, 255),
				b: clamp(parseChannel(srgb[3], 255), 0, 255),
				a: parseAlpha(srgb[4]),
			}
		}
		const ok = value.match(/^ok(?:lch|lab)\(\s*([\d.]+%?)[^/)]*(?:\/\s*([\d.]+%?))?\s*\)$/i)
		if (ok && ok[1] !== undefined) {
			const rawL = ok[1]
			const n = Number.parseFloat(rawL)
			const l = clamp(rawL.endsWith("%") ? n / 100 : n, 0, 1)
			const gray = srgbFromLinear(l * l * l)
			return { r: gray, g: gray, b: gray, a: parseAlpha(ok[2]) }
		}
		const lab = value.match(/^(?:lab|lch)\(\s*([\d.]+%?)[^/)]*(?:\/\s*([\d.]+%?))?\s*\)$/i)
		if (lab && lab[1] !== undefined) {
			const n = Number.parseFloat(lab[1])
			const l = clamp(n / 100, 0, 1)
			const y = l > 0.08 ? Math.pow((l + 0.16) / 1.16, 3) : l / 9.033
			const gray = srgbFromLinear(y)
			return { r: gray, g: gray, b: gray, a: parseAlpha(lab[2]) }
		}
		return null
	}

	const linear = (channel: number) => {
		const v = channel / 255
		return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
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

	const prefersDark = () =>
		typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches

	const resolvesDarkScheme = (scheme: string, darkPreferred: boolean) => {
		const tokens = scheme.toLowerCase().split(/\s+/)
		if (!tokens.includes("dark")) return false
		return darkPreferred || !tokens.includes("light")
	}

	const metaColorScheme = () => {
		const metas = document.querySelectorAll?.('meta[name="color-scheme"]')
		if (!metas || metas.length === 0) return ""
		const last = metas[metas.length - 1]
		return last?.getAttribute("content") ?? ""
	}

	const samplePoint = (x: number, y: number, base: RGBA): RGBA => {
		const els = document.elementsFromPoint(x, y)
		let color = base
		for (let i = els.length - 1; i >= 0; i--) {
			const el = els[i]
			if (!el || MEDIA.has(el.tagName)) continue
			const bg = parseColor(getComputedStyle(el).backgroundColor)
			if (bg && bg.a > 0.01) color = over(bg, color)
		}
		return color
	}

	const detect = (): boolean | null => {
		const html = document.documentElement
		const body = document.body
		if (!html || !body || document.readyState === "loading" || document.hidden) return null

		const darkPreferred = prefersDark()
		// Chromium's auto dark mode always emulates `prefers-color-scheme: dark` first (`devtools.rs`).
		// When dark is not preferred, auto dark mode is inactive on this page, so skip expensive layout probes.
		if (!darkPreferred) return null
		const htmlStyle = getComputedStyle(html)
		const bodyStyle = getComputedStyle(body)
		const rawHtmlCS = htmlStyle.colorScheme || ""
		const effectiveHtmlCS = rawHtmlCS === "" || rawHtmlCS === "normal" ? metaColorScheme() : rawHtmlCS
		const htmlSchemeDark = resolvesDarkScheme(effectiveHtmlCS, darkPreferred)
		const bodySchemeDark = resolvesDarkScheme(bodyStyle.colorScheme || "", darkPreferred)
		const schemeDark = htmlSchemeDark || bodySchemeDark

		const base = htmlSchemeDark ? DARK_CANVAS : WHITE
		const htmlBg = parseColor(htmlStyle.backgroundColor)
		const bodyBg = parseColor(bodyStyle.backgroundColor)
		const rootExplicit = (htmlBg !== null && htmlBg.a > 0.5) || (bodyBg !== null && bodyBg.a > 0.5)
		let rootColor = base
		if (htmlBg && htmlBg.a > 0.01) rootColor = over(htmlBg, rootColor)
		if (bodyBg && bodyBg.a > 0.01) rootColor = over(bodyBg, rootColor)

		const rootLum = luminance(rootColor)
		const rootDark = rootExplicit && rootLum < 0.15
		const bodyText = parseColor(bodyStyle.color)
		const bodyTextLight = bodyText !== null && bodyText.a > 0.5 && luminance(bodyText) > 0.35

		const width = window.innerWidth
		const height = window.innerHeight
		if (width <= 0 || height <= 0 || typeof document.elementsFromPoint !== "function") {
			return rootDark || (!rootExplicit && htmlSchemeDark)
		}

		let darkSamples = 0
		for (const fx of [0.15, 0.5, 0.85]) {
			for (const fy of [0.2, 0.5, 0.8]) {
				if (luminance(samplePoint(width * fx, height * fy, base)) < 0.15) darkSamples++
			}
		}

		if (rootDark && darkSamples >= 4) return true
		if (darkSamples >= 7 && (!rootExplicit || bodyTextLight || schemeDark)) return true
		return false
	}

	const HEAD_TAGS = new Set(["STYLE", "LINK", "META"])
	let reported: boolean | undefined
	let timer: ReturnType<typeof setTimeout> | undefined
	let htmlObserved: Node | null = null
	let bodyObserved: Node | null = null
	let headObserved: Node | null = null

	const hasHeadThemeNode = (nodes: ArrayLike<Node> | undefined) => {
		if (!nodes) return false
		for (let i = 0; i < nodes.length; i++) {
			const tag = (nodes[i] as { readonly tagName?: unknown } | undefined)?.tagName
			if (typeof tag === "string" && HEAD_TAGS.has(tag.toUpperCase())) return true
		}
		return false
	}

	const relevantMutation = (records: ReadonlyArray<MutationRecord> | undefined) => {
		if (!Array.isArray(records)) return true
		for (let i = 0; i < records.length; i++) {
			const record = records[i]
			if (!record) continue
			if (record.type === "attributes") {
				const attr = record.attributeName
				if (attr && (attr.startsWith("aria-") || attr === "tabindex")) continue
				return true
			}
			if (record.type === "childList") {
				if (record.target === document.head) {
					if (hasHeadThemeNode(record.addedNodes) || hasHeadThemeNode(record.removedNodes))
						return true
					continue
				}
				if (record.target === document.body) {
					if (reported === undefined || document.readyState !== "complete") return true
					continue
				}
				return true
			}
		}
		return false
	}

	const check = () => {
		timer = undefined
		try {
			attachObservers()
			const nativeDark = detect()
			if (nativeDark === null || nativeDark === reported) return
			reported = nativeDark
			post("dark", { nativeDark })
		} catch {}
	}

	const schedule = (fast = false) => {
		if (document.hidden || timer !== undefined) return
		timer = setTimeout(check, fast || reported === undefined ? 32 : 300)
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
			observer.observe(document.documentElement, { attributes: true, childList: true })
		}
		if (document.body && document.body !== bodyObserved) {
			bodyObserved = document.body
			observer.observe(document.body, { attributes: true, childList: true })
		}
		if (document.head && document.head !== headObserved) {
			headObserved = document.head
			observer.observe(document.head, { childList: true })
		}
	}

	attachObservers()

	document.addEventListener("DOMContentLoaded", check)
	window.addEventListener("load", check)
	window.addEventListener("resize", () => schedule())
	document.addEventListener("visibilitychange", () => schedule(reported === undefined))
	if (typeof window.matchMedia === "function") {
		const media = window.matchMedia("(prefers-color-scheme: dark)")
		media.addEventListener?.("change", () => schedule(true))
	}

	if (document.readyState !== "loading") check()
}

/** The script as `isolated-page.ts` runs it, with `post` its own way of telling Chromium's host. */
export const darkPageScript = (post: string) => `(${installDark.toString()})()(${post})`
