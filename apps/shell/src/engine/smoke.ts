import { Engine } from "@bark/engine"
import { Effect, Schedule } from "effect"
import { Browser } from "../browser.ts"

/** End-to-end browsing contract for a native host, using offline documents. */
export const verifyBrowser = (start: number) =>
	Effect.gen(function* () {
		const browser = yield* Browser
		const isUi = (url: string) => url.includes("/index.html")
		while (browser.window.views().filter((v) => isUi(v.page.url()) && !v.page.isLoading()).length < 2)
			yield* Effect.sleep(30)
		const ui = browser.window
			.views()
			.find((view) => isUi(view.page.url()) && !view.page.url().includes("?"))
		if (!ui) return yield* Effect.die("Missing primary UI")
		const previous = browser.activeTabId()
		yield* ui.page.run('window.bark.send({_tag:"OpenTab",input:"about:blank"}); true')
		while (browser.activeTabId() === previous) yield* Effect.sleep(20)
		const id = browser.activeTabId()
		const page = id && browser.contentsOf(id)
		if (!page) return yield* Effect.die("UI command did not create a tab")
		while (page.isLoading()) yield* Effect.sleep(10)
		const visit = (name: string) =>
			page.loadAndWait(
				"data:text/html," +
					encodeURIComponent("<title>" + name + "</title><main>" + name + "</main>"),
			)
		yield* visit("First")
		yield* visit("Second")
		const title = yield* page.run("document.querySelector('main').textContent")
		if (title !== "Second" || !page.canGoBack()) return yield* Effect.die("Navigation failed")
		page.goBack()
		while (page.title() !== "First" || page.isLoading()) yield* Effect.sleep(20)
		const isolated = yield* page.run("typeof window.bark")
		if (isolated !== "undefined") return yield* Effect.die("Privileged bridge in web tab")
		if ((yield* Engine).capabilities.isolatedWorlds) {
			yield* page.runIsolated(314, "window.barkSmoke=1")
			if ((yield* page.runIsolated(314, "window.barkSmoke")) !== 1)
				return yield* Effect.die("Isolated script lost its state across calls")
			if ((yield* page.run("typeof window.barkSmoke")) !== "undefined")
				return yield* Effect.die("Isolated script reached the main world")
		}
		while (!(yield* ui.page.run("document.body.innerText.includes('First')"))) yield* Effect.sleep(30)
		// SelectAtOnce is a capture listener installed by a DOM mount. TestHost skips mounts.
		const background = browser.openTab("about:blank", false, "Today")
		const select = Effect.fn("Smoke.selectTab")(function* (target: typeof id) {
			yield* ui.page
				.run(`Array.from(document.querySelectorAll("[data-select-tab]")).some(button => {
				if (button.dataset.selectTab !== ${JSON.stringify(target)}) return false
				button.click()
				return true
			})`)
				.pipe(Effect.repeat({ schedule: Schedule.spaced(20), until: (clicked) => clicked === true }))
			yield* Effect.sync(() => browser.activeTabId() === target).pipe(
				Effect.repeat({ schedule: Schedule.spaced(20), until: (selected) => selected }),
			)
		})
		yield* select(background)
		yield* select(id)
		browser.close(background)
		browser.close(id)
		while (!page.isDestroyed()) yield* Effect.sleep(10)
		console.log(
			(yield* Engine).version +
				" smoke passed: both UI views, UI command, tab, DOM, back, isolation, sidebar selection and close in " +
				Math.round(performance.now() - start) +
				"ms",
		)
		return ui.page
	})
