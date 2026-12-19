import { Command, Component, type Renderer } from "@effect/ui"
import { TesseraCommand } from "@mapletechlabs/tessera"

// These are one-shot requests after the field is rendered. A refusal (for instance,
// a sheet that already closed) must never refocus it or trigger another action.
export const focusField = (ref: Renderer.Ref<unknown>) =>
	TesseraCommand.SetFocusChecked.make({ ref, focused: true }).pipe(Command.as(Component.noop))

export const selectField = (ref: Renderer.Ref<unknown>, end: number) =>
	TesseraCommand.SelectChecked.make({ ref, start: 0, end }).pipe(Command.as(Component.noop))
