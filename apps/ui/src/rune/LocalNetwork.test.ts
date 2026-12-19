import { expect, it } from "vitest"
import { Effect } from "effect"
import { ShellCommand } from "@bark/protocol"
import { runeFlow, waitForPatch } from "./flow.ts"

it("asks before a sign-in page hands its answer to a command line tool on the computer, and keeps the Allow", () =>
	runeFlow(
		({ browser, chromium, overlay, click, capture }) =>
			Effect.gen(function* () {
				const tab = browser.openTab("https://signin.aws.amazon.com/", true, "Today")
				const page = browser.contentsOf(tab)!
				// The page has loaded the sign-in site, whose frame asks.
				yield* waitForPatch(() =>
					expect(browser.state().tabs.find((each) => each.id === tab)?.title).toBe(
						"signin.aws.amazon.com",
					),
				)
				capture("local-network-before")
				const answers = () => chromium.commands.filter((each) => each.op === "permission")
				chromium.emit({
					_tag: "Permission",
					id: page.id,
					serial: 1,
					permissions: ["LocalNetwork"],
					source: "https://signin.aws.amazon.com",
					mainFrame: true,
				})
				yield* waitForPatch(() =>
					expect([...overlay.nodes.values()].some((node) => node.attrs.label === "Allow")).toBe(
						true,
					),
				)
				capture("local-network-prompt")
				// Allow is armed a moment after the prompt shows, so a click meant for the page cannot answer it.
				yield* Effect.sleep("600 millis")
				yield* click("Allow")
				yield* waitForPatch(() =>
					expect(answers()).toEqual([{ op: "permission", id: page.id, serial: 1, value: true }]),
				)
				// The card has gone once it has slid away.
				yield* waitForPatch(() =>
					expect([...overlay.nodes.values()].some((node) => node.attrs.label === "Allow")).toBe(
						false,
					),
				)
				capture("local-network-allowed")
				browser.run(
					ShellCommand.cases.OpenSiteControls.make({
						anchor: { x: 400, y: 12, width: 24, height: 24 },
					}),
				)
				yield* waitForPatch(() => expect(browser.state().overlay?._tag).toBe("SiteControls"))
				yield* waitForPatch(() =>
					expect(
						[...overlay.nodes.values()].some((node) =>
							String(node.attrs.label).startsWith("Local network"),
						),
					).toBe(true),
				)
				capture("local-network-site-controls")
			}),
		// Chromium's pages ask for permissions; site controls list them.
		{ engines: ["Chromium"] },
	))
