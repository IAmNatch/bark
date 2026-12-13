/** Exercise Rune's actual hit testing, capture, scrolling layout and event serialization offscreen. */
import { ProfileId, SplitId, TabId } from "@bark/protocol"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Queue, Schema } from "effect"
import { TestShell, testShell } from "../test-shell.ts"
import { sidebar, selected } from "./fixture.ts"
import { offscreenInput } from "./offscreen.ts"
import { mountShell } from "./Shell.ts"
import { Input, type Patch } from "./Host.ts"

const binary = join(import.meta.dirname, "../../../shell/dist/rune/release/bark-rune")
const compact = Effect.gen(function* () {
	const shell = yield* TestShell
	const patches = yield* Queue.unbounded<Patch>()
	yield* mountShell((p) => Queue.offerUnsafe(patches, p))
	const initial = yield* Queue.take(patches)
	const base = sidebar(40)
	const state = selected(
		{
			...base,
			windowButtons: "FullScreen",
			tabs: base.tabs.map((tab, i) => ({ ...tab, zone: i < 32 ? "Favorite" : "Today" })),
		},
		"32",
	)
	const profile = state.profiles[0]
	assert.ok(profile)
	const others = Array.from({ length: 10 }, (_, i) => ({
		...profile,
		id: ProfileId.make("p" + i),
		name: "Profile " + i,
		activeTabId: null,
		tabs: [],
	}))
	yield* shell.state({ ...state, profiles: [...state.profiles, ...others] })
	const patch = yield* Queue.take(patches)
	const probe = offscreenInput(binary)
	probe.update(initial)
	probe.update(patch)
	for (const name of ["Document 32", "Close", "Downloads", "New"]) {
		const item = patch.put.find((item) => item.attrs.label === name)
		assert.ok(item, name)
		probe.click(item.id, { width: 540, height: 362 })
	}
}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("10 seconds"))
await Effect.runPromise(compact)

const sample = Effect.gen(function* () {
	const shell = yield* TestShell
	const patches = yield* Queue.unbounded<Patch>()
	yield* mountShell((p) => Queue.offerUnsafe(patches, p))
	const initial = yield* Queue.take(patches)
	const state = sidebar(100)
	const tabs = state.tabs.map((tab, i) => ({
		...tab,
		zone: i < 4 ? ("Favorite" as const) : i < 7 ? ("Pinned" as const) : tab.zone,
	}))
	yield* shell.state(
		selected(
			{
				...state,
				tabs,
				splits: [
					{ id: SplitId.make("s"), tabs: [TabId.make("4"), TabId.make("5")], sizes: [0.5, 0.5] },
				],
			},
			"4",
		),
	)
	return [initial, yield* Queue.take(patches)]
}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("3 seconds"))
const patches = await Effect.runPromise(sample)
const items = patches.flatMap((p) => p.put).reverse()
const key = (name: string) => {
	const item = items.find((n) => n.attrs.label === name || n.attrs.class === name)
	assert.ok(item, name)
	return String(item.id)
}
const tab = key("Document 8")
const script = [
	{ t: 0.01, type: "wheel", key: tab, dx: -45 },
	{ t: 0.1, type: "tap", key: tab, button: "middle" },
	{ t: 0.3, type: "tap", key: tab, button: "secondary" },
	{ t: 0.5, type: "drag", key: tab, dy: 48, dur: 0.25 },
	{ t: 0.9, type: "drag", key: key("sidebar-edge"), dx: 20, dur: 0.12 },
	{ t: 1.2, type: "tap", key: key("New") },
	{ t: 1.4, type: "tap", key: key("Document 2") },
	{ t: 1.6, type: "drag", key: key("split-divider"), dx: 14, dur: 0.12 },
	{ t: 1.9, type: "drag", key: tab, dx: 610, dur: 0.25 },
]
const dir = mkdtempSync(join(tmpdir(), "bark-rune-"))
try {
	const path = join(dir, "input.json")
	writeFileSync(path, JSON.stringify(script))
	const result = spawnSync(
		binary,
		[
			"--fixture",
			"--script",
			path,
			"--size",
			"820x650",
			"--scale",
			"1",
			"--tree",
			join(dir, "scene.json"),
		],
		{ input: patches.map((p) => JSON.stringify(p)).join("\n") + "\n", encoding: "utf8" },
	)
	assert.equal(result.status, 0, result.stderr)
	const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Input))
	const events = result.stdout
		.split("\n")
		.filter((l) => l.startsWith("event "))
		.map((l) => decode(l.slice(6)))
	const heard = (kind: string) => events.find((e) => e.kind === kind)
	const row = (button: string) => Number(items.find((n) => String(n.id) === button)?.attrs.dragSource)
	for (const kind of ["mouseup", "contextmenu", "dragstart", "dragend"])
		assert.equal(heard(kind)?.id, row(tab), kind)
	assert.equal(heard("drop")?.id, row(key("Document 9")))
	const edge = events.find((e) => e.kind === "drop" && e.value === "split-panes")
	assert.equal(edge?.id, Number(key("split-panes")))
	assert.equal(edge?.rect?.[2], 552)
	assert.ok(edge?.x && edge.x > 0.7 * 552)
	assert.equal(heard("resizeEnd")?.x, 20)
	assert.equal(heard("splitEnd")?.x, 14)
	assert.equal(heard("splitEnd")?.width, 552)
	assert.equal(heard("swipe")?.x, 45)
	const clicks = events.filter((e) => e.kind === "click")
	assert.deepEqual(
		clicks.map((e) => e.id),
		[Number(key("New")), Number(key("Document 2"))],
	)
	assert.deepEqual(clicks[0]?.rect, [222, 610, 28, 28])
	console.log(
		"Rune hit testing passed for tab menus, middle clicks, reordering, sidebar resizing, menu anchors, crowded sidebars, fullscreen controls, swipes, split dividers and drag-to-split",
	)
} finally {
	rmSync(dir, { recursive: true, force: true })
}
