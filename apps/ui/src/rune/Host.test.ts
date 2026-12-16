import { Renderer, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { runeHost, type Patch } from "./Host.ts"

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
