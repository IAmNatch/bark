import { expect, it } from "vitest"
import { Effect } from "effect"
import { EDGE_HOLD_MS, WHEEL_LINE_POINTS } from "../space-switch.ts"
import { sidebarFavoriteWidth } from "../favorites-grid.ts"
import { runeFlow, waitForPatch } from "./flow.ts"

type Flow = Parameters<Parameters<typeof runeFlow>[0]>[0]

/** A second profile, made and left: the first is on screen and the second beside it. */
const twoProfiles = (flow: Flow) =>
	Effect.gen(function* () {
		const { browser, action } = flow
		const first = browser.state().activeProfileId
		action("NewProfile")
		yield* waitForPatch(() => expect(browser.state().profiles).toHaveLength(2))
		browser.run({ _tag: "CloseOverlay" })
		const second = browser.state().profiles.find((each) => each.id !== first)!.id
		browser.run({ _tag: "SelectProfile", id: first })
		yield* waitForPatch(() => expect(browser.state().activeProfileId).toBe(first))
		// The sidebar has both profiles' icons, the first one's lit, once its state has come.
		const name = browser.state().profiles.find((each) => each.id === first)!.name
		yield* waitForPatch(() => {
			const icons = [...flow.shell.nodes.values()].filter((n) =>
				n.attrs.class?.split(" ").includes("space"),
			)
			expect(icons).toHaveLength(2)
			expect(icons.find((n) => n.attrs.class?.includes("active"))?.attrs.label).toBe(name)
		})
		return { first, second }
	})

const nodeWith = (flow: Flow, test: (attrs: Readonly<Record<string, string>>) => boolean) =>
	waitForPatch(() => {
		const found = [...flow.shell.nodes.values()].find((n) => test(n.attrs))
		if (!found) throw new Error("Missing shell node")
		return found.id
	})

it("turns a sideways mouse wheel a line and more into the next profile, once per flick", () =>
	runeFlow((flow) =>
		Effect.gen(function* () {
			const { browser, shell, capture } = flow
			const { second } = yield* twoProfiles(flow)
			const viewport = yield* nodeWith(flow, (attrs) => attrs.class === "profile-viewport")
			capture("wheel-0-before")
			// A notch (one line) does nothing; a second within 50 ms goes over, and the rest of the flick waits.
			const notch = { id: viewport, kind: "swipe" as const, x: WHEEL_LINE_POINTS, y: 0, precise: false }
			expect(shell.input(notch)).toBe(true)
			expect(browser.state().activeProfileId).not.toBe(second)
			expect(shell.input(notch)).toBe(true)
			expect(shell.input(notch)).toBe(true)
			expect(shell.input(notch)).toBe(true)
			yield* waitForPatch(() => expect(browser.state().activeProfileId).toBe(second))
			capture("wheel-1-next")
			expect(browser.state().profiles).toHaveLength(2)
		}),
	))

it("slides to a profile from its icon and back from its shortcut, then rests on its pane alone", () =>
	runeFlow((flow) =>
		Effect.gen(function* () {
			const { browser, shell, action } = flow
			const { first, second } = yield* twoProfiles(flow)
			const track = () => {
				const node = [...shell.nodes.values()].find((n) => n.attrs.class === "profile-track")
				if (!node) throw new Error("Missing the profiles' track")
				return node
			}
			const rests = waitForPatch(() => expect(track().attrs).not.toHaveProperty("settle"))
			yield* rests
			const [one, two] = track().children
			const name = browser.state().profiles.find((each) => each.id === second)!.name
			const icon = yield* nodeWith(
				flow,
				(attrs) => attrs.label === name && attrs.class?.split(" ").includes("space") === true,
			)
			expect(shell.input({ id: icon, kind: "click" })).toBe(true)
			yield* waitForPatch(() =>
				expect(track().attrs).toMatchObject({ panes: `${one}:0 ${two}:1`, position: "1" }),
			)
			expect(browser.state().activeProfileId).toBe(second)
			yield* rests
			action("PreviousProfile")
			yield* waitForPatch(() =>
				expect(track().attrs).toMatchObject({ panes: `${one}:-1 ${two}:0`, position: "-1" }),
			)
			expect(browser.state().activeProfileId).toBe(first)
			yield* rests
		}),
	))

it("goes over to the next profile while a dragged tab is held at the sidebar's edge, and moves it there", () =>
	runeFlow(
		(flow) =>
			Effect.gen(function* () {
				const { browser, shell, capture } = flow
				const { second } = yield* twoProfiles(flow)
				const id = browser.openTab("https://travel.example/", true, "Today")
				const row = yield* nodeWith(flow, (attrs) => attrs.label === "travel.example")
				expect(shell.input({ id: row, kind: "dragstart" })).toBe(true)
				const edge = yield* nodeWith(
					flow,
					(attrs) => attrs.class?.startsWith("sidebar-edge-drop next") === true,
				)
				expect(shell.input({ id: edge, kind: "dragover", x: 2, y: 200 })).toBe(true)
				yield* waitForPatch(() => expect(shell.nodes.get(edge)?.attrs.class).toContain("held"))
				capture("edge-0-held")
				yield* Effect.sleep(`${EDGE_HOLD_MS + 150} millis`)
				yield* waitForPatch(() => expect(browser.state().activeProfileId).toBe(second))
				capture("edge-1-next-profile")
				const landed = yield* nodeWith(
					flow,
					(attrs) => attrs.class?.startsWith("sidebar-edge-drop previous") === true,
				)
				expect(shell.input({ id: landed, kind: "drop", x: 2, y: 200 })).toBe(true)
				yield* waitForPatch(() => {
					expect(browser.state().tabs.some((tab) => tab.url === "https://travel.example/")).toBe(
						true,
					)
					expect(browser.state().tabs.some((tab) => tab.id === id)).toBe(false)
				})
				capture("edge-2-moved")
			}),
		{ desktop: { ask: () => Effect.succeed(0) } },
	))

