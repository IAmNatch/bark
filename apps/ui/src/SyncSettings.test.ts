import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { SyncSettings } from "./SyncSettings.ts"
import { tesseraTestHost } from "./tessera/test-host.ts"
import { TestHtmlHost, testShell } from "./test-shell.ts"

it("requires a matching passphrase on creation and clears both fields on cancellation", () =>
	Effect.gen(function* () {
		const root = yield* TestHost.mount(SyncSettings, {
			connected: false,
			busy: false,
			lastSync: null,
			problem: null,
		})
		yield* TestHost.settle
		const button = (name: string) => root.get(HtmlLocator.role("button", { name }))
		const type = (label: string, value: string) => {
			const field = root.get(Locator.attr("aria-label", label))
			Locator.fire(field, "input", { value, composing: false, checked: false, files: [] })
			return TestHost.settle
		}
		Locator.fire(button("Set up sync"), "click")
		yield* TestHost.settle
		yield* type("New passphrase · at least 12 characters", "only a test phrase")
		yield* type("Repeat passphrase", "different phrase")
		expect(root.text()).toContain("Passphrases don’t match")
		yield* type("Repeat passphrase", "only a test phrase")
		expect(root.text()).not.toContain("Passphrases don’t match")
		Locator.fire(button("Cancel"), "click")
		yield* TestHost.settle
		Locator.fire(button("Join existing sync"), "click")
		yield* TestHost.settle
		const field = root.get(Locator.attr("aria-label", "Sync passphrase"))
		expect(field._tag === "Element" && field.props.value).toBe("")
		expect(root.text()).toContain("original passphrase")
	}).pipe(
		Effect.scoped,
		Effect.provide(Layer.mergeAll(tesseraTestHost().pipe(Layer.provideMerge(TestHtmlHost)), testShell())),
		Effect.runPromise,
	))
