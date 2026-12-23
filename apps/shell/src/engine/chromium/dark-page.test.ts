import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { darkPageScript } from "./dark-page.ts"

interface FakeRect {
	readonly width: number
	readonly height: number
}

interface FakeElement {
	tagName: string
	id?: string
	scrollHeight?: number
	children?: Array<FakeElement>
	style: {
		backgroundColor: string
		backgroundImage?: string
		color: string
		colorScheme: string
		opacity?: string
		visibility?: string
	}
	shadowRoot?: {
		readonly elementsFromPoint: (x: number, y: number) => ReadonlyArray<FakeElement>
	} | null
	getBoundingClientRect?: () => FakeRect
}

interface PageOptions {
	readonly frame?: boolean
	readonly hidden?: boolean
	readonly readyState?: "loading" | "interactive" | "complete"
	readonly prefersDark?: boolean
	readonly metaColorScheme?: string
	readonly html?: Partial<FakeElement["style"]>
	readonly body?: Partial<FakeElement["style"]>
	readonly appRoot?: FakeElement
	readonly extraAtPoint?: (x: number, y: number) => ReadonlyArray<FakeElement>
	readonly width?: number
	readonly height?: number
	readonly scrollHeight?: number
}

const el = (
	tagName: string,
	style: Partial<FakeElement["style"]> = {},
	extra: Partial<Omit<FakeElement, "tagName" | "style">> = {},
): FakeElement => ({
	tagName,
	...extra,
	style: {
		backgroundColor: "rgba(0, 0, 0, 0)",
		color: "rgb(0, 0, 0)",
		colorScheme: "normal",
		...style,
	},
})

