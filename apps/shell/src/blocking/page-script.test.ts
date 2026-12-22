import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { parseFilterList } from "./filters.ts"
import { blockingScripts } from "./page-script.ts"

const cssFor = (isolated: string, hostname: string, vendor = "Google Inc.") => {
	const document = { adoptedStyleSheets: [] as Array<{ text: string }> }
	runInNewContext(isolated, {
		document,
		window: {},
		location: { hostname },
		navigator: { vendor },
		EventTarget: class {
			addEventListener() {}
		},
		CSSStyleSheet: class {
			text = ""
			replaceSync(css: string) {
				this.text = css
			}
		},
	})
	return document.adoptedStyleSheets.flatMap((sheet) => sheet.text.split("\n"))
}

describe("blockingScripts", () => {
	it("emits individual CSS rules rather than :is() chunks so RuleSet bucketing stays O(1)", () => {
		const list = parseFilterList(
			["##.ad-banner", "###sponsored-box", '##a[href*="ads.example"]', "news.example##.site-ad"].join(
				"\n",
			),
		)
		const { isolated } = blockingScripts(list)
		expect(isolated).toContain("{display:none!important}")

		expect(cssFor(isolated, "news.example")).toEqual([
			".ad-banner{display:none!important}",
			"#sponsored-box{display:none!important}",
			'a[href*="ads.example"]{display:none!important}',
			".site-ad{display:none!important}",
		])
	})

	it("keeps site exceptions and engine-specific rules when expanding generic selectors", () => {
		const { isolated } = blockingScripts(
			parseFilterList(
				[
					"##.ad",
					"##.banner",
					"example.com##.local",
					"news.example.com#@#.ad",
					"news.example.com#@#.local",
					"@@||blog.example.com^$generichide",
					"!#if env_chromium",
					"##.chromium",
					"!#else",
					"##.safari",
					"!#endif",
				].join("\n"),
			),
		)
		expect(cssFor(isolated, "news.example.com")).toEqual([
			".banner{display:none!important}",
			".chromium{display:none!important}",
		])
		expect(cssFor(isolated, "news.example.com", "Apple Computer, Inc.")).toEqual([
			".banner{display:none!important}",
			".safari{display:none!important}",
		])
		expect(cssFor(isolated, "blog.example.com")).toEqual([".local{display:none!important}"])
	})

	it("scans immediately, batches repeated edits and still catches ads during continuous changes", () => {
		const { isolated } = blockingScripts(
			parseFilterList("news.example#?#article:has-text(Sponsored):remove()"),
		)
		const timers: Array<() => void> = []
		let mutate = () => {}
		let scans = 0
		let removed = 0
		let textContent = "Post"
		runInNewContext(isolated, {
			document: {
				readyState: "complete",
				documentElement: {},
				querySelectorAll: () => {
					scans++
					return [{ textContent, remove: () => removed++ }]
				},
			},
			MutationObserver: class {
				constructor(callback: () => void) {
					mutate = callback
				}
				observe() {}
			},
			EventTarget: class {},
			window: {
				setTimeout: (callback: () => void, ms: number) => {
					expect(ms).toBe(50)
					timers.push(callback)
				},
			},
			location: { hostname: "news.example" },
			navigator: { vendor: "Google Inc." },
		})
		expect(scans).toBe(1)
		textContent = "Sponsored"
		for (let i = 0; i < 3; i++) {
			mutate()
			mutate()
			expect(scans).toBe(1)
			expect(timers).toHaveLength(1)
			timers.shift()?.()
		}
		expect(scans).toBe(2)
		expect(removed).toBe(1)
		textContent = "Post"
		mutate()
		timers.shift()?.()
		expect(scans).toBe(3)
		expect(removed).toBe(1)
		expect(timers).toHaveLength(0)
	})

	it("drops selectors with unclosed brackets, parens, quotes, or braces so they cannot swallow later rules", () => {
		const list = parseFilterList(
			[
				"##.keep-valid",
				'##div[data-ad="1"]',
				"##div[data-broken=1",
				"##div:not(.unclosed",
				'##a[title="unterminated]',
				"##.bad{color:red}",
				"##.bad-comment/*",
				"##.bad-escape\\",
				'##a[title="/*"]',
				"##.still-valid",
			].join("\n"),
		)
		const { isolated } = blockingScripts(list)
		expect(isolated).toContain(".keep-valid")
		expect(isolated).toContain('div[data-ad=\\"1\\"]')
		expect(isolated).toContain(".still-valid")
		expect(isolated).not.toContain("data-broken")
		expect(isolated).not.toContain("unclosed")
		expect(isolated).not.toContain("unterminated")
		expect(isolated).not.toContain("color:red")
		expect(isolated).not.toContain("bad-comment")
		expect(isolated).not.toContain("bad-escape")
		expect(isolated).toContain('a[title=\\"/*\\"]')
	})
})
