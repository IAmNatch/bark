import { WebHost } from "@mapletechlabs/tessera/web/host"
import { loop, mark, onShow, stop } from "@mapletechlabs/tessera/web/motion"
import {
	definePrimitive,
	flag,
	option,
	part,
	webPrimitivesLayer,
} from "@mapletechlabs/tessera/web/primitives"
import { glyph, webIconsLayer } from "@mapletechlabs/tessera/ui/web/icons"
import { tablerIcons } from "@mapletechlabs/tessera/ui/web/tabler"
import { ariaKeys } from "@mapletechlabs/tessera/ui/web/primitives/aria-keys"
import { ensureStyles } from "@mapletechlabs/tessera/ui/web/primitives/controls/styles"
import { ensureChoiceStyles } from "@mapletechlabs/tessera/ui/web/primitives/controls/choice-styles"
import { ensureStyles as ensureTextStyles } from "@mapletechlabs/tessera/ui/web/primitives/content/styles"
import { spinner } from "@mapletechlabs/tessera/ui/web/primitives/overlays/spinner"
import { wave } from "@mapletechlabs/tessera/ui/web/primitives/overlays/wave"
import { hazel } from "@mapletechlabs/tessera/ui/hazel"
import { Layer } from "effect"

export { keys, UI, type Elements } from "./controls.ts"