const page = (options: PageOptions = {}) => {
	const posts: Array<readonly [string, unknown]> = []
	const html = el("HTML", options.html, {
		scrollHeight: options.scrollHeight ?? options.height ?? 800,
	})
	const body = el("BODY", options.body, {
		children: options.appRoot ? [options.appRoot] : [],
	})
	const head = el("HEAD")
	let readyState = options.readyState ?? "complete"
	let hidden = options.hidden ?? false
	let prefersDark = options.prefersDark ?? true
	let metaColorScheme = options.metaColorScheme ?? ""
	let width = options.width ?? 1280
	let height = options.height ?? 800
	let extraAtPoint = options.extraAtPoint ?? (() => [])
	let hitTests = 0
	const observedTargets: Array<{ target: unknown; options: unknown }> = []

	type FakeEvent = { readonly persisted?: boolean }
	type Listener = (event?: FakeEvent) => void
	const winListeners = new Map<string, Array<Listener>>()
	const docListeners = new Map<string, Array<Listener>>()
	const mediaListeners: Array<Listener> = []
	const timers: Array<{ id: number; fn: () => void; delay: number }> = []
	const idleCallbacks: Array<{ id: number; fn: () => void }> = []
	const scheduledDelays: Array<number> = []
	let now = 0
	let nextTimer = 1
	let nextIdle = 1
	let onMutate: ((records?: ReadonlyArray<unknown>) => void) | undefined

	class FakeMutationObserver {
		constructor(callback: (records?: ReadonlyArray<unknown>) => void) {
			onMutate = callback
		}
		observe(target: unknown, opts: unknown) {
			observedTargets.push({ target, options: opts })
		}
		disconnect() {
			observedTargets.length = 0
		}
	}

	const document = {
		get readyState() {
			return readyState
		},
		get hidden() {
			return hidden
		},
		documentElement: html,
		body,
		head,
		addEventListener: (type: string, fn: Listener) =>
			docListeners.set(type, [...(docListeners.get(type) ?? []), fn]),
		getElementById: (id: string) => (options.appRoot?.id === id ? options.appRoot : null),
		querySelectorAll: (selector: string) =>
			selector === 'meta[name="color-scheme"]' && metaColorScheme !== ""
				? [{ getAttribute: (name: string) => (name === "content" ? metaColorScheme : null) }]
				: [],
		elementsFromPoint: (x: number, y: number) => {
			hitTests++
			return [...extraAtPoint(x, y), body, html]
		},
	}

	const scope = {
		performance: { now: () => now },
		get innerWidth() {
			return width
		},
		get innerHeight() {
			return height
		},
		document,
		MutationObserver: FakeMutationObserver,
		getComputedStyle: (target: FakeElement) => target.style,
		matchMedia: (query: string) => ({
			get matches() {
				return query === "(prefers-color-scheme: dark)" && prefersDark
			},
			addEventListener: (_type: string, fn: Listener) => mediaListeners.push(fn),
		}),
		addEventListener: (type: string, fn: Listener) =>
			winListeners.set(type, [...(winListeners.get(type) ?? []), fn]),
		setTimeout: (fn: () => void, delay = 0) => {
			const id = nextTimer++
			timers.push({ id, fn, delay })
			scheduledDelays.push(delay)
			return id
		},
		clearTimeout: (id: number) => {
			const index = timers.findIndex((t) => t.id === id)
			if (index >= 0) timers.splice(index, 1)
		},
		requestIdleCallback: (fn: () => void) => {
			const id = nextIdle++
			idleCallbacks.push({ id, fn })
			return id
		},
		cancelIdleCallback: (id: number) => {
			const index = idleCallbacks.findIndex((c) => c.id === id)
			if (index >= 0) idleCallbacks.splice(index, 1)
		},
		post: (channel: string, payload: unknown) => posts.push([channel, payload]),
		get window(): object {
			return scope
		},
		get top(): object {
			return options.frame ? {} : scope
		},
	}

	runInNewContext(darkPageScript("post"), scope)

	const flush = () => {
		while (timers.length > 0 || idleCallbacks.length > 0) {
			const next = timers.shift()
			if (next) {
				now += next.delay
				next.fn()
				continue
			}
			const idle = idleCallbacks.shift()
			idle?.fn()
		}
	}
	const fireDoc = (type: string, event?: FakeEvent) => {
		for (const fn of docListeners.get(type) ?? []) fn(event)
	}
	const fireWin = (type: string, event?: FakeEvent) => {
		for (const fn of winListeners.get(type) ?? []) fn(event)
	}

	return {
		posts,
		html,
		body,
		head,
		observedTargets,
		hitTests: () => hitTests,
		scheduledDelays,
		flush,
		fireDoc,
		fireWin,
		mutate: (records?: ReadonlyArray<unknown>, flushAfter = true) => {
			onMutate?.(records)
			if (flushAfter) flush()
		},
		setHidden: (next: boolean) => {
			hidden = next
			fireDoc("visibilitychange")
			flush()
		},
		setReadyState: (next: "loading" | "interactive" | "complete") => {
			readyState = next
		},
		setPrefersDark: (next: boolean) => {
			prefersDark = next
			for (const fn of mediaListeners) fn()
			flush()
		},
		setMetaColorScheme: (next: string) => {
			metaColorScheme = next
		},
		setViewport: (w: number, h: number) => {
			width = w
			height = h
			fireWin("resize")
			flush()
		},
		setExtraAtPoint: (fn: (x: number, y: number) => ReadonlyArray<FakeElement>) => {
			extraAtPoint = fn
		},
	}
}

