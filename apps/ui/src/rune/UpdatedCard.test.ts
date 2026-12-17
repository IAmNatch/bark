import { expect, it } from "vitest"
import { Effect, Layer } from "effect"
import { memoryBrowser } from "../../../shell/src/engine/portable/test-browser.ts"
import { Updater } from "../../../shell/src/updater.ts"
import { savedLayout } from "../../../shell/src/saved.ts"
import { runeFlow, waitForPatch } from "./flow.ts"

/** A layout an earlier launch of 1.0.0 left, so this launch of 1.1.0 is the first since an update. */
const files = {
	[savedLayout.name]: savedLayout.write({ ...savedLayout.read(undefined), ranVersion: "1.0.0" }),
}
const desktop = { packaged: { version: "1.1.0", resourcesPath: "/nonexistent" } }

it("says Bark was updated after a relaunch into a newer version, opens its rows and goes when dismissed", () =>
	runeFlow(
		({ browser, shell, clickShell, capture }) =>
			Effect.gen(function* () {
				expect(browser.state().updatedCard).toEqual({ version: "1.1.0", rows: ["WhatsNew", "Star"] })
				const labelled = (label: string) =>
					[...shell.nodes.values()].some((node) => node.attrs.label === label)
				yield* waitForPatch(() => expect(labelled("Dismiss")).toBe(true))
				capture("updated-card")
				yield* clickShell("What’s new")
				yield* waitForPatch(() =>
					expect(browser.state().tabs.map((tab) => tab.url)).toContain(
						"https://github.com/Makisuo/bark-releases/releases/tag/v1.1.0",
					),
				)
				// Star on GitHub is asked for once: pressed, it leaves the card.
				yield* clickShell("Star on GitHub")
				yield* waitForPatch(() => expect(browser.state().updatedCard?.rows).toEqual(["WhatsNew"]))
				yield* waitForPatch(() => expect(labelled("Star on GitHub")).toBe(false))
				yield* waitForPatch(() =>
					expect(browser.state().tabs.map((tab) => tab.url)).toContain(
						"https://github.com/Makisuo/bark",
					),
				)
				capture("updated-card-starred")
				yield* clickShell("Dismiss")
				yield* waitForPatch(() => expect(browser.state().updatedCard).toBeNull())
				yield* waitForPatch(() => expect(labelled("Dismiss")).toBe(false))
			}),
		{ files, desktop },
	))

it("restarts into a downloaded update from its card", () => {
	let restarts = 0
	const updater = Layer.succeed(Updater, {
		...Updater.development,
		state: () => ({ version: "1.1.0", status: { _tag: "Ready", version: "1.2.0" }, manual: false }),
		setBetaUpdates: () => {},
		check: () => {},
		restart: () => void restarts++,
		onChange: () => () => {},
	})
	return runeFlow(
		({ clickShell, capture }) =>
			Effect.gen(function* () {
				yield* clickShell("Restart to Update to 1.2.0")
				capture("ready-card")
				yield* waitForPatch(() => expect(restarts).toBe(1))
			}),
		{ runtime: memoryBrowser(undefined, undefined, updater) },
	)
})
