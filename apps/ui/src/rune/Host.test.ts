import { Renderer, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { UI } from "@mapletechlabs/tessera"
import { Effect, Fiber, Queue, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { runeHost, type Node, type Patch } from "./Host.ts"
import type { Item } from "./Wire.ts"

const IdsMessage = UiSchema.TaggedEnum({ Set: { shown: Schema.Boolean, id: Schema.String } })
const IdsDef = Html.component({
	name: "Ids",
	model: Schema.Struct({ shown: Schema.Boolean, id: Schema.String }),
	message: IdsMessage,
})
/** A paragraph with a DOM id, which can be renamed or taken away with everything around it. */
const Ids = IdsDef.make({
	init: () => ({ shown: true, id: "first" }),
	update: { Set: ($, { shown, id }) => $.evolve({ shown, id }) },
	view: (h, model) =>
		h.div.children(
			model.shown &&
				h.section.children(h.p.attr("id", model.id).children("Named"), h.span.attr("id", "other")),
		),
})

it("forgets a DOM id when its part is renamed or taken out of the tree", () =>
	Effect.gen(function* () {
		const host = runeHost(
			() => null,
			() => {},
			() => {},
		)
		const root = yield* Renderer.mount(Ids, {}, host.root).pipe(Effect.provide(host.layer))
		expect(host.indexed()).toBe(2)
		root.send(IdsMessage.Set({ shown: true, id: "second" }))
		yield* Effect.yieldNow
		expect(host.indexed()).toBe(2)
		root.send(IdsMessage.Set({ shown: false, id: "second" }))
		yield* Effect.yieldNow
		expect(host.indexed()).toBe(0)
	}).pipe(Effect.scoped, Effect.runPromise))

it("sends the whole tree again as a snapshot when the native side lost a patch", () =>
	Effect.gen(function* () {
		const patches: Array<Patch> = []
		const host = runeHost(
			() => null,
			(patch) => patches.push(patch),
			() => {},
		)
		yield* Renderer.mount(Ids, {}, host.root).pipe(Effect.provide(host.layer))
		const sent = new Set(patches.flatMap((patch) => patch.put.map((item) => item.id)))
		expect(patches.every((patch) => patch.snapshot === undefined)).toBe(true)
		patches.length = 0
		host.resync()
		expect(patches).toHaveLength(1)
		expect(patches[0]?.snapshot).toBe(true)
		// Every part the native side was sent is in it, though none of them changed.
		expect(new Set(patches[0]?.put.map((item) => item.id))).toEqual(sent)
		// After it, a patch is what changed again: here, nothing.
		host.refresh()
		expect(patches).toHaveLength(1)
	}).pipe(Effect.scoped, Effect.runPromise))

const KeptLabel = Html.component({
	name: "KeptLabel",
	model: Schema.Struct({}),
	message: Schema.Never,
}).make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) => h.section.children(h.p.attr("id", "lab").children("Kept")),
})

const LabelMode = Schema.Literals(["direct", "nested", "kept", "none"])
const AriaRefMessage = UiSchema.TaggedEnum({ Mode: { mode: LabelMode } })
const AriaRef = Html.component({
	name: "AriaRef",
	model: Schema.Struct({ mode: LabelMode }),
	message: AriaRefMessage,
}).make({
	init: () => ({ mode: "direct" as const }),
	update: { Mode: ($, { mode }) => $.evolve({ mode }) },
	view: (h, model) =>
		h.div.children(
			h.input.attr("aria-labelledby", "lab"),
			model.mode === "direct" && h.p.attr("id", "lab").children("Direct"),
			model.mode === "nested" && h.section.children(h.p.attr("id", "lab").children("Nested")),
			model.mode === "kept" && h.keepAlive((s) => KeptLabel(s, {})),
		),
})

it("re-emits ARIA referrers without stale labelledBy when a label, its subtree, or a kept child leaves", () =>
	Effect.gen(function* () {
		const tree = new Map<number, Item>()
		const apply = (patch: Patch) => {
			for (const id of patch.drop) tree.delete(id)
			for (const item of patch.put) tree.set(item.id, item)
		}
		const host = runeHost(
			() => null,
			apply,
			() => {},
		)
		const input = () => [...tree.values()].find((item) => item.tag === "input")
		const label = () => [...tree.values()].find((item) => item.tag === "p")

		const root = yield* Renderer.mount(AriaRef, {}, host.root).pipe(Effect.provide(host.layer))
		expect(input()?.attrs.labelledBy).toBe(String(label()?.id))

		// Direct label node removal clears labelledBy on the referring input.
		root.send(AriaRefMessage.Mode({ mode: "none" }))
		yield* Effect.yieldNow
		expect(label()).toBeUndefined()
		expect(input()?.attrs.labelledBy).toBeUndefined()

		// Mounting the label inside a wrapper subtree resolves labelledBy again.
		root.send(AriaRefMessage.Mode({ mode: "nested" }))
		yield* Effect.yieldNow
		expect(input()?.attrs.labelledBy).toBe(String(label()?.id))

		// Removing the wrapper subtree holding the label clears labelledBy.
		root.send(AriaRefMessage.Mode({ mode: "none" }))
		yield* Effect.yieldNow
		expect(label()).toBeUndefined()
		expect(input()?.attrs.labelledBy).toBeUndefined()

		// Mounting a keepAlive subtree resolves labelledBy, parking clears it, and unparking restores it.
		root.send(AriaRefMessage.Mode({ mode: "kept" }))
		yield* Effect.yieldNow
		expect(input()?.attrs.labelledBy).toBe(String(label()?.id))

		root.send(AriaRefMessage.Mode({ mode: "none" }))
		yield* Effect.yieldNow
		expect(label()).toBeUndefined()
		expect(input()?.attrs.labelledBy).toBeUndefined()

		root.send(AriaRefMessage.Mode({ mode: "kept" }))
		yield* Effect.yieldNow
		expect(input()?.attrs.labelledBy).toBe(String(label()?.id))
	}).pipe(Effect.scoped, Effect.runPromise))

