import { Effect, Option, Stream } from "effect"
import { TestClock } from "effect/testing"
import { TestHost } from "@effect/ui/testing"
import { expect, it } from "vitest"
import { makeDemo } from "../../../web/src/demo/shell.ts"
import { runPlay } from "../test-play.ts"
import type { Item } from "./Wire.ts"
import { mountBrowser, ShellBridge } from "./Web.ts"

const mount = Effect.gen(function* () {
	const bridge = yield* makeDemo(
		() => {},
		() => Effect.void,
	)
	const state = Stream.runHead(bridge.states).pipe(Effect.map(Option.getOrThrow))
	const nodes = new Map<number, Item>()
	const ui = yield* mountBrowser(
		({ put, drop }) => {
			for (const id of drop) nodes.delete(id)
			for (const item of put) nodes.set(item.id, item)
		},
		{ size: () => ({ width: 1120, height: 700 }), control: () => {} },
	).pipe(Effect.provideService(ShellBridge, bridge))
	yield* TestHost.settle
	const find = (name: string) => Array.from(nodes.values()).find((item) => item.attrs.label === name)!
	const click = (name: string) => ui.input("event " + JSON.stringify({ kind: "click", id: find(name).id }))
	return { state, nodes, ui, click }
})

it("routes one Rune canvas to the shell and its command bar", () =>
	runPlay(
		Effect.gen(function* () {
			const { state, nodes, ui, click } = yield* mount
			click("Journal")
			yield* TestHost.settle
			expect((yield* state).activeTabId).toBe("journal")
			click("New Tab")
			yield* TestHost.settle
			expect((yield* state).overlay?._tag).toBe("Palette")
			const overlay = nodes.get(nodes.get(0)!.children.at(-1)!)!
			expect(overlay.attrs.absolute).toBe("1")
			expect(overlay.children.length).toBeGreaterThan(0)
			ui.input('event {"kind":"keydown","id":0,"value":"Escape"}')
			yield* TestHost.settle
			expect((yield* state).overlay).toBeNull()
		}),
	))

it("slides the hidden sidebar over the document after an edge hover and keeps it through the slack", () =>
	runPlay(
		Effect.gen(function* () {
			const { state, nodes, ui, click } = yield* mount
			click("Hide Sidebar")
			yield* TestHost.settle
			expect((yield* state).sidebarVisible).toBe(false)
			const zone = (name: string) =>
				Array.from(nodes.values()).find((n) => n.attrs.class?.split(" ").includes(name))!
			const pointer = (kind: "pointerenter" | "pointerleave", name: string) =>
				ui.input("event " + JSON.stringify({ kind, id: zone(name).id, x: 2, y: 300 }))
			// A quick brush onto the page leaves the canvas, but stays inside the window.
			pointer("pointerenter", "edge-strip")
			yield* TestClock.adjust(40)
			pointer("pointerleave", "edge-strip")
			pointer("pointerleave", "edge-window")
			yield* TestClock.adjust(200)
			expect((yield* state).sidebarFloating).toBe(false)
			pointer("pointerenter", "edge-strip")
			yield* TestClock.adjust(200)
			yield* TestHost.settle
			expect((yield* state).sidebarFloating).toBe(true)
			expect(zone("floating").attrs.floating).toBe("5")
			ui.pagePointer(310, 300)
			yield* TestHost.settle
			expect((yield* state).sidebarFloating).toBe(true)
			ui.pagePointer(600, 300)
			yield* TestHost.settle
			expect((yield* state).sidebarFloating).toBe(false)
			click("Show Sidebar")
			yield* TestHost.settle
			expect((yield* state).sidebarVisible).toBe(true)
		}),
	))

it("opens Site Controls from the sidebar and dismisses its More menu separately", () =>
	runPlay(
		Effect.gen(function* () {
			const { state, nodes, ui, click } = yield* mount
			const escape = () => ui.input('event {"kind":"keydown","id":0,"value":"Escape"}')
			click("Site Controls")
			yield* TestHost.settle
			expect((yield* state).site?.origin).toBe("https://notes.example")
			expect((yield* state).overlay?._tag).toBe("SiteControls")
			expect([...nodes.values()].some((n) => n.attrs.class?.includes("site-popover"))).toBe(true)
			click("Zoom In")
			yield* TestHost.settle
			expect((yield* state).site?.zoom).toBe(110)
			click("More Site Controls")
			yield* TestHost.settle
			expect((yield* state).menu?.label).toBe("More Site Controls")
			escape()
			yield* TestHost.settle
			expect((yield* state).menu).toBeNull()
			expect((yield* state).overlay?._tag).toBe("SiteControls")
			escape()
			yield* TestHost.settle
			expect((yield* state).overlay).toBeNull()
		}),
	))
