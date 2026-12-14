import type { Style } from "@bark/mod-ui/style"
import type { Html } from "@effect/ui/html"

// Rune draws named parts and reads the Bark style tokens a part carries in its attributes.
export const AgentOrb = <M>(h: Html.H<M>) => h.span.class("agent-orb").attr("aria-hidden", "true")
export const styled = <E>(element: { attr: (key: string, value: string) => E }, style: Style): E =>
	element.attr("bark-style", JSON.stringify(style))
// The colours a part is painted in when they are its own and not the theme's.
export const tinted = <E extends { attr: (key: string, value: string) => E }>(
	node: E,
	colors: ReadonlyArray<string>,
): E => node.attr("bark-tint", colors.join(","))
