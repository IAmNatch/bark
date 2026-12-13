import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { App } from "./App.ts"
import { TestHtmlHost, TestShell, testShell } from "./test-shell.ts"
import { sidebar, selected } from "./rune/fixture.ts"

it("refreshes a pinned tab's accessible actions after a rename and a reset with the same page title", () =>
	Effect.gen(function* () {
		const shell = yield* TestShell
		const play = yield* HtmlPlay.make(App, {})
		const state = sidebar(2)
		const tab = state.tabs[0]!
		const close = (name: string) => HtmlLocator.role("button", { name: "Close " + name })
		let previous = ""
		for (const name of ["Quarterly review ".repeat(8).trim(), "界", null]) {
			yield* shell.state(
				selected(
					{ ...state, tabs: [{ ...tab, zone: "Pinned", name }, ...state.tabs.slice(1)] },
					tab.id,
				),
			)
			yield* TestHost.settle
			yield* play.expect(close(name ?? tab.title)).toExist()
			if (previous) yield* play.expect(close(previous)).toBeAbsent()
			previous = name ?? tab.title
		}
		yield* play.click(close(tab.title))
		expect(shell.sent.at(-1)).toMatchObject({ id: tab.id })
	}).pipe(
		Effect.scoped,
		Effect.provide(Layer.mergeAll(TestHost.layer(), TestHtmlHost, testShell())),
		Effect.runPromise,
	))