const attribute = (node: HTMLElement, name: string, value: unknown) => {
	if (typeof value === "string" && value) node.setAttribute(name, value)
	else node.removeAttribute(name)
}
const renderers = (["box", "text", "pressable", "image"] as const).map((kind) =>
	definePrimitive(kind, ({ document, self, props = {} }) => {
		ensureStyles(document)
		ensureChoiceStyles(document)
		ensureTextStyles(document)
		const toggle = props.recipe === "toggle"
		const button = (kind === "pressable" && !toggle) || props.part === "control"
		const tag = button
			? "button"
			: props.src
				? "img"
				: props.part === "shortcut"
					? "kbd"
					: (kind === "box" && !props.part && props.recipe !== "badge") || toggle
						? "div"
						: "span"
		const node = props.spinner ? spinner(document, String(props.part)) : document.createElement(tag)
		if (props.spinner === "spinner") wave(document, node)
		if (tag === "img") node.setAttribute("alt", "")
		if (button) node.setAttribute("type", "button")
		if (props.recipe === "divider") node.setAttribute("role", "separator")
		if (props.recipe === "spacer" || kind === "image") node.setAttribute("aria-hidden", "true")
		if (props.part === "control") node.dataset.tsFocus = ""
		const fill = props.part === "track" ? part(document, "span", "fill") : undefined
		if (fill) node.append(fill)
		const state = { ...props }
		const primitive = self(node, (name, value) => {
			state[name] = value
			const text = typeof value === "string" ? value : undefined
			switch (name) {
				case "recipe":
					attribute(node, "data-ts", value)
					break
				case "part":
					attribute(node, "data-ts-part", value)
					break
				case "words":
					node.textContent = text ?? ""
					break
				case "glyph":
					glyph(node, text)
					break
				case "src":
					attribute(node, "src", value)
					break
				case "title":
					attribute(node, name, value)
					break
				case "bars":
					if (value && props.standalone) {
						node.removeAttribute("aria-hidden")
						node.setAttribute("role", "img")
						node.setAttribute("aria-label", String(value) + " severity")
					}
					node.toggleAttribute("data-bars", !!value)
					node.replaceChildren(
						...(value ? Array.from({ length: 3 }, () => document.createElement("span")) : []),
					)
					break
				case "spinner":
					break
				case "entering":
					if (value) mark(node, "enter")
					break
				case "label":
					attribute(node, "aria-label", value)
					if (props.recipe === "divider") flag(node, "labelled", !!value)
					break
				case "description":
					attribute(node, "aria-description", value)
					break
				case "shortcut":
					attribute(node, "aria-keyshortcuts", text && ariaKeys(text))
					break
				case "disabled":
					if (button) node.toggleAttribute("disabled", !!value)
					flag(node, name, value)
					break
				case "loading":
					flag(node, name, value)
					attribute(node, "aria-busy", value && "true")
					attribute(node, "aria-disabled", value && "true")
					break
				case "checked":
					flag(node, "selected", value)
					break
				case "meter":
				case "fraction":
				case "waiting":
					if (fill) {
						loop(fill, !!state.waiting)
						const fraction = Number(state.fraction)
						fill.style.background =
							state.meter && fraction >= 1
								? `var(--ts-color-chart-${fraction >= 1.2 ? "churn" : "contraction"})`
								: ""
						fill.style.width = state.waiting
							? "40%"
							: Math.round(Math.min(1, Math.max(0, fraction)) * 100) + "%"
					}
					break
				default: {
					const hook =
						name === "autoFocus"
							? "autofocus"
							: name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())
					if (typeof value === "boolean") flag(node, hook, value)
					else option(node, hook, value)
				}
			}
			if (props.part === "control") {
				node.setAttribute("role", state.check ? "checkbox" : "switch")
				node.setAttribute(
					"aria-checked",
					state.check && state.mixed ? "mixed" : String(!!state.checked),
				)
			}
			if (props.recipe === "button") {
				attribute(
					node,
					"aria-pressed",
					(state.selected || state.toggle || state.variant === "chip") && String(!!state.selected),
				)
				if (state.removable) node.setAttribute("aria-keyshortcuts", "Delete")
				else if (!state.shortcut) node.removeAttribute("aria-keyshortcuts")
			}
			if (props.recipe === "progress") {
				attribute(node, "aria-hidden", state.appearance === "inline" && !state.label && "true")
				const meter = state.appearance === "meter"
				const spin = state.appearance === "spinner" || state.appearance === "inline"
				node.setAttribute("role", meter ? "meter" : "progressbar")
				node.setAttribute("aria-valuemin", "0")
				node.setAttribute("aria-valuemax", "100")
				const percent = Math.round(Number(state.value ?? 0) * 100)
				attribute(
					node,
					"aria-valuenow",
					!spin &&
						!state.indeterminate &&
						String(meter ? percent : Math.max(0, Math.min(100, percent))),
				)
				if (name === "appearance") {
					if (state.appearance === "spinner") onShow(node, "enter")
					else stop(node, "enter")
				}
			}
		})
		if (kind === "pressable") {
			// Own both actions so the delegated press cannot also fire for a remove or a busy button.
			Object.assign(primitive, { handlesPress: true })
			const send = (name: "press" | "remove") => {
				const events = primitive.events
				const handler = events?.handlers[name]
				return events && handler !== undefined && events.dispatch(name, handler, {})
			}
			node.addEventListener("click", (event) => {
				const mark =
					event.target instanceof Element && event.target.closest('[data-ts-part="remove"]')
				if (!state.loading && !state.disabled && !mark) {
					send("press")
					return
				}
				event.preventDefault()
				event.stopImmediatePropagation()
				if (mark && !state.loading && !state.disabled) send("remove")
			})
			node.addEventListener("keydown", (event) => {
				if (
					event instanceof KeyboardEvent &&
					state.removable &&
					!state.loading &&
					!state.disabled &&
					(event.key === "Delete" || event.key === "Backspace") &&
					send("remove")
				)
					event.preventDefault()
			})
		}
		return primitive
	}),
)
export const makeHostLayer = (doc?: Document) =>
	WebHost.layer({ designSystem: hazel, document: doc }).pipe(
		Layer.provide(
			Layer.merge(webPrimitivesLayer(renderers).pipe(Layer.orDie), webIconsLayer(tablerIcons)),
		),
	)
export const hostLayer = makeHostLayer()
