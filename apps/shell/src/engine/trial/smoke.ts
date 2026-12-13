import { Effect, Schedule } from "effect"
import { Engine, type Page } from "@bark/engine"
import { EngineId, ShellCommand } from "@bark/protocol"
import { nativeIdOf } from "../portable/view.ts"
import type { NativeHost } from "../webkit/host.ts"
import { Browser } from "../../browser.ts"
import { verifyBrowser } from "../smoke.ts"

// Keep polling inside each smoke test's timeout. A script failure stops the test immediately.
const untilTrue = Effect.repeat({ schedule: Schedule.spaced(30), until: (value: unknown) => value === true })
const waitUntil = (ready: () => boolean) => Effect.sync(ready).pipe(untilTrue)

const overlayPage = Effect.gen(function* () {
	const browser = yield* Browser
	const overlay = browser.window.views().find((v) => v.page.url().includes("view=overlay"))?.page
	if (!overlay) return yield* Effect.die("Missing trial overlay")
	return overlay
})

const localPage = Effect.fn("Trial.localPage")(function* (expected: "WebKit" | "Chromium") {
	const browser = yield* Browser
	while (true) {
		const id = browser.activeTabId()
		const page = id && browser.contentsOf(id)
		if (page && !page.isLoading() && page.title().includes("Engine check")) {
			if (
				!page.url().endsWith("/test?one=1#fragment") ||
				(yield* page.run("document.querySelector('h1').textContent")) !== expected
			)
				return yield* Effect.die(
					"Expected " + expected + " at the original address, got " + page.title(),
				)
			console.log("Engine check identified", expected)
			return page
		}
		yield* Effect.sleep(30)
	}
})

const requestChromium = Effect.fn("Trial.requestChromium")(function* (
	checkInput?: (overlay: Page) => Effect.Effect<void, unknown>,
) {
	const browser = yield* Browser
	const overlay = yield* overlayPage
	browser.runUserAction("NewTab", "Ui")
	yield* overlay.run('!!document.querySelector(".palette-layer.open input")').pipe(untilTrue)
	if (checkInput) yield* checkInput(overlay)
	yield* overlay.run(`(() => {
		const input = document.querySelector(".palette-layer.open input")
		input.value="Chromium"
		return input.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText"}))
	})()`)
	yield* overlay
		.run(`Array.from(document.querySelectorAll(".palette-row")).some(row => {
		if (!row.innerText.includes("Open in Chromium")) return false
		row.click()
		return true
	})`)
		.pipe(untilTrue)
	console.log("Requested Chromium from the WebKit palette")
})

const requestWebKit = Effect.fn("Trial.requestWebKit")(function* (page: Page) {
	const browser = yield* Browser
	// A fresh profile may finish downloading the CDM after the normal startup deadline.
	const engine = yield* Engine
	if (engine.capabilities.widevine === "Pending") {
		console.log("Waiting for the first Widevine download")
		for (let i = 0; i < 60 && engine.capabilities.widevine === "Pending"; i++) yield* Effect.sleep(250)
		if (engine.capabilities.widevine !== "Pending") yield* page.loadAndWait(page.url())
	}
	if (engine.capabilities.widevine === "Ready") {
		const access = yield* page.run(`navigator.requestMediaKeySystemAccess("com.widevine.alpha", [{
			initDataTypes: ["cenc"], videoCapabilities: [{contentType: 'video/mp4; codecs="avc1.42E01E"'}]
		}]).then(async access => {
			await access.createMediaKeys()
			return access.keySystem
		})`)
		if (access !== "com.widevine.alpha") return yield* Effect.die("Widevine MediaKeys unavailable")
		console.log("Chromium created Widevine MediaKeys")
	} else console.warn("Widevine check skipped. The CDM has not loaded.")
	browser.runUserAction("ShowSettings", "Ui")
	const overlay = yield* overlayPage
	yield* overlay
		.run(`Array.from(document.querySelectorAll(".settings-button")).some(button => {
		if (button.innerText !== "Open in WebKit" || button.disabled) return false
		button.click()
		return true
	})`)
		.pipe(untilTrue)
})

