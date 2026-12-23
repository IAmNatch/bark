/** Run a real Tessera mod through the isolated JSCore helper and Rune hit testing. */
import { helperProcess } from "./HelperProcess.ts"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { Effect, Queue } from "effect"
import type { ModView } from "@bark/protocol"
import { TestShell, testShell } from "../test-shell.ts"
import { sidebar } from "./fixture.ts"
import { mountShell } from "./Shell.ts"
import type { Patch } from "./Host.ts"
import { offscreenInput } from "./offscreen.ts"

const dir = join(import.meta.dirname, "../../../shell/dist/rune")
const source = execFileSync(
	"bun",
	[
		"build",
		join(import.meta.dirname, "../../../../packages/mod-ui/examples/weather/widget.ts"),
		"--format",
		"iife",
		"--target",
		"browser",
	],
	{ encoding: "utf8" },
)
const state = sidebar(10)
const widget = (id: string, source: string, temperature: number): ModView => ({
	manifest: { manifestVersion: 1, id, name: id, sidebar: { widget: { height: 86, source } } },
	enabled: true,
	instance: id,
	status: "Ready",
	rows: [{ text: String(temperature), url: null }],
})
const run = Effect.gen(function* () {
	const shell = yield* TestShell
	const replay = offscreenInput(join(dir, "release/bark-rune"))
	const patches = yield* Queue.unbounded<Patch>()
	const items = new Map<number, Patch["put"][number]>()
	const input = yield* mountShell((p) => {
		replay.update(p)
		Queue.offerUnsafe(patches, p)
	}, helperProcess(dir))
	const until = (f: () => boolean) =>
		Effect.gen(function* () {
			while (!f()) {
				const p = yield* Queue.take(patches)
				for (const id of p.drop) items.delete(id)
				for (const item of p.put) items.set(item.id, item)
			}
		})
	const hasText = (value: string) => [...items.values()].some((n) => n.text === value)
	const weather = (temp: number) => widget("weather", source, temp)
	yield* shell.state({ ...state, mods: [weather(12)] })
	yield* until(() => hasText("12°C"))
	const toggle = [...items.values()].find((n) => n.attrs.label === "Fahrenheit")
	assert.ok(toggle)
	assert.equal(toggle.attrs.switch, "off")
	const hit = replay.click(toggle.id, { width: 1440, height: 900 })
	assert.ok(input(hit))
	yield* until(() => hasText("54°F"))
	assert.equal(items.get(toggle.id)?.attrs.switch, "on")
	yield* shell.state({ ...state, mods: [weather(20)] })
	yield* until(() => hasText("68°F"))
	yield* shell.state({ ...state, mods: [] })
	yield* until(() => !items.has(toggle.id))
	assert.equal(input(hit), false, "a late click must not reach an unmounted widget")
	const bad = widget(
		"broken",
		'__post(JSON.stringify({type:"tree",parts:[{id:1,parent:1,tag:"button",attrs:{},events:[]}]}))',
		0,
	)
	yield* shell.state({ ...state, mods: [bad, weather(5)] })
	yield* until(() => hasText("Widget unavailable") && hasText("5°C"))
	console.log("Native Weather toggle, live data, stale input and malformed mod isolation passed")
}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("8 seconds"))
await Effect.runPromise(run)
