/** Run a real Tessera mod through the isolated JSCore helper and Rune hit testing. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { Effect, Queue, Schema } from "effect"
import type { ModView } from "@bark/protocol"
import { TestShell, testShell } from "../test-shell.ts"
import { sidebar } from "./fixture.ts"
import { mountShell } from "./Shell.ts"
import type { Patch } from "./Host.ts"
import { offscreenInput } from "./offscreen.ts"
import { helperProcess } from "./Widgets.ts"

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
	}, dir)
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

// Hold events across tree changes on the real helper's pipe. The button keeps
// its listener while the checkbox loses and regains its own on the same part.
const routes = Effect.gen(function* () {
	const lines = yield* Queue.unbounded<string>()
	const helper = helperProcess(dir)({
		line: (line) => Queue.offerUnsafe(lines, line),
		gone: () => Queue.offerUnsafe(lines, "helper exited"),
	})
	yield* Effect.addFinalizer(() => Effect.sync(helper.kill))
	const send = <T>(message: T) => assert.ok(helper.write(JSON.stringify(message)))
	const tree = Schema.decodeUnknownEffect(
		Schema.fromJsonString(
			Schema.Struct({
				type: Schema.Literal("tree"),
				parts: Schema.Array(
					Schema.Struct({
						id: Schema.Int,
						tag: Schema.String,
						events: Schema.Array(Schema.String),
						attrs: Schema.Record(Schema.String, Schema.String),
					}),
				),
			}),
		),
	)
	const next = Effect.gen(function* () {
		const { parts } = yield* tree(yield* Queue.take(lines))
		const button = parts.find((p) => p.tag === "ts:button")
		const toggle = parts.find((p) => p.tag === "ts:toggle")
		assert.ok(button && toggle)
		return { button, toggle }
	})
	send({
		_tag: "start",
		route: { surface: "sidebar", command: "" },
		data: { status: "Ready", rows: [], shared: null },
		source: `
			const { UI, Schema, UiSchema, Mod } = Bark
			const M = UiSchema.TaggedEnum({ Changed: { checked: Schema.Boolean }, Flip: {} })
			const Widget = UI.component({
				name: "BridgeCheck", model: Schema.Struct({ listening: Schema.Boolean, changes: Schema.String }), message: M,
			}).make({
				init: () => ({ listening: true, changes: "" }),
				update: {
					Changed: ($, { checked }) => $.evolve({ changes: $.model.changes + checked }),
					Flip: $ => $.evolve({ listening: !$.model.listening }),
				},
				view: (h, m) => {
					const choice = h.toggle.style("checkbox").checked(true).indeterminate(true).label(m.changes)
					return h.stack.children(
						h.button.label("Flip").on("press", () => M.Flip()),
						m.listening ? choice.on("change", ({ checked }) => M.Changed({ checked })) : choice,
					)
				},
			})
			Mod.screen(Widget).pipe(Mod.run)
		`,
	})
	const { button, toggle } = yield* next
	const flip = (observed: number) => send({ _tag: "event", kind: "click", id: button.id, observed })
	flip(1)
	assert.deepEqual((yield* next).toggle.events, [])
	flip(1)
	const restored = (yield* next).toggle
	assert.equal(restored.id, toggle.id)
	assert.deepEqual(restored.events, ["change"])
	for (const observed of [0, 1, 2, 100, 3]) send({ _tag: "event", kind: "change", id: toggle.id, observed })
	assert.equal((yield* next).toggle.attrs.label, "true")
	flip(4)
	const final = (yield* next).toggle
	assert.deepEqual(final.events, [])
	assert.equal(final.attrs.label, "true")
	console.log("Native widget accepted a stable route and rejected stale and future checkbox events")
}).pipe(Effect.scoped, Effect.timeout("8 seconds"))
await Effect.runPromise(routes)
