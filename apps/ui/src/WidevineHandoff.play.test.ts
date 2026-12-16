import { Channel } from "@bark/protocol/channels"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { publish, publishUntil, withBrowserPlay } from "./test-browser-play.ts"

const anchor = { x: 120, y: 20, width: 28, height: 28 }
const engineRow = HtmlLocator.role("button", { name: /^WebKit/ })
const toast = HtmlLocator.role("status")

it("moves a site whose Widevine fails to WebKit, says so once, and takes it back from Site Controls", () =>
	withBrowserPlay(
		({ play, chromium }, browser) =>
			Effect.gen(function* () {
				const tab = browser.openTab("https://films.example/watch/1", true, "Today")
				yield* publishUntil("the film's Chromium page", () => browser.contentsOf(tab) !== undefined)
				expect(browser.state().engineTrial?.current).toBe("Chromium")
				const failed = (payload: unknown) => {
					const page = browser.contentsOf(tab)
					if (page === undefined) throw new Error("The film's tab has no page")
					chromium.emit({ _tag: "Message", id: page.id, channel: Channel.widevine, payload })
				}

				// What the page's own scripts could send on the binding is not a failure.
				failed({ reason: "Nope" })
				yield* publish
				expect(browser.state().engineTrial?.current).toBe("Chromium")

				failed({ reason: "Refused" })
				yield* publishUntil(
					"the move to WebKit",
					() => browser.state().engineTrial?.current === "WebKit",
				)
				expect(browser.state().engineTrial?.siteEngine).toBe("WebKit")
				expect(browser.state().tabs.find((each) => each.id === tab)?.url).toBe(
					"https://films.example/watch/1",
				)
				yield* play.expect(toast).toHaveText(/Moved films\.example to WebKit/)
				// It stays longer than a shortcut's toast, and then goes.
				yield* TestClock.adjust("3 seconds")
				yield* publish
				expect(browser.state().toast?.kind).toBe("MovedToWebKit")
				yield* TestClock.adjust("4 seconds")
				yield* publish
				expect(browser.state().toast).toBeNull()

				browser.run({ _tag: "OpenSiteControls", anchor })
				yield* publish
				yield* play.expect(engineRow).toHaveAttribute("aria-pressed", "true")
				yield* play.expect(engineRow).toHaveText(/On/)
				yield* play.click(engineRow)
				yield* publishUntil(
					"the move back to Chromium",
					() => browser.state().engineTrial?.current === "Chromium",
				)
				yield* play.expect(engineRow).toHaveAttribute("aria-pressed", "false")
				yield* play.keydown("document", "Escape")
				yield* publish

				// Taken back, the site stays in Chromium when its Widevine fails again, and nothing is said.
				failed({ reason: "Closed" })
				yield* publish
				yield* publish
				expect(browser.state().engineTrial?.current).toBe("Chromium")
				expect(browser.state().toast).toBeNull()
			}),
		"Hybrid",
	))

it("moves nothing when a mixed site's Widevine fails", () =>
	withBrowserPlay(
		({ chromium }, browser) =>
			Effect.gen(function* () {
				const tab = browser.openTab("https://www.youtube.com/watch?v=film", true, "Today")
				yield* publishUntil("YouTube's Chromium page", () => browser.contentsOf(tab) !== undefined)
				const page = browser.contentsOf(tab)
				if (page === undefined) throw new Error("YouTube's tab has no page")
				chromium.emit({
					_tag: "Message",
					id: page.id,
					channel: Channel.widevine,
					payload: { reason: "Restricted" },
				})
				yield* publish
				yield* publish
				expect(browser.state().engineTrial).toMatchObject({
					current: "Chromium",
					siteEngine: "Chromium",
				})
				expect(browser.state().toast).toBeNull()
			}),
		"Hybrid",
	))

it("moves a second Chromium tab of a site that already moved, without saying so again", () =>
	withBrowserPlay(
		({ play, chromium }, browser) =>
			Effect.gen(function* () {
				const first = browser.openTab("https://music.example/track/1", true, "Today")
				const second = browser.openTab("https://music.example/track/2", false, "Today")
				yield* publishUntil(
					"both Chromium pages",
					() => browser.contentsOf(first) !== undefined && browser.contentsOf(second) !== undefined,
				)
				const failed = (tab: typeof first) => {
					const page = browser.contentsOf(tab)
					if (page === undefined) throw new Error("The tab has no page")
					chromium.emit({
						_tag: "Message",
						id: page.id,
						channel: Channel.widevine,
						payload: { reason: "Closed" },
					})
				}
				failed(first)
				yield* publishUntil(
					"the first tab in WebKit",
					() => browser.state().engineTrial?.current === "WebKit",
				)
				expect(browser.state().toast?.kind).toBe("MovedToWebKit")
				yield* TestClock.adjust("7 seconds")
				yield* publish
				// The second tab, still in Chromium, fails too: it goes to WebKit alone, and nothing is said.
				browser.run({ _tag: "SelectTab", id: second })
				yield* publish
				expect(browser.state().engineTrial).toMatchObject({
					current: "Chromium",
					siteEngine: "WebKit",
				})
				// Site Controls says where the tab is, not where its site opens.
				browser.run({ _tag: "OpenSiteControls", anchor })
				yield* publish
				yield* play.expect(engineRow).toHaveAttribute("aria-pressed", "false")
				yield* play.keydown("document", "Escape")
				yield* publish
				failed(second)
				yield* publishUntil(
					"the second tab in WebKit",
					() => browser.state().engineTrial?.current === "WebKit",
				)
				expect(browser.state().toast).toBeNull()
			}),
		"Hybrid",
	))