export const checkHybrid = (host: NativeHost["Service"]) =>
	Effect.gen(function* () {
		const browser = yield* Browser
		const click = host.clickAt
		const pressEscape = host.pressEscape
		/** Moves the shown page's site to `engine`, as Settings does. */
		const setSiteEngine = (engine: "WebKit" | "Chromium") =>
			browser.run(ShellCommand.cases.SetSiteEngine.make({ engine: EngineId.make(engine) }))
		/** The engine a page is in, as the registry says. */
		const engineOf = (page: Page) => browser.engineOfPage(page)
		/** Clicks natively at `at` in the window, the palette's input or the middle; `page` must get it. */
		const testClick = (page: Page, input = false, at?: { readonly x: number; readonly y: number }) =>
			Effect.gen(function* () {
				yield* page.run(
					"window.clicked = false; document.addEventListener('click', e => { if(e.isTrusted) window.clicked = true }, {capture:true,once:true}); true",
				)
				for (let i = 0; i < 10; i++) {
					yield* Effect.sleep(150)
					let target: number
					if (at) target = click(browser.window, at.x, at.y)
					else if (input) {
						const x = yield* page.run(
							"document.querySelector('.palette-layer.open input').getBoundingClientRect().x + 20",
						)
						const y = yield* page.run(
							"document.querySelector('.palette-layer.open input').getBoundingClientRect().y + 10",
						)
						target = click(browser.window, Number(x), Number(y))
					} else target = click(browser.window)
					if (target !== 0) {
						// AppKit reports the WebKit host's id for the page, or 1 for Chromium’s compositor.
						if (target !== (engineOf(page) === host.engine ? nativeIdOf(page) : 1)) continue
						console.log("Window covered. Verified native hit target only for", page.title())
						return
					}
					yield* Effect.sleep(100)
					if (yield* page.run("window.clicked === true")) {
						console.log("Native click reached", page.title())
						return
					}
				}
				return yield* Effect.die("Native click missed " + page.title())
			})
		// Sites open in Chromium until their rule says WebKit; changing it moves the shown tab.
		const first = yield* localPage("Chromium")
		yield* first.run("document.cookie = 'carried=chromium; path=/'; true")
		setSiteEngine("WebKit")
		yield* waitUntil(() => first.isDestroyed())
		const source = yield* localPage("WebKit")
		console.log("The site rule moved the tab to WebKit")
		if (!(yield* source.run("document.cookie.includes('carried=chromium')")))
			return yield* Effect.die("WebKit did not receive Chromium's cookie")
		yield* source.run("document.cookie = 'carried=webkit; path=/'; true")
		console.log("Chromium's cookie carried into WebKit")
		// Native clicks require a visible window, including when a packaged app starts in the background.
		browser.window.activate()
		yield* testClick(source)
		const id = browser.activeTabId()
		yield* source.run("localStorage.setItem('test', 'wk'); true")
		yield* requestChromium((overlay) => {
			// A Chromium overlay can receive native clicks even when WebKit covers its pixels.
			if (!overlay.url().startsWith("bark-ui://app/"))
				return Effect.die("The palette must be in the native WebKit layer")
			return testClick(overlay, true)
		})
		yield* waitUntil(() => source.isDestroyed())
		const chrome = yield* localPage("Chromium")
		if (!(yield* chrome.run("document.cookie.includes('carried=webkit')")))
			return yield* Effect.die("Chromium did not receive WebKit's cookie")
		console.log("WebKit's cookie carried back into Chromium")
		yield* testClick(chrome)
		if (browser.activeTabId() !== id || browser.state().tabs.length !== 1)
			return yield* Effect.die("Chromium did not reuse the tab")
		if (yield* chrome.run("localStorage.getItem('test') !== null"))
			return yield* Effect.die("Chromium received WebKit storage")
		yield* chrome.run("localStorage.setItem('test','chromium'); true")
		yield* requestWebKit(chrome)
		yield* waitUntil(() => chrome.isDestroyed())
		const back = yield* localPage("WebKit")
		yield* testClick(back)
		if (
			browser.activeTabId() !== id ||
			browser.state().tabs.length !== 1 ||
			!(yield* back.run("localStorage.getItem('test') === 'wk'"))
		)
			return yield* Effect.die("WebKit lost the tab or session")
		console.log("WebKit → Chromium → WebKit passed in the same tab")
		if (!id) return yield* Effect.die("Missing original tab")
		// A new tab follows the site's rule, and can move to Chromium while the first stays in WebKit.
		browser.run({ _tag: "OpenTab", input: back.url() })
		const opened = yield* localPage("WebKit")
		browser.runUserAction("OpenInOtherEngine", "Ui")
		yield* waitUntil(() => opened.isDestroyed())
		const second = yield* localPage("Chromium")
		yield* testClick(second)
		if (!(yield* second.run("localStorage.getItem('test') === 'chromium'")))
			return yield* Effect.die("Chromium lost its session")
		browser.run({ _tag: "SelectTab", id })
		if (browser.contentsOf(id) !== back || second.isDestroyed())
			return yield* Effect.die("Selecting a tab replaced a live page")
		yield* testClick(back)
		console.log("Site rule and switching between live tabs passed")
		// The UI clears the origin in both sessions and reloads the initiating page.
		yield* back.run("window.beforeClear = true")
		yield* browser.clearSiteData(back)
		while (back.isLoading() || (yield* back.run("window.beforeClear === true"))) yield* Effect.sleep(30)
		yield* second.loadAndWait(second.url())
		for (const page of [back, second]) {
			if (!(yield* page.run("localStorage.getItem('test') === null")))
				return yield* Effect.die("Clearing site data left storage in " + page.title())
		}
		console.log("Local site data cleared in both engines")
		// A Pinned tab's link to another site floats in Peek, in the engine of the site it opens, over a tab
		// of either engine. AppKit draws every WKWebView over Chromium's one compositor, so the overlay's
		// WKWebView, and a WebKit tab under it, must leave Peek's Chromium page showing and taking clicks.
		const tabOf = (page: Page) =>
			browser.state().tabs.find((tab) => browser.contentsOf(tab.id) === page)?.id
		const elsewhere = second.url().replace("//127.0.0.1:", "//localhost:")
		const peekFrom = (opener: Page, engine: "WebKit" | "Chromium") =>
			Effect.gen(function* () {
				const id = tabOf(opener)
				if (!id) return yield* Effect.die("Missing the tab Peek opens from")
				browser.run({ _tag: "SelectTab", id })
				if (!browser.state().tabs.some((tab) => tab.id === id && tab.zone === "Pinned"))
					browser.run({ _tag: "MoveTab", id, zone: "Pinned", index: 0 })
				yield* opener.run(`(() => {
					const link = document.body.appendChild(document.createElement("a"))
					link.href = ${JSON.stringify(elsewhere)}
					link.target = "_blank"
					link.click()
					return true
				})()`)
				const inPeek = () =>
					browser.window.views().find((view) => view.page.url().startsWith(elsewhere))?.page
				yield* waitUntil(() => browser.state().peek !== null && inPeek() !== undefined)
				const peeked = inPeek()
				if (!peeked) return yield* Effect.die("Missing the page in Peek")
				yield* waitUntil(() => !peeked.isLoading() && peeked.title().includes("Engine check"))
				if (engineOf(peeked) !== engine)
					return yield* Effect.die("Peek's page should be " + engine + "'s")
				const frame = browser.state().peek?.frame
				if (!frame) return yield* Effect.die("Peek closed")
				yield* testClick(peeked, false, {
					x: frame.x + frame.width / 2,
					y: frame.y + frame.height / 2,
				})
				return peeked
			})
		// Over a Chromium tab, and over a WebKit one, from which Open in Tab keeps it.
		yield* peekFrom(second, "Chromium")
		// Escape in the page closes Peek, in either engine.
		const closesOnEscape = Effect.gen(function* () {
			pressEscape(browser.window)
			yield* waitUntil(() => browser.state().peek === null)
		})
		yield* closesOnEscape
		const peeked = yield* peekFrom(back, "Chromium")
		browser.run({ _tag: "OpenPeekInTab" })
		const kept = browser.activeTabId()
		if (kept === null || browser.contentsOf(kept) !== peeked || peeked.isDestroyed())
			return yield* Effect.die("Open in Tab did not keep Peek's page")
		yield* testClick(peeked)
		console.log("Peek showed a Chromium page over Chromium and WebKit tabs, and kept it")
		// With the site moved to WebKit, its page in Peek is WebKit's.
		setSiteEngine("WebKit")
		yield* waitUntil(() => peeked.isDestroyed())
		yield* peekFrom(second, "WebKit")
		yield* closesOnEscape
		console.log("Peek showed a WebKit page over a Chromium tab")
	}).pipe(Effect.timeout("80 seconds"))

