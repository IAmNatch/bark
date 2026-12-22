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

it("opens the sidebar menu and command bar on the first launch after an update", () =>
	runeFlow(
		({ browser, memory, shell, overlay, control, press }) =>
			Effect.gen(function* () {
				yield* waitForPatch(() => expect(browser.state().updatedCard?.version).toBe("1.1.0"))
				const main = memory.commands
					.filter((cmd) => cmd.op === "window")
					.find((cmd) => cmd.role === "main")!
				expect(main.shortcuts).toContain("⌘T")
				memory.emit({ _tag: "Shortcut", id: main.id, key: "⌘T" })
				yield* press("Search or enter URL", "Escape")
				yield* waitForPatch(() => expect(browser.state().overlay).toBeNull())
				const button = yield* waitForPatch(() => {
					const item = [...shell.nodes.values()].find((node) => node.attrs.label === "New")
					if (!item) throw new Error("Missing New button")
					return item.id
				})
				expect(shell.input({ kind: "click", id: button, rect: [222, 850, 28, 28] })).toBe(true)
				yield* control("new-menu")
				expect(browser.state().overlay?._tag).toBe("NewMenu")
				// New Tab is the last row, one arrow up from an unselected menu.
				overlay.doc.input({ id: 0, kind: "keydown", value: "ArrowUp" })
				yield* control("highlighted")
				overlay.doc.input({ id: 0, kind: "keydown", value: "Enter" })
				yield* control("Search or enter URL")
				expect(browser.state().overlay?._tag).toBe("Palette")
			}),
		{ files, desktop },
	))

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
						"https://barkbrowser.com/releases/1.1.0",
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
