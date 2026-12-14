import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Deferred, Effect, Layer } from "effect"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { randomBytes } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { memoryBrowser } from "../../shell/src/engine/portable/test-browser.ts"
import { SyncHost, type SyncPlatform } from "../../shell/src/sync/host.ts"
import { publish, publishUntil, withBrowserPlay } from "./test-browser-play.ts"

const button = (name: string) => HtmlLocator.role("button", { name })

it("recovers from choosing the wrong sync folder, joins the existing vault and disconnects", ({
	onTestFinished,
}) => {
	const root = mkdtempSync(join(tmpdir(), "bark-play-sync-"))
	onTestFinished(() => rmSync(root, { recursive: true, force: true }))
	const empty = join(root, "empty")
	const shared = join(root, "shared")
	mkdirSync(empty)
	// Empty v1 vault created by connect(..., phrase, true). Joining it still runs
	// the real key derivation and authenticates a header from an existing version.
	const phrase = "only a test phrase"
	const header = "YEHB1K+S95/x2zecL6ocdgwedlxi4F0BSPHgyA6jD2ShgNwMISTLuFJoqMzqX1TP94x4OA=="
	mkdirSync(join(shared, "Bark Sync"), { recursive: true })
	writeFileSync(join(shared, "Bark Sync", "vault-v1"), Buffer.from(header, "base64"))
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
	return withBrowserPlay(
		({ play }, browser) =>
			Effect.gen(function* () {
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
				yield* Deferred.succeed(choice, empty)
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