it("drags another profile's shared Favorite within the grid, and takes back the page its press opened", () =>
	runeFlow((flow) =>
		Effect.gen(function* () {
			const { browser, shell } = flow
			const { first, second } = yield* twoProfiles(flow)
			const a = browser.openTab("https://a.example/", true, "Favorite")
			const b = browser.openTab("https://b.example/", true, "Favorite")
			browser.run({ _tag: "SelectProfile", id: second })
			const c = browser.openTab("https://c.example/", true, "Favorite")
			browser.run({ _tag: "SetShareFavorites", enabled: true })
			expect(browser.state().sharedFavoriteOrder).toEqual([c, a, b])
			const name = browser.state().profiles.find((each) => each.id === first)!.name
			const tile = (label: string) =>
				nodeWith(flow, (attrs) => attrs.label === label && attrs.dragSource !== undefined)
			const shared = yield* tile(`b.example — Shared from ${name}`)
			// The host sends the click as the button goes down, then the drag that starts from it.
			expect(shell.input({ id: shared, kind: "click" })).toBe(true)
			yield* waitForPatch(() =>
				expect(browser.state().tabs.map((tab) => tab.url)).toContain("https://b.example/"),
			)
			const source = Number(shell.nodes.get(shared)!.attrs.dragSource)
			expect(shell.input({ id: source, kind: "dragstart" })).toBe(true)
			yield* waitForPatch(() => expect(browser.state().tabs.map((tab) => tab.id)).toEqual([c]))
			expect(browser.state().activeTabId).toBe(c)
			const withClass = (name: string) =>
				[...shell.nodes.values()].filter((n) => n.attrs.class?.split(" ").includes(name))
			// It is carried on a card as a tab of this profile's is, as wide as one of the three tiles.
			const sidebar = Number(withClass("sidebar")[0]?.attrs.width)
			yield* waitForPatch(() => {
				expect(withClass("drag-ghost-tile").map((n) => n.attrs.width)).toEqual([
					String(sidebarFavoriteWidth(3, sidebar)),
				])
				expect(shell.nodes.get(source)?.attrs.class).toContain("lifted")
			})
			const own = yield* tile("c.example")
			const over = { id: Number(shell.nodes.get(own)!.attrs.dragSource), x: 2, y: 10 }
			expect(shell.input({ ...over, kind: "dragover", rect: [0, 0, 52, 47] })).toBe(true)
			// In the grid already, it shows a line where it would land and no room is made for it.
			yield* waitForPatch(() => expect(shell.nodes.get(over.id)?.attrs.class).toContain("drop-before"))
			expect(withClass("favorite-gap")).toEqual([])
			expect(
				shell.input({
					id: Number(shell.nodes.get(own)!.attrs.dragSource),
					kind: "drop",
					x: 2,
					y: 10,
					rect: [0, 0, 52, 47],
				}),
			).toBe(true)
			shell.input({ id: source, kind: "dragend" })
			yield* waitForPatch(() => expect(browser.state().sharedFavoriteOrder).toEqual([b, c, a]))
			expect(browser.state().activeProfileId).toBe(second)
			yield* waitForPatch(() => expect(withClass("drag-ghost")).toEqual([]))
		}),
	))

it("makes room among every profile's shared Favorites for a Today tab, where it is dropped", () =>
	runeFlow((flow) =>
		Effect.gen(function* () {
			const { browser, shell } = flow
			const { second } = yield* twoProfiles(flow)
			const a = browser.openTab("https://a.example/", true, "Favorite")
			const b = browser.openTab("https://b.example/", true, "Favorite")
			browser.run({ _tag: "SelectProfile", id: second })
			const today = browser.openTab("https://today.example/", true, "Today")
			browser.run({ _tag: "SetShareFavorites", enabled: true })
			const row = yield* nodeWith(flow, (attrs) => attrs.label === "today.example")
			const tile = yield* nodeWith(
				flow,
				(attrs) => attrs.label?.startsWith("b.example — Shared") === true,
			)
			const target = Number(shell.nodes.get(tile)!.attrs.dragSource)
			const withClass = (name: string) =>
				[...shell.nodes.values()].find((n) => n.attrs.class?.split(" ").includes(name))
			expect(shell.input({ id: row, kind: "dragstart" })).toBe(true)
			expect(shell.input({ id: target, kind: "dragover", x: 2, y: 10, rect: [0, 0, 52, 47] })).toBe(
				true,
			)
			// This profile has no Favorite of its own: the room is between the other's two.
			const gap = yield* waitForPatch(() => {
				const found = withClass("favorite-gap")
				if (!found) throw new Error("No room was made")
				expect(withClass("drag-ghost-tile")?.attrs.width).toBe(
					String(sidebarFavoriteWidth(3, Number(withClass("sidebar")?.attrs.width))),
				)
				return found.id
			})
			const grid = [...shell.nodes.values()].find((n) => n.children.includes(gap))
			expect(grid?.children.indexOf(gap)).toBe(1)
			expect(shell.input({ id: gap, kind: "drop", x: 2, y: 10 })).toBe(true)
			shell.input({ id: row, kind: "dragend" })
			yield* waitForPatch(() => expect(browser.state().sharedFavoriteOrder).toEqual([a, today, b]))
			yield* waitForPatch(() => expect(withClass("drag-ghost")).toBeUndefined())
		}),
	))
