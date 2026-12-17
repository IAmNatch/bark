import { TestClock } from "effect/testing"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { publish, publishUntil, withBrowserPlay } from "./test-browser-play.ts"

const button = (name: string) => HtmlLocator.role("button", { name })
const url = "https://files.example/notes.txt"

it("cancels a partial download and retries from the same bucket without duplicating the row", () =>
	withBrowserPlay(({ app, play, memory }, browser) =>
		Effect.gen(function* () {
			const downloads = memory.downloads
			const id = downloads.start({ profile: browser.session().profile, url })
			expect(downloads.arrive(id, 4)).toBe(true)
			yield* app.click(button("Downloads"))
			yield* publish
			yield* play.expect(Locator.text("notes.txt")).toExist()
			yield* play.click(button("Cancel Download"))
			yield* publish
			expect(downloads.ids()).toEqual([])
			expect(browser.state().downloads).toMatchObject([{ state: "Cancelled" }])
			yield* play.click(button("Retry"))
			yield* publish
			const [retry] = downloads.ids()
			expect(retry).toBeDefined()
			expect(retry).not.toBe(id)
			expect(downloads.arrive(retry!)).toBe(true)
			// The file is moved into place outside the test clock before Bark publishes completion.
			yield* publishUntil(
				"the retried file to land",
				() => browser.state().downloads[0]?.state === "Completed",
			)
			expect(browser.state().downloads).toMatchObject([{ url, state: "Completed" }])
			yield* play.expect(button("Retry")).toBeAbsent()
			yield* play.click(Locator.attr("title", "notes.txt"))
			yield* publish
			expect(browser.state().overlay).toBeNull()
		}),
	))

it("expands the five most recent downloads to reveal older files", () =>
	withBrowserPlay(({ app, play, memory }, browser) =>
		Effect.gen(function* () {
			for (let i = 0; i < 6; i++) {
				const id = memory.downloads.start({
					profile: browser.session().profile,
					url: "https://files.example/file-" + i + ".txt",
				})
				memory.downloads.arrive(id)
				yield* publish
			}
			yield* app.fire(button("Downloads"), "pointerenter")
			yield* TestClock.adjust(140)
			yield* publish
			const oldest = Locator.text("file-0.txt")
			yield* play.expect(oldest).toBeAbsent()
			yield* play.click(button("Show All 6"))
			yield* publish
			yield* play.expect(oldest).toExist()
			expect(browser.state().overlay).toMatchObject({ _tag: "Downloads", expanded: true })
		}),
	))

it("cancels a brief bucket hover and never replaces an open palette", () =>
	withBrowserPlay(({ app, commands }, browser) =>
		Effect.gen(function* () {
			const bucket = button("Downloads")
			yield* app.fire(bucket, "pointerenter")
			yield* TestClock.adjust(100)
			yield* app.fire(bucket, "pointerleave")
			yield* TestClock.adjust(100)
			expect(browser.state().overlay).toBeNull()
			browser.runUserAction("NewTab", "Ui")
			yield* publish
			yield* app.fire(bucket, "pointerenter")
			yield* TestClock.adjust(140)
			expect(browser.state().overlay?._tag).toBe("Palette")
			expect(commands).not.toContain("OpenDownloads")
		}),
	))
