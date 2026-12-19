import { Channel, type HistoryEntry, type TabId } from "@bark/protocol"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Effect } from "effect"
import { expect, it } from "vitest"
import type { Browser } from "../../shell/src/browser.ts"
import { publish, withBrowserPlay } from "./test-browser-play.ts"

const icon =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=="

/** The memory engine's number for the tab's page. */
const pageOf = (browser: Browser["Service"], id: TabId) => Number(browser.contentsOf(id)!.id)

/** The tab's row in the sidebar, by its title (the memory engine titles a page by its host). */
const row = (title: string) => HtmlLocator.role("button", { name: title })
const picture = (title: string) => Locator.inside(row(title), Locator.attr("class", "favicon"))
const letter = (title: string) => Locator.inside(row(title), Locator.attr("class", "favicon placeholder"))

it("keeps a tab's icon while its page reloads, and on another page of its site, but not on another site", () =>
	withBrowserPlay(({ app, memory }, browser) =>
		Effect.gen(function* () {
			const id = browser.openTab("https://github.example/", true, "Today")
			yield* publish
			const page = pageOf(browser, id)
			yield* app.expect(letter("github.example")).toExist()

			memory.emit({ _tag: "Favicon", id: page, icon })
			yield* publish
			yield* app.expect(picture("github.example")).toExist()

			// A reload: as every host does, it says "no icon" as the new document commits, and the page's
			// own icon only once it has fetched it again. The row keeps its picture in between.
			memory.emit({ _tag: "Start", id: page })
			memory.emit({ _tag: "Commit", id: page, url: "https://github.example/" })
			memory.emit({ _tag: "Favicon", id: page, icon: "" })
			yield* publish
			yield* app.expect(picture("github.example")).toExist()
			yield* app.expect(letter("github.example")).toBeAbsent()

			// Another page of the same site shows the site's icon until its own comes.
			memory.emit({ _tag: "Commit", id: page, url: "https://github.example/bark" })
			memory.emit({ _tag: "Favicon", id: page, icon: "" })
			yield* publish
			yield* app.expect(picture("github.example")).toExist()

			// Another site never shows the icon of the one the tab left.
			memory.emit({ _tag: "Commit", id: page, url: "https://other.example/" })
			memory.emit({ _tag: "Title", id: page, title: "other.example" })
			memory.emit({ _tag: "Favicon", id: page, icon: "" })
			yield* publish
			yield* app.expect(letter("other.example")).toExist()
			yield* app.expect(picture("other.example")).toBeAbsent()
		}),
	))

it("keeps the page's icon in history for a new page within it, as a single-page app makes one", () =>
	withBrowserPlay(({ memory }, browser) =>
		Effect.gen(function* () {
			const id = browser.openTab("https://x.example/home", true, "Today")
			yield* publish
			const page = pageOf(browser, id)
			const shown = "https://x.example/favicon.ico"
			memory.emit({ _tag: "Favicon", id: page, icon: shown })
			yield* publish
			// The page moves to a post with `pushState`: the document, and so its icon, stays.
			memory.emit({
				_tag: "InPage",
				id: page,
				url: "https://x.example/someone/status/1",
				entry: "Push",
			})
			yield* publish

			// The palette's history, as the shell sends it when the palette opens.
			browser.runUserAction("NewTab", "Ui")
			yield* publish
			const sent = memory.commands.findLast(
				(command) => command.op === "message" && command.channel === Channel.history,
			)
			// SAFETY: the shell sends the palette's history encoded from `History`, an array of entries.
			const history = (
				sent !== undefined && "payload" in sent ? sent.payload : []
			) as ReadonlyArray<HistoryEntry>
			expect(history.map(({ url, favicon }) => ({ url, favicon }))).toEqual([
				{ url: "https://x.example/someone/status/1", favicon: shown },
				{ url: "https://x.example/home", favicon: shown },
			])
		}),
	))
