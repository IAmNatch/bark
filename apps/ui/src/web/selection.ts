import { Component, Mount } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"
/**
 * Takes the keyboard when its segment becomes the selected one while the keyboard is on another segment
 * of its group. An arrow key selects the next segment, and the selection comes back with the shell's next
 * state, so the keyboard follows it here.
 */
export const FollowSelection = Mount.make(
	"FollowSelection",
	{ args: { selected: Schema.Boolean } },
	(node: HTMLButtonElement, _args, changes) =>
		Stream.runForEach(changes, ({ selected }) =>
			Effect.sync(() => {
				const focused = document.activeElement
				if (selected && focused !== node && node.parentElement?.contains(focused) === true)
					node.focus()
			}),
		).pipe(Effect.as(Component.noop)),
)
