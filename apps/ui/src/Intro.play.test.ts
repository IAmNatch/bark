import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { INTRO_BEATS } from "./introBeats.ts"
import { mountOverlay, runPlay } from "./test-play.ts"
import { testBrowser } from "./test-shell.ts"

const phase = (name: string) => Locator.attr("data-phase", name)

it("applies the privacy choice before theme selection and waits for the window to open before retiring onboarding", () =>
	runPlay(
		Effect.gen(function* () {
			const { shell, play } = yield* mountOverlay
			yield* shell.state({
				...testBrowser,
				overlay: { _tag: "Intro", onboarding: true },
				arcImport: { _tag: "NotFound" },
				chromiumImport: { _tag: "Ready", profiles: [] },
			})
			yield* play.keydown("document", "Escape")
			const usage = HtmlLocator.role("switch", { name: /^Share anonymous usage/ })
			yield* play.click(usage)
			yield* play.expect(usage).toHaveAttribute("aria-checked", "false")
			expect(shell.sent).not.toContainEqual({ _tag: "SetUsageSharing", enabled: false })
			yield* play.click(HtmlLocator.role("button", { name: /Get Started/ }))
			yield* TestClock.adjust(170)
			expect(shell.sent).toContainEqual({ _tag: "SetUsageSharing", enabled: false })
			yield* play.click(HtmlLocator.role("button", { name: /Start Browsing/ }))
			yield* play.expect(phase("Returning")).toExist()
			yield* TestClock.adjust(519)
			expect(shell.sent.map((c) => c._tag)).not.toContain("CloseOverlay")
			yield* TestClock.adjust(1)
			yield* TestHost.settle
			expect(shell.sent.at(-1)).toEqual({ _tag: "CloseOverlay" })
			yield* shell.state(testBrowser)
			yield* play.expect(phase("Opening")).toExist()
			yield* TestClock.adjust((INTRO_BEATS.revealLength + 0.05) * 1000)
			yield* play.expect(phase("Opening")).toBeAbsent()
			expect(shell.sent.at(-1)).toEqual({ _tag: "FinishedOverlayExit" })
		}),
	))

it("skips a replay without entering onboarding or closing a later palette", () =>
	runPlay(
		Effect.gen(function* () {
			const { shell, play } = yield* mountOverlay
			yield* shell.state(testBrowser)
			yield* TestHost.settle
			yield* shell.state({ ...testBrowser, overlay: { _tag: "Intro", onboarding: false } })
			yield* play.expect(phase("Building")).toExist()
			yield* play.keydown("document", "Escape")
			yield* shell.state({ ...testBrowser, overlay: { _tag: "Palette", mode: "NewTab" } })
			yield* TestHost.settle
			yield* TestClock.adjust("4 seconds")
			yield* play.expect(HtmlLocator.role("combobox", { name: "Search or enter URL" })).toExist()
			yield* play.expect(phase("Onboarding")).toBeAbsent()
			expect(shell.sent.filter((c) => c._tag === "CloseOverlay")).toHaveLength(1)
		}),
	))