it("names the active option in the first patch and tracks replacements while the list is parked", () =>
	Effect.gen(function* () {
		const rune = runeHost(
			() => null,
			() => {},
			() => {},
		)
		const host: Renderer.Host<Node> = (yield* Renderer.Renderer.pipe(Effect.provide(rune.layer))).host
		const field = host.createElement("ts:searchField", {})
		const list = host.createElement("ts:list", {})
		host.setProp(list, "role", "listbox")
		host.insertBefore(rune.root, field, undefined)
		host.insertBefore(rune.root, list, undefined)
		const addRow = () => {
			const row = host.createElement("ts:item", {})
			host.setProp(row, "current", true)
			host.insertBefore(list, row, undefined)
			return row
		}
		const first = addRow()
		host.commit?.()
		const editor = field.children.flatMap((n) => n.children).find((n) => n.tag === "input")!
		expect(editor.item?.attrs.active).toBe(String(first.children[0]!.id))
		host.insertBefore(host.createContainer!(), list, undefined)
		host.commit?.()
		expect(editor.item?.attrs.active).toBeUndefined()
		host.remove(first)
		const next = addRow()
		host.insertBefore(rune.root, list, undefined)
		host.commit?.()
		expect(editor.item?.attrs.active).toBe(String(next.children[0]!.id))
	}).pipe(Effect.runPromise))

it("checks focus and selection against the matching live Rune editor and cancels stale requests", () =>
	Effect.gen(function* () {
		const controls = yield* Queue.unbounded<string>()
		const rune = runeHost(
			() => null,
			() => {},
			() => {},
			{
				size: () => ({ width: 800, height: 600 }),
				control: (_, data) => Queue.offerUnsafe(controls, data),
			},
		)
		yield* Effect.gen(function* () {
			const host: Renderer.Host<Node> = (yield* Renderer.Renderer).host
			const commands = yield* UI.Host
			const field = host.createElement("ts:textField", {})
			host.setProp(field, "value", { text: "a🌲bc", rev: 0, edit: 1 })
			host.setProp(field, "secret", true)
			host.insertBefore(rune.root, field, undefined)
			host.commit?.()
			const editor = field.children.find((n) => n.tag === "input")!
			expect(editor.item?.attrs.type).toBe("password")
			const id = editor.id
			const select = commands.selectChecked!(field, { start: 1, end: 3 })
			const focus = commands.focusChecked!(field, true)
			const answer = (request: string, end: number) =>
				rune.input({ id, kind: "fieldReply", request, focused: true, start: 1, end })
			expect((yield* commands.selectChecked!(field, { start: -1, end: 3 })).kind).toBe("refused")
			expect((yield* commands.selectChecked!(field, { start: 1, end: 6 })).kind).toBe("refused")
			const first = yield* Effect.forkChild(select)
			const [source, request, start, end] = (yield* Queue.take(controls)).split(" ")
			expect([source, start, end]).toEqual([String(id), "1", "3"])
			expect(rune.input({ id: field.id, kind: "fieldReply", request, focused: true })).toBe(false)
			expect(answer(request!, 5)).toBe(true)
			expect((yield* Fiber.join(first)).kind).toBe("refused")
			const second = yield* Effect.forkChild(select)
			const next = (yield* Queue.take(controls)).split(" ")[1]!
			expect(answer(request!, 3)).toBe(false)
			expect(answer(next, 3)).toBe(true)
			expect(yield* Fiber.join(second)).toEqual({
				kind: "applied",
				observed: { focused: true, start: 1, end: 3 },
			})
			expect(answer(next, 3)).toBe(false)

			const waiting = yield* Effect.forkChild(focus)
			yield* Queue.take(controls)
			const latest = yield* Effect.forkChild(focus)
			const token = (yield* Queue.take(controls)).split(" ")[1]!
			expect((yield* Fiber.join(waiting)).kind).toBe("cancelled")
			host.insertBefore(host.createContainer!(), field, undefined)
			host.commit?.()
			expect((yield* Fiber.join(latest)).kind).toBe("cancelled")
			expect((yield* focus).kind).toBe("refused")
			host.insertBefore(rune.root, field, undefined)
			host.commit?.()
			expect(answer(token, 3)).toBe(false)
			const restored = yield* Effect.forkChild(focus)
			yield* Queue.take(controls)
			yield* TestClock.adjust(2500)
			expect((yield* Fiber.join(restored)).kind).toBe("timedOut")
			const closing = yield* Effect.forkChild(focus)
			yield* Queue.take(controls)
			rune.dispose()
			expect((yield* Fiber.join(closing)).kind).toBe("cancelled")
			expect((yield* focus).kind).toBe("cancelled")
		}).pipe(Effect.provide(rune.layer))
	}).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))
