import type { Style } from "@bark/mod-ui/style"
import type { Html } from "@effect/ui/html"

// Only the legacy web entry installs DOM behavior. Rune owns gestures, graphics
// and widget lifetimes directly and consumes the original Bark style tokens.
type Web = typeof import("./web/adapter.ts")
export let web: Web | undefined
export const installWeb = (adapter: Web) => {
	web = adapter
}
export function webOnly<E extends F, F>(element: E, apply: (element: E, adapter: Web) => F): NoInfer<F> {
	return web ? apply(element, web) : element
}
export interface OrbLook {
	readonly color: string
	readonly light: boolean
}
export const AgentOrb = <M>(h: Html.H<M>, look: OrbLook) =>
	web ? web.AgentOrb(h, look) : h.span.class("agent-orb").attr("aria-hidden", "true")
export const styled = <E>(
	element: { style: (s: Html.Style) => E; attr: (key: string, value: string) => E },
	style: Style,
): E => (web ? web.styled(element, style) : element.attr("bark-style", JSON.stringify(style)))
// The callback is lazy. A native render never computes a web declaration.
export function webStyle<E extends { style: (style: Html.Style) => E }>(
	node: E,
	build: (paint: Web["styles"]) => Html.Style,
): E {
	return web ? web.decorate(node, build(web.styles)) : node
}
