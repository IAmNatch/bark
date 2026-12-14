import { Renderer, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { runeHost } from "./Host.ts"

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
