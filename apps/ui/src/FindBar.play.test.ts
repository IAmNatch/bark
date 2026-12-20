import { FIND_EXIT_MS } from "./overlay-exit.ts"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { mountOverlay, runPlay } from "./test-play.ts"
import { testBrowser } from "./test-shell.ts"

const button = (name: string) => HtmlLocator.role("button", { name })

const field = Locator.attr("aria-label", "Find in page")
const find = { _tag: "Find", request: 1, searched: false, matches: 0, active: 0 } as const
const open = { ...testBrowser, overlay: find }
const search = { _tag: "FindInPage", text: "Bark", forward: true }

it("distinguishes no matches, a pending selection and an active match as results arrive", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(open)
			yield* play.type(field, "Bark")
			const result = { ...find, searched: true }
			yield* play.expect(Locator.text("No matches")).toBeAbsent()
			yield* shell.state({ ...open, overlay: result })
			yield* play.expect(Locator.text("No matches")).toExist()
			yield* shell.state({ ...open, overlay: { ...result, matches: 2 } })
			yield* play.expect(Locator.text("2 matches")).toExist()
			yield* shell.state({ ...open, overlay: { ...result, matches: 2, active: 1 } })
			yield* play.expect(Locator.text("1 of 2")).toExist()
			yield* play.click(button("Next Match"))
			expect(shell.sent).toEqual([search, search])
		}),
	))

it("allows stepping without inventing a count when the engine reports only presence", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(open)
			yield* play.type(field, "Bark")
			const result = { ...find, searched: true, uncounted: true }
			yield* shell.state({ ...open, overlay: result })
			yield* play.expect(Locator.text("No matches")).toExist()
			yield* shell.state({ ...open, overlay: { ...result, matches: 1 } })
			yield* play.expect(Locator.text("No matches")).toBeAbsent()
			yield* play.expect(Locator.text("1 match")).toBeAbsent()
			yield* play.click(button("Previous Match"))
			expect(shell.sent).toEqual([search, { ...search, forward: false }])
		}),
	))

it("keeps an answered search through a rapid reopen without running it again", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(open)
			yield* play.type(field, "Bark")
			yield* play.press("Escape")
			yield* shell.state(testBrowser)
			yield* shell.state({ ...open, overlay: { ...find, request: 2, searched: true, matches: 1 } })
			yield* TestClock.adjust(FIND_EXIT_MS)
			yield* play.expect(field).toHaveValue("Bark")
			yield* play.expect(Locator.text("1 match")).toExist()
			expect(shell.sent).toEqual([search, { _tag: "CloseOverlay" }])
		}),
	))

it("ignores empty keyboard searches and yields Escape to a replacement overlay", () =>
	runPlay(
		Effect.gen(function* () {
			const { play, shell } = yield* mountOverlay
			yield* shell.state(open)
			yield* play.keydown(field, "Enter")
			yield* play.keydown(field, "Enter", { shift: true })
			yield* shell.state({ ...testBrowser, overlay: { _tag: "Archive" } })
			yield* play.expect(field).toBeAbsent()
			yield* play.expect(HtmlLocator.role("dialog", { name: "Archive" })).toExist()
			yield* play.press("Escape")
			expect(shell.sent).toEqual([{ _tag: "CloseOverlay" }])
		}),
	))