describe("darkPageScript", () => {
	it("detects a dark page that omits color-scheme (Google Fonts / Colab pattern) with the fast path", () => {
		const p = page({
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		expect(p.posts).toEqual([["dark", { nativeDark: true }]])
		expect(p.hitTests()).toBe(2)
	})

	it("short-circuits with zero hit-tests when color-scheme resolves to dark without a light root override", () => {
		const cssScheme = page({
			html: { colorScheme: "dark" },
		})
		expect(cssScheme.posts).toEqual([["dark", { nativeDark: true }]])
		expect(cssScheme.hitTests()).toBe(0)

		const metaScheme = page({
			metaColorScheme: "light dark",
			body: { backgroundColor: "rgb(13, 17, 23)", color: "rgb(230, 237, 243)" },
		})
		expect(metaScheme.posts).toEqual([["dark", { nativeDark: true }]])
		expect(metaScheme.hitTests()).toBe(0)
	})

	it("detects a light page as not natively dark", () => {
		const p = page({
			body: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(32, 33, 36)" },
		})
		expect(p.posts).toEqual([["dark", { nativeDark: false }]])
		expect(p.hitTests()).toBe(5)
	})

	it("detects a dark SPA wrapper over transparent or white CSS-reset roots", () => {
		const wrapper = el("DIV", { backgroundColor: "rgb(12, 13, 16)", color: "rgb(230, 237, 243)" })
		const transparentRoot = page({
			extraAtPoint: () => [wrapper],
		})
		expect(transparentRoot.posts).toEqual([["dark", { nativeDark: true }]])

		const fallbackWhiteRoot = page({
			html: { colorScheme: "dark", backgroundColor: "rgb(255, 255, 255)" },
			body: { colorScheme: "dark", backgroundColor: "rgb(255, 255, 255)", color: "rgb(240, 240, 240)" },
			extraAtPoint: () => [wrapper],
		})
		expect(fallbackWhiteRoot.posts).toEqual([["dark", { nativeDark: true }]])

		// White CSS reset (`body { background: #fff; color: #000 }`) with a full-viewport dark SPA app shell.
		const resetWhiteApp = page({
			body: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(0, 0, 0)" },
			extraAtPoint: () => [wrapper],
			height: 800,
			scrollHeight: 800,
		})
		expect(resetWhiteApp.posts).toEqual([["dark", { nativeDark: true }]])
	})

	it("does not misclassify a light page with a large dark hero banner", () => {
		const hero = el("SECTION", { backgroundColor: "rgb(10, 10, 12)" })
		const { posts } = page({
			body: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(32, 33, 36)" },
			extraAtPoint: () => [hero],
		})
		expect(posts).toEqual([["dark", { nativeDark: false }]])

		// Even a 100vh dark hero with white text above a long light article stays light.
		const tallLightHero = el(
			"SECTION",
			{ backgroundColor: "rgb(10, 10, 12)", color: "rgb(255, 255, 255)" },
			{ getBoundingClientRect: () => ({ width: 1280, height: 800 }) },
		)
		const tallPage = page({
			body: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(32, 33, 36)" },
			extraAtPoint: () => [tallLightHero],
			height: 800,
			scrollHeight: 3500,
		})
		expect(tallPage.posts).toEqual([["dark", { nativeDark: false }]])
	})

	it("detects dark CSS gradient backgrounds and Shadow DOM surfaces", () => {
		const gradientPage = page({
			body: {
				backgroundColor: "rgba(0, 0, 0, 0)",
				backgroundImage: "linear-gradient(180deg, rgb(9, 9, 11) 0%, rgb(24, 24, 27) 100%)",
				color: "rgb(244, 244, 245)",
			},
		})
		expect(gradientPage.posts).toEqual([["dark", { nativeDark: true }]])

		const innerDark = el("DIV", { backgroundColor: "rgb(11, 20, 22)", color: "rgb(242, 244, 245)" })
		const host = el(
			"SHREDDIT-APP",
			{ backgroundColor: "rgba(0, 0, 0, 0)" },
			{ shadowRoot: { elementsFromPoint: () => [innerDark] } },
		)
		const shadowPage = page({
			extraAtPoint: () => [host],
		})
		expect(shadowPage.posts).toEqual([["dark", { nativeDark: true }]])
	})

	it("keeps a dark root dark despite bright cards, but detects a white wrapper over a dark body", () => {
		const whiteCard = el("DIV", { backgroundColor: "rgb(255, 255, 255)", color: "rgb(20, 20, 20)" })
		const dashboard = page({
			body: { backgroundColor: "rgb(18, 18, 20)", color: "rgb(220, 220, 220)" },
			extraAtPoint: (_x, y) => (y < 500 ? [whiteCard] : []),
		})
		expect(dashboard.posts).toEqual([["dark", { nativeDark: true }]])
		expect(dashboard.hitTests()).toBe(5)

		const fullWhiteApp = page({
			body: { backgroundColor: "rgb(18, 18, 20)", color: "rgb(220, 220, 220)" },
			extraAtPoint: () => [whiteCard],
		})
		expect(fullWhiteApp.posts).toEqual([["dark", { nativeDark: false }]])
	})

	it("avoids inverting full-viewport canvas apps without light chrome, while still darkening light-chrome canvas editors", () => {
		const canvas = el(
			"CANVAS",
			{ backgroundColor: "rgba(0, 0, 0, 0)" },
			{ getBoundingClientRect: () => ({ width: 1280, height: 800 }) },
		)
		const webglApp = page({
			extraAtPoint: () => [canvas],
		})
		expect(webglApp.posts).toEqual([["dark", { nativeDark: true }]])

		const lightEditor = page({
			body: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(32, 33, 36)" },
			extraAtPoint: () => [canvas],
		})
		expect(lightEditor.posts).toEqual([["dark", { nativeDark: false }]])
	})

	it("respects explicit html color-scheme: light overriding meta light dark", () => {
		const { posts } = page({
			metaColorScheme: "light dark",
			html: { colorScheme: "light", backgroundColor: "rgb(255, 255, 255)" },
			body: { colorScheme: "light", backgroundColor: "rgb(255, 255, 255)", color: "rgb(31, 35, 40)" },
		})
		expect(posts).toEqual([["dark", { nativeDark: false }]])
	})

	it("handles CSS Color 4 spaces including oklch, display-p3, xyz-d65, and color(srgb ...)", () => {
		const oklchPage = page({
			body: { backgroundColor: "oklch(0.18 0.01 260)", color: "oklch(0.92 0 0)" },
		})
		expect(oklchPage.posts).toEqual([["dark", { nativeDark: true }]])

		const srgbPage = page({
			body: { backgroundColor: "color(srgb 0.07 0.07 0.08)", color: "color(srgb 0.9 0.9 0.9)" },
		})
		expect(srgbPage.posts).toEqual([["dark", { nativeDark: true }]])

		const p3Page = page({
			body: {
				backgroundColor: "color(display-p3 0.05 0.05 0.06)",
				color: "color(display-p3 0.92 0.92 0.95)",
			},
		})
		expect(p3Page.posts).toEqual([["dark", { nativeDark: true }]])

		const xyzPage = page({
			body: {
				backgroundColor: "color(xyz-d65 0.02 0.02 0.02)",
				color: "color(xyz-d65 0.8 0.8 0.8)",
			},
		})
		expect(xyzPage.posts).toEqual([["dark", { nativeDark: true }]])
	})

	it("waits until DOMContentLoaded while the document is still loading", () => {
		const p = page({
			readyState: "loading",
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		expect(p.posts).toEqual([])
		p.setReadyState("interactive")
		p.fireDoc("DOMContentLoaded")
		expect(p.posts).toEqual([["dark", { nativeDark: true }]])
	})

	it("keeps a single timer through a burst of theme mutations", () => {
		const p = page()
		for (let i = 0; i < 60; i++) p.mutate(undefined, false)
		expect(p.scheduledDelays).toEqual([450])
		p.body.style.backgroundColor = "rgb(16, 16, 16)"
		p.flush()
		expect(p.posts.at(-1)).toEqual(["dark", { nativeDark: true }])
	})

	it("checks late styles at idle without forcing layout in the load handler", () => {
		const p = page()
		const initial = p.hitTests()
		p.body.style.backgroundColor = "rgb(16, 16, 16)"
		p.fireWin("load")
		expect(p.hitTests()).toBe(initial)
		p.flush()
		expect(p.posts.at(-1)).toEqual(["dark", { nativeDark: true }])
	})

	it("reports only when native darkness changes across dynamic theme toggles and BFCache restores", () => {
		const p = page({
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		expect(p.posts).toEqual([["dark", { nativeDark: true }]])
		// Unrelated mutation keeps the same result: nothing sent.
		p.mutate()
		expect(p.posts).toHaveLength(1)
		// User switches the site's own theme to Light.
		p.body.style.backgroundColor = "rgb(255, 255, 255)"
		p.body.style.color = "rgb(32, 33, 36)"
		p.mutate()
		expect(p.posts).toEqual([
			["dark", { nativeDark: true }],
			["dark", { nativeDark: false }],
		])
		// Back to dark via prefers-color-scheme change.
		p.body.style.backgroundColor = "rgb(19, 19, 20)"
		p.body.style.color = "rgb(227, 227, 227)"
		p.setPrefersDark(true)
		expect(p.posts).toEqual([
			["dark", { nativeDark: true }],
			["dark", { nativeDark: false }],
			["dark", { nativeDark: true }],
		])
		// BFCache restore re-reports current state to the host.
		p.fireWin("pageshow", { persisted: true })
		p.flush()
		expect(p.posts).toHaveLength(4)
		expect(p.posts[3]).toEqual(["dark", { nativeDark: true }])
	})

	it("falls back to root background in a zero-sized tab, re-checks on first real resize, then ignores further resizes", () => {
		const wrapper = el("DIV", { backgroundColor: "rgb(15, 15, 15)" })
		const p = page({
			width: 0,
			height: 0,
			extraAtPoint: () => [wrapper],
		})
		expect(p.posts).toEqual([["dark", { nativeDark: false }]])
		p.setViewport(1280, 800)
		expect(p.posts).toEqual([
			["dark", { nativeDark: false }],
			["dark", { nativeDark: true }],
		])
		const afterFirstResize = p.hitTests()
		p.setViewport(1024, 768)
		p.setViewport(900, 700)
		expect(p.hitTests()).toBe(afterFirstResize)
	})

	it("does nothing inside an iframe", () => {
		const { posts } = page({
			frame: true,
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		expect(posts).toEqual([])
	})

	it("skips layout probes when prefers-color-scheme is light, tab is hidden, or switching back to an already-detected tab", () => {
		const light = page({
			prefersDark: false,
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		light.mutate()
		light.setViewport(800, 600)
		expect(light.observedTargets).toHaveLength(0)
		expect(light.scheduledDelays).toEqual([])
		expect(light.hitTests()).toBe(0)
		expect(light.posts).toEqual([])
		light.setPrefersDark(true)
		expect(light.posts).toEqual([["dark", { nativeDark: true }]])
		expect(light.hitTests()).toBe(2)

		expect(light.observedTargets.length).toBeGreaterThan(0)
		light.mutate(undefined, false)
		light.setPrefersDark(false)
		expect(light.observedTargets).toHaveLength(0)
		expect(light.hitTests()).toBe(2)
		light.setPrefersDark(true)
		expect(light.observedTargets.length).toBeGreaterThan(0)

		// Switching tabs back and forth without mutations does zero probes.
		const afterDetect = light.hitTests()
		light.setHidden(true)
		light.setHidden(false)
		expect(light.hitTests()).toBe(afterDetect)

		// Background tab defers until visible, and records mutations that occurred while hidden.
		const bg = page({
			hidden: true,
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		expect(bg.hitTests()).toBe(0)
		bg.mutate()
		expect(bg.hitTests()).toBe(0)
		bg.setHidden(false)
		expect(bg.posts).toEqual([["dark", { nativeDark: true }]])
	})

	it("ignores noisy post-load mutations, observes #root SPA hydration, and debounces theme checks", () => {
		const appRoot = el("DIV", { backgroundColor: "rgba(0, 0, 0, 0)" }, { id: "root" })
		const p = page({
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
			appRoot,
		})
		expect(p.observedTargets.some((o) => o.target === appRoot)).toBe(true)
		const initial = p.hitTests()
		// Noisy DOM churn after load: <title>/<script> in <head>, portals in <body>, non-theme attributes.
		p.mutate([
			{ type: "childList", target: p.head, addedNodes: [{ tagName: "TITLE" }], removedNodes: [] },
			{ type: "childList", target: p.head, addedNodes: [{ tagName: "SCRIPT" }], removedNodes: [] },
			{ type: "childList", target: p.body, addedNodes: [{ tagName: "DIV" }], removedNodes: [] },
			{ type: "attributes", target: p.body, attributeName: "aria-hidden" },
			{ type: "attributes", target: p.html, attributeName: "tabindex" },
			{ type: "attributes", target: p.body, attributeName: "data-scroll" },
		])
		expect(p.hitTests()).toBe(initial)
		expect(p.scheduledDelays).toEqual([])

		// A real theme toggle via class/style or stylesheet still re-checks with the trailing debounce.
		p.body.style.backgroundColor = "rgb(255, 255, 255)"
		p.body.style.color = "rgb(32, 33, 36)"
		p.mutate([{ type: "attributes", target: p.html, attributeName: "class" }])
		expect(p.scheduledDelays).toEqual([450])
		expect(p.posts).toEqual([
			["dark", { nativeDark: true }],
			["dark", { nativeDark: false }],
		])

		p.body.style.backgroundColor = "rgb(19, 19, 20)"
		p.body.style.color = "rgb(227, 227, 227)"
		p.mutate([
			{ type: "childList", target: p.head, addedNodes: [{ tagName: "STYLE" }], removedNodes: [] },
		])
		expect(p.posts.at(-1)).toEqual(["dark", { nativeDark: true }])
	})
})
