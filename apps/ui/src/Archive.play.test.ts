import { ArchivedTabId, type ArchivedTab } from "@bark/protocol"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { PALETTE_EXIT_MS } from "./overlay-exit.ts"
import { mountOverlay, runPlay } from "./test-play.ts"
import { testBrowser } from "./test-shell.ts"

const tab = (title: string): ArchivedTab => ({
	id: ArchivedTabId.make(title),
	title,
	url: `https://${title.toLowerCase()}.example/`,
	reason: "Archived",
	favicon: null,
	archivedAt: 0,
})
const notes = tab("Notes")
const maps = tab("Maps")
const music = tab("Music")
const archive = (...tabs: ArchivedTab[]) => ({
	...testBrowser,
	overlay: { _tag: "Archive" } as const,
	archive: { ...testBrowser.archive, tabs },
})
const query = Locator.attr("aria-label", "Search the Archive")
const row = (name: RegExp) => HtmlLocator.role("option", { name })

it("distinguishes an empty Archive from a search with no results and ignores Enter in both", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(archive())
			yield* play
				.expect(Locator.text("Inactive tabs and tabs you clear from Today will appear here."))
				.toExist()
			yield* play.keydown(query, "Enter")
			yield* shell.state(archive(notes))
			yield* play.type(query, "maps")
			yield* play.expect(Locator.text("No matching tabs. Try a different title or address.")).toExist()
			yield* play.keydown(query, "ArrowDown")
			yield* play.keydown(query, "Enter")
			expect(shell.sent).toEqual([])
			yield* shell.state(archive(maps, notes))
			yield* play.expect(row(/Maps/)).toExist()
			yield* play.expect(row(/Notes/)).toBeAbsent()
			yield* play.keydown(query, "Enter")
			expect(shell.sent).toEqual([{ _tag: "RestoreArchivedTab", id: maps.id }])
		}),
	))

it("wraps the highlight and moves it back when the last archived tab disappears", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(archive(notes, maps, music))
			yield* play.keydown(query, "ArrowUp")
			yield* play.expect(row(/Music/)).toHaveAttribute("aria-selected", "true")
			yield* shell.state(archive(notes, maps))
			yield* play.expect(row(/Maps/)).toHaveAttribute("aria-selected", "true")
			yield* play.keydown(query, "ArrowDown")
			yield* play.expect(row(/Notes/)).toHaveAttribute("aria-selected", "true")
			yield* play.keydown(query, "Enter")
			expect(shell.sent).toEqual([{ _tag: "RestoreArchivedTab", id: notes.id }])
		}),
	))

it("forgets only the filtered row without restoring it or closing the Archive", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(archive(notes, maps))
			yield* play.type(query, "maps")
			yield* play.click(HtmlLocator.role("button", { name: "Remove from Archive" }))
			expect(shell.sent).toEqual([{ _tag: "ForgetArchivedTab", id: maps.id }])
			yield* shell.state(archive(notes))
			yield* play.expect(query).toHaveValue("maps")
			yield* play.expect(row(/Maps/)).toBeAbsent()
			yield* play.expect(Locator.text("1 tab")).toExist()
		}),
	))

it("starts on the newest tab when the Archive reopens during its exit", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(archive(notes, maps))
			yield* play.type(query, "maps")
			yield* play.keydown(query, "Escape")
			yield* shell.state(testBrowser)
			yield* shell.state(archive(music, notes, maps))
			yield* TestClock.adjust(PALETTE_EXIT_MS)
			yield* play.expect(query).toHaveValue("")
			yield* play.expect(row(/Music/)).toHaveAttribute("aria-selected", "true")
			yield* play.click(row(/Notes/))
			expect(shell.sent).toEqual([
				{ _tag: "CloseOverlay" },
				{ _tag: "RestoreArchivedTab", id: notes.id },
			])
		}),
	))
