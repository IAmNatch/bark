import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Deferred, Effect, Layer } from "effect"
import { mkdtempSync, mkdirSync, rmSync } from "node:fs"
import { randomBytes } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { memoryBrowser } from "../../shell/src/engine/portable/test-browser.ts"
import { SyncHost, type SyncPlatform } from "../../shell/src/sync/host.ts"
import { connect } from "../../shell/src/sync/vault.ts"
import { publish, publishUntil, withBrowserPlay } from "./test-browser-play.ts"

const button = (name: string) => HtmlLocator.role("button", { name })

it("recovers from choosing the wrong sync folder, joins the existing vault and disconnects", ({
	onTestFinished,
}) => {
	const root = mkdtempSync(join(tmpdir(), "bark-play-sync-"))
	onTestFinished(() => rmSync(root, { recursive: true, force: true }))
	const source = join(root, "source")
	const shared = join(root, "shared")
	mkdirSync(source)
	mkdirSync(shared)
	const secrets = new Map<string, string>()
	const choice = Deferred.makeUnsafe<string>()
	let first = true
	const syncHost: SyncPlatform = {
		choose: async () => {
			if (!first) return shared
			first = false
			return Effect.runPromise(Deferred.await(choice))
		},
		protect: async (text) => {
			const token = randomBytes(32)
			secrets.set(token.toString("hex"), text)
			return token
		},
		unlock: async (token) => secrets.get(token.toString("hex")) ?? "",
	}
	const phrase = "only a test phrase"
	return withBrowserPlay(
		({ play }, browser) =>
			Effect.gen(function* () {
				yield* Effect.promise(() => connect(source, syncHost, shared, phrase, true))
				browser.runUserAction("ShowSettings", "Ui")
				yield* publish
				yield* play.click(HtmlLocator.role("tab", { name: "Profiles" }))
				const field = Locator.attr("aria-label", "Sync passphrase")
				const submit = Effect.gen(function* () {
					yield* play.click(button("Join existing sync"))
					yield* play.expect(field).toHaveValue("")
					yield* play.type(field, phrase)
					yield* play.click(button("Choose folder…"))
					yield* publish
					yield* play.expect(field).toBeAbsent()
				})
				yield* submit
				yield* play.expect(button("Join existing sync")).toBeDisabled()
				yield* play.expect(Locator.text("Syncing…")).toExist()
				yield* Deferred.succeed(choice, source)
				yield* publishUntil("failed join", () => !!browser.state().sync?.problem)
				expect(browser.state().sync).toMatchObject({ busy: false, connected: false })
				yield* play.expect(HtmlLocator.role("alert")).toHaveText(/Couldn’t join/)
				yield* submit
				yield* publishUntil(
					"joining the encrypted folder",
					() => browser.state().sync?.connected === true,
					1000,
				)
				yield* play.expect(HtmlLocator.role("alert")).toBeAbsent()
				expect(browser.state().sync).toMatchObject({
					problem: null,
					busy: false,
					lastSync: expect.any(Number),
				})
				yield* play.click(button("Disconnect"))
				yield* publishUntil("disconnect", () => browser.state().sync?.connected === false)
				yield* play.expect(button("Join existing sync")).toExist()
				yield* play.expect(Locator.text("Sync is off")).toExist()
			}),
		"Memory",
		{ runtime: memoryBrowser().pipe(Layer.provide(Layer.succeed(SyncHost, syncHost))) },
	)
})
