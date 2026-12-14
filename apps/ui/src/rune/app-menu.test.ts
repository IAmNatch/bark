import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { actionAvailable, actionOf, actionSupported } from "@bark/protocol"
import { withBrowser } from "../../../shell/src/engine/portable/test-browser.ts"
import { appMenuOf, type NativeMenuItem } from "./app-menu.ts"

/** Every item, in submenus too. */
const everyItem = (items: ReadonlyArray<NativeMenuItem>): ReadonlyArray<NativeMenuItem> =>
	items.flatMap((item) => (item.kind === "submenu" ? [item, ...everyItem(item.items)] : [item]))

/** Whether a separator is at either end of `items` or beside another, at any depth. */
const straySeparator = (items: ReadonlyArray<NativeMenuItem>): boolean =>
	items.some(
		(item, at) =>
			(item.kind === "separator" &&
				(at === 0 || at === items.length - 1 || items[at - 1]?.kind === "separator")) ||
			(item.kind === "submenu" && straySeparator(item.items)),
	)

describe("Rune's menu bar", () => {
	it("is Bark's menus, of the actions this host runs, with their shortcuts and whether they can run now", () =>
		withBrowser(
			(browser) =>
				Effect.sync(() => {
					const state = browser.state()
					const menus = appMenuOf(state)
					expect(menus.map(({ title }) => title)).toEqual([
						"Bark",
						"File",
						"Edit",
						"View",
						"Profiles",
						"Tabs",
						"Archive",
						"Extensions",
						"Window",
						"Help",
					])
					expect(menus.map(({ special }) => special ?? null)).toEqual([
						"app",
						null,
						null,
						null,
						null,
						null,
						null,
						null,
						"window",
						"help",
					])
					const actions = menus
						.flatMap(({ items }) => everyItem(items))
						.flatMap((item) => (item.kind === "action" ? [item] : []))
					expect(actions.length).toBeGreaterThan(40)
					for (const item of actions) {
						expect(actionSupported(item.action, state)).toBe(true)
						expect(item.enabled).toBe(actionAvailable(item.action, state))
						expect(item.shortcut).toBe(actionOf(item.action).shortcut)
					}
					const ids = actions.map(({ action }) => action)
					// What the host said it cannot do is in no menu.
					expect(ids).not.toContain("CheckForUpdates")
					expect(ids).not.toContain("OpenDevTools")
					expect(ids).toEqual(
						expect.arrayContaining(["ToggleAgentControl", "InstallCommandLineTool"]),
					)
					expect(menus.some(({ items }) => straySeparator(items))).toBe(false)
				}),
			{ desktop: { unsupported: ["Updates"] } },
		))

	it("goes to each profile from its place, the one on screen ticked", () =>
		withBrowser((browser) =>
			Effect.sync(() => {
				const state = browser.state()
				const profiles = appMenuOf(state)
					.flatMap(({ items }) => everyItem(items))
					.find((item) => item.kind === "submenu" && item.title === "Go to Profile")
				expect(profiles?.kind === "submenu" && profiles.items).toEqual(
					state.profiles.slice(0, 9).map((each, index) => ({
						kind: "select",
						target: "profile",
						index,
						title: each.name,
						shortcut: `⌃${index + 1}`,
						checked: each.id === state.activeProfileId,
					})),
				)
			}),
		))

	it("names an action as it is now: agent control turned on or off", () =>
		withBrowser((browser) =>
			Effect.sync(() => {
				const titleOf = () =>
					appMenuOf(browser.state())
						.flatMap(({ items }) => everyItem(items))
						.find((item) => item.kind === "action" && item.action === "ToggleAgentControl")
				expect(titleOf()).toMatchObject({ title: "Turn On Agent Control" })
			}),
		))
})