export const checkWebKit = Effect.gen(function* () {
	const browser = yield* Browser
	const source = yield* localPage("WebKit")
	yield* source.run("history.replaceState(null, '', '#updated'); true")
	yield* waitUntil(() => source.url().endsWith("#updated"))
	yield* source.run("history.replaceState(null, '', '#fragment'); true")
	yield* waitUntil(() => source.url().endsWith("#fragment"))
	const first = browser.activeTabId()
	yield* verifyBrowser(performance.now())
	yield* requestChromium()
	yield* waitUntil(() => browser.activeTabId() !== null && browser.activeTabId() !== first)
	const returnedTab = browser.activeTabId()
	const returned = yield* localPage("WebKit")
	browser.run(ShellCommand.cases.SetSiteEngine.make({ engine: EngineId.make("Chromium") }))
	browser.run({ _tag: "OpenTab", input: returned.url() })
	if (browser.activeTabId() !== returnedTab) return yield* Effect.die("Site preference was ignored")
	console.log("WebKit → Chromium → WebKit passed")
}).pipe(Effect.timeout("45 seconds"))

export const checkChromium = Effect.gen(function* () {
	const browser = yield* Browser
	const page = yield* localPage("Chromium")
	const first = browser.activeTabId()
	yield* requestWebKit(page)
	yield* waitUntil(() => browser.activeTabId() !== first)
	yield* localPage("Chromium")
	console.log("Site rule reused the Chromium window")
	for (const tab of browser.state().tabs) browser.close(tab.id)
	yield* waitUntil(() => browser.window.isDestroyed())
}).pipe(Effect.timeout("38 seconds"))
