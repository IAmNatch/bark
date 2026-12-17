import { Renderer, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { runeHost, type Patch } from "./Host.ts"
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
