import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { darkPageScript } from "./dark-page.ts"

interface FakeElement {
	tagName: string
	style: {
		backgroundColor: string
		color: string
		colorScheme: string
	}
}

interface PageOptions {
	readonly frame?: boolean
	readonly hidden?: boolean
	readonly readyState?: "loading" | "interactive" | "complete"
	readonly prefersDark?: boolean
	readonly metaColorScheme?: string
	readonly html?: Partial<FakeElement["style"]>
	readonly body?: Partial<FakeElement["style"]>
	readonly extraAtPoint?: (x: number, y: number) => ReadonlyArray<FakeElement>
	readonly width?: number
	readonly height?: number
}

const el = (tagName: string, style: Partial<FakeElement["style"]> = {}): FakeElement => ({
	tagName,
	style: {
		backgroundColor: "rgba(0, 0, 0, 0)",
		color: "rgb(0, 0, 0)",
		colorScheme: "normal",
		...style,
	},
})

const page = (options: PageOptions = {}) => {
	const posts: Array<readonly [string, unknown]> = []
	const html = el("HTML", options.html)
	const body = el("BODY", options.body)
	const head = el("HEAD")
	let readyState = options.readyState ?? "complete"
	let hidden = options.hidden ?? false
	let prefersDark = options.prefersDark ?? true
	let metaColorScheme = options.metaColorScheme ?? ""
	let width = options.width ?? 1280
	let height = options.height ?? 800
	let extraAtPoint = options.extraAtPoint ?? (() => [])
	let hitTests = 0

	type Listener = () => void
	const winListeners = new Map<string, Array<Listener>>()
	const docListeners = new Map<string, Array<Listener>>()
	const mediaListeners: Array<Listener> = []
	const timers: Array<{ id: number; fn: () => void; delay: number }> = []
	const scheduledDelays: Array<number> = []
	let nextTimer = 1
	let onMutate: ((records?: ReadonlyArray<unknown>) => void) | undefined

	class FakeMutationObserver {
		constructor(callback: (records?: ReadonlyArray<unknown>) => void) {
			onMutate = callback
		}
		observe() {}
		disconnect() {}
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
			matches: query === "(prefers-color-scheme: dark)" ? prefersDark : false,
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
		while (timers.length > 0) {
			const next = timers.shift()
			next?.fn()
		}
	}
	const fireDoc = (type: string) => {
		for (const fn of docListeners.get(type) ?? []) fn()
	}
	const fireWin = (type: string) => {
		for (const fn of winListeners.get(type) ?? []) fn()
	}

	return {
		posts,
		html,
		body,
		head,
		hitTests: () => hitTests,
		scheduledDelays,
		flush,
		fireDoc,
		fireWin,
		mutate: (records?: ReadonlyArray<unknown>) => {
			onMutate?.(records)
			flush()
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
	it("detects a dark page that omits color-scheme (Google Fonts / Colab pattern)", () => {
		const { posts } = page({
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		expect(posts).toEqual([["dark", { nativeDark: true }]])
	})

	it("detects a light page as not natively dark", () => {
		const { posts } = page({
			body: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(32, 33, 36)" },
		})
		expect(posts).toEqual([["dark", { nativeDark: false }]])
	})

	it("detects a dark SPA wrapper when html/body are transparent or fallback white with light text", () => {
		const wrapper = el("DIV", { backgroundColor: "rgb(12, 13, 16)" })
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
	})

	it("does not misclassify a light page with a large dark hero banner", () => {
		const hero = el("SECTION", { backgroundColor: "rgb(10, 10, 12)" })
		const { posts } = page({
			body: { backgroundColor: "rgb(255, 255, 255)", color: "rgb(32, 33, 36)" },
			extraAtPoint: () => [hero],
		})
		expect(posts).toEqual([["dark", { nativeDark: false }]])
	})

	it("respects explicit html color-scheme: light overriding meta light dark", () => {
		const { posts } = page({
			metaColorScheme: "light dark",
			html: { colorScheme: "light", backgroundColor: "rgb(255, 255, 255)" },
			body: { colorScheme: "light", backgroundColor: "rgb(255, 255, 255)", color: "rgb(31, 35, 40)" },
		})
		expect(posts).toEqual([["dark", { nativeDark: false }]])
	})

	it("handles CSS Color 4 spaces such as oklch and color(srgb ...)", () => {
		const oklchPage = page({
			body: { backgroundColor: "oklch(0.18 0.01 260)", color: "oklch(0.92 0 0)" },
		})
		expect(oklchPage.posts).toEqual([["dark", { nativeDark: true }]])

		const srgbPage = page({
			body: { backgroundColor: "color(srgb 0.07 0.07 0.08)", color: "color(srgb 0.9 0.9 0.9)" },
		})
		expect(srgbPage.posts).toEqual([["dark", { nativeDark: true }]])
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

	it("reports only when native darkness changes across dynamic theme toggles", () => {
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
	})

	it("falls back to root background in a zero-sized background tab and re-checks on resize", () => {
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
	})

	it("does nothing inside an iframe", () => {
		const { posts } = page({
			frame: true,
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		expect(posts).toEqual([])
	})

	it("skips layout probes when prefers-color-scheme is light or the tab is hidden", () => {
		const light = page({
			prefersDark: false,
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		expect(light.hitTests()).toBe(0)
		expect(light.posts).toEqual([])
		light.setPrefersDark(true)
		expect(light.posts).toEqual([["dark", { nativeDark: true }]])
		expect(light.hitTests()).toBe(9)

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

	it("ignores noisy post-load mutations and throttles theme checks after the first report", () => {
		const p = page({
			body: { backgroundColor: "rgb(19, 19, 20)", color: "rgb(227, 227, 227)" },
		})
		const initial = p.hitTests()
		// Noisy DOM churn after load: <title>/<script> in <head>, portals in <body>, aria-* attributes.
		p.mutate([
			{ type: "childList", target: p.head, addedNodes: [{ tagName: "TITLE" }], removedNodes: [] },
			{ type: "childList", target: p.head, addedNodes: [{ tagName: "SCRIPT" }], removedNodes: [] },
			{ type: "childList", target: p.body, addedNodes: [{ tagName: "DIV" }], removedNodes: [] },
			{ type: "attributes", target: p.body, attributeName: "aria-hidden" },
			{ type: "attributes", target: p.html, attributeName: "tabindex" },
		])
		expect(p.hitTests()).toBe(initial)
		expect(p.scheduledDelays).toEqual([])

		// A real theme toggle via class/style or stylesheet still re-checks with the settled cooldown.
		p.body.style.backgroundColor = "rgb(255, 255, 255)"
		p.body.style.color = "rgb(32, 33, 36)"
		p.mutate([{ type: "attributes", target: p.html, attributeName: "class" }])
		expect(p.scheduledDelays).toEqual([300])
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
