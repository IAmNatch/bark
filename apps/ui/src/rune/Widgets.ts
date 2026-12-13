import { spawn } from "node:child_process"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { MOD_STATE_LIMIT, ShellCommand, type ModView, type BrowserState } from "@bark/protocol"
import { Style } from "@bark/mod-ui/style"
import { Equal, Option, Schema } from "effect"
import { nativeStyle, type ShellStyle } from "./Styles.ts"
import type { Node, Input } from "./Host.ts"

// The helper never chooses a native ID, an action, an owner, a glyph path or
// a screen position. Accept a bounded preorder tree within the assigned box.
const id = Schema.Int.check(Schema.isGreaterThan(0))
const Part = Schema.Struct({
	id,
	parent: Schema.Int,
	tag: Schema.String,
	text: Schema.optional(Schema.String),
	attrs: Schema.Record(Schema.String, Schema.String),
	events: Schema.Array(Schema.String),
})
type Part = typeof Part.Type
const decode = Schema.decodeUnknownOption(
	Schema.fromJsonString(
		Schema.Union([
			Schema.Struct({
				type: Schema.Literal("tree"),
				parts: Schema.Array(Part).check(Schema.isMaxLength(512)),
			}),
			Schema.Struct({
				type: Schema.Literal("state"),
				value: Schema.String.check(Schema.isMaxLength(MOD_STATE_LIMIT)),
			}),
			Schema.Struct({
				type: Schema.Literal("control"),
				action: Schema.Literals(["focus", "blur", "select", "scroll"]),
				id,
			}),
			Schema.Struct({ type: Schema.Literal("failed") }),
		]),
	),
)
const styleOf = Schema.decodeUnknownOption(Schema.fromJsonString(Style))
const button: ShellStyle = {
	layout: "row",
	align: "center",
	justify: "center",
	font: "label",
	height: 28,
	radius: 7,
	inset: [0, 8, 0, 8],
	gap: 5,
	background: "key",
	hover: "hover",
	press: "pressed",
}
const row: ShellStyle = { layout: "row", align: "center", gap: 6 }
const recipes = new Map<string, ShellStyle>([
	["bk-stack", { gap: 6 }],
	["bk-row", row],
	["bk-actions", row],
	["bk-item", row],
	["bk-list", { gap: 4 }],
	["bk-card", { background: "card", padding: 8, radius: 9, gap: 6 }],
	["bk-title", { font: "heading" }],
	["bk-caption", { font: "caption", foreground: "muted" }],
	["bk-badge", { font: "small", background: "field", radius: 6, inset: [2, 6, 2, 6] }],
	["bk-key", { font: "small", foreground: "muted" }],
	["bk-compact", { ...button, inset: undefined, expand: true }],
	["bk-primary", { background: "text", foreground: "palette", expand: true }],
	["bk-switch", { ...row, height: 28, hover: "hover", radius: 6 }],
	["bk-track", { width: 28, height: 16, radius: 8 }],
	["bk-spacer", { expand: true }],
	["bk-divider", { height: 1, background: "line" }],
	["bk-field", { height: 28, background: "field", padding: 5, radius: 6 }],
	["bk-menu", { gap: 3, padding: 4 }],
	["bk-progress", { height: 5, radius: 3, background: "line" }],
])
const font = Schema.is(Schema.Literals(["display", "metric", "heading", "body", "label", "caption", "small"]))
function appearance(p: Part, parent: Record<string, string>, expanded: boolean, bar: boolean) {
	const { attrs: a, tag } = p
	const names = (a.class ?? "").split(" ")
	const has = (name: string) => names.includes(name)
	const isButton = tag === "button" || tag === "summary" || tag === "hz:button" || tag === "hz:toggle"
	const style: ShellStyle = isButton ? { ...button } : {}
	for (const name of names) Object.assign(style, recipes.get(name))
	if (tag === "hz:stack")
		Object.assign(style, {
			layout: a.axis === "horizontal" ? "row" : "column",
			gap: a.density === "compact" ? 4 : a.density === "snug" ? 6 : 10,
			align: a.align === "center" ? "center" : "stretch",
		})
	if (tag === "hz:text" && font(a.role)) Object.assign(style, { font: a.role })
	if (tag === "hz:badge") Object.assign(style, recipes.get("bk-badge"))
	if (tag === "hz:button" && (!a.variant || a.variant === "primary" || a.selected === "true"))
		Object.assign(style, { background: "text", foreground: "palette" })
	if (tag === "hz:toggle") Object.assign(style, recipes.get("bk-switch"))
	if (a.tone === "muted") Object.assign(style, { foreground: "muted" })
	if (tag === "hz:spacer") Object.assign(style, { expand: true })
	if (tag === "hr" || tag === "hz:divider") Object.assign(style, recipes.get("bk-divider"))
	if (tag === "hz:progress") Object.assign(style, recipes.get("bk-progress"))
	if (a["bark-style"]) {
		const parsed = styleOf(a["bark-style"])
		if (
			Option.isSome(parsed) &&
			Object.values(parsed.value).every((v) => typeof v !== "number" || v <= 2048)
		)
			Object.assign(style, parsed.value)
	}
	const out = nativeStyle(style, bar)
	for (const name of ["size", "weight", "color", "tracking"])
		if (!out[name] && parent[name]) out[name] = parent[name]
	out.color ??= bar ? "bar-text" : "ink-text"
	if (tag === "input" || tag === "textarea") {
		out.widgetField = "1"
		out.value = a.value ?? ""
		out.placeholder = a.placeholder ?? ""
		if (a.type === "password") out.type = "password"
	}
	if (a.disabled !== undefined || a.loading === "true") {
		out.disabled = "1"
		out.opacity = "0.45"
		delete out.hover
		delete out.press
	}
	if (a.title) out.title = a.title
	if (isButton) out.widgetButton = "1"
	if (has("bk-menu")) {
		Object.assign(out, {
			actions: "1",
			absolute: "1",
			left: "-60",

			width: "154",
			fill: "ink-palette",
			radius: "8",
			shadow: "1",
		})
		if (!expanded) out.hidden = "1"
	}
	if (a.loading === "true" || (tag === "hz:progress" && (a.style === "spinner" || a.style === "inline"))) {
		out.spinner = "1"
		if (tag === "hz:progress") {
			Object.assign(out, {
				height: "18",
				axis: "row",
				align: "center",
				gap: "6",
				caption: a.label ?? "",
			})
			delete out.fill
		}
	} else if (has("bk-progress") || tag === "hz:progress") {
		if (a.indeterminate === "true") out.waiting = "1"
		out.label = a["aria-label"] ?? a.label ?? ""
		const value = Number(a["aria-valuenow"] ?? Number(a.value ?? 0) * 100)
		out.progress = String(Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0)
	}
	if (tag === "hz:toggle" || has("bk-switch"))
		out.switch = a.checked === "true" || a["aria-checked"] === "true" ? "on" : "off"
	if (has("bk-track")) out.hidden = "1"
	if (tag === "hz:toggle" || tag === "hz:button" || tag === "hz:badge")
		out.caption = a.label ?? a.title ?? ""
	out.events = p.events
		.filter((e) =>
			["click", "mouseenter", "mouseleave", "input", "blur", "keydown", "change"].includes(e),
		)
		.join(" ")
	if (p.events.includes("press")) out.events += " click"
	return {
		tag: isButton
			? "button"
			: tag === "#text"
				? "text"
				: tag === "input" || tag === "textarea"
					? tag
					: "div",
		attrs: out,
	}
}

export interface WidgetNode {
	attrs: Record<string, string>
	input: (event: typeof Input.Type) => boolean
}
export interface WidgetHooks {
	create: (tag: string) => Node
	remove: (node: Node) => void
	mark: (node: Node) => void
	commit: () => void
	control?: (action: string, id: string) => void
	send: (command: ShellCommand) => void
}
export function attachWidget(dir: string, owner: Node, browser: BrowserState, hooks: WidgetHooks) {
	const profile = browser.activeProfileId
	const key = owner.attrs.get("data-mod")
	const surface = owner.attrs.get("data-surface")
	const command = owner.attrs.get("data-command") ?? ""
	const mod = browser.mods.find((m) => m.manifest.id === key)
	if (!mod?.enabled || !surface || profile !== owner.attrs.get("data-profile")) return
	const { manifest, instance } = mod
	const source = manifest.ui?.source ?? manifest.sidebar?.widget?.source
	if (!source) return
	const child = spawn(join(dir, "widget"), [join(dir, "widget.js")], {
		stdio: ["pipe", "pipe", "ignore"],
		env: {},
	})
	const nodes = new Map<number, Node>()
	let parts: readonly Part[] = []
	let closed = false
	let expanded = false
	let last: ModView | undefined
	let index = 0
	let pending: string | undefined
	let timer: ReturnType<typeof setTimeout> | undefined
	const flush = () => {
		if (instance && pending !== undefined)
			hooks.send(
				ShellCommand.cases.SetModState.make({ profile, id: manifest.id, instance, value: pending }),
			)
		pending = undefined
	}
	const send = <T>(value: T) => {
		if (child.stdin.writableLength > 1048576) return fail()
		if (!closed && child.stdin.writable) child.stdin.write(JSON.stringify(value) + "\n")
	}
	function dispatch(p: Part, event: typeof Input.Type) {
		if (closed) return false
		if (p.attrs.disabled !== undefined || p.attrs.loading === "true") return false
		if (event.kind === "click" && p.tag === "summary") {
			toggleActions()
			return true
		}
		const kind = event.kind === "click" && p.events.includes("change") ? "change" : event.kind
		send({ _tag: "event", id: p.id, kind, value: event.value })
		if (event.kind === "click" && expanded) toggleActions()
		return true
	}
	function buttons() {
		const menu = parts.find((p) => p.attrs.class === "bk-menu")
		return parts.filter(
			(p) => p.parent === menu?.id && p.tag === "button" && p.attrs.disabled === undefined,
		)
	}
	function focus(p?: Part) {
		const node = p && nodes.get(p.id)
		if (node) hooks.control?.("focus", String(node.id))
	}
	function toggleActions() {
		expanded = !expanded
		index = 0
		draw(parts)
		focus(expanded ? buttons()[0] : parts.find((p) => p.tag === "summary"))
	}
	function draw(next: readonly Part[]) {
		const depth = new Map([[0, 0]])
		for (const part of next) {
			const level = depth.get(part.parent)
			if (level === undefined || level >= 24 || depth.has(part.id)) return fail()
			depth.set(part.id, level + 1)
		}
		parts = next
		for (const n of nodes.values()) n.children = []
		for (const [id, n] of nodes)
			if (!depth.has(id)) {
				hooks.remove(n)
				nodes.delete(id)
			}
		owner.children = []
		hooks.mark(owner)
		for (const p of next) {
			const parent = nodes.get(p.parent) ?? owner
			const { tag, attrs } = appearance(
				p,
				parent.widget?.attrs ?? {},
				expanded,
				owner.style?.bar ?? false,
			)
			let node = nodes.get(p.id)
			if (node && node.tag !== tag) {
				hooks.remove(node)
				node = undefined
			}
			node ??= hooks.create(tag)
			node.parent = parent
			node.children = []
			node.text = p.text
			node.widget = { attrs, input: (event) => dispatch(p, event) }
			nodes.set(p.id, node)
			parent.children.push(node)
			hooks.mark(node)
		}
		for (const p of next) {
			const node = nodes.get(p.id)
			if (node?.widget?.attrs.actions) {
				const count = node.children.length
				node.widget.attrs.top = String(-Math.min(196, 10 + 31 * count))
				if (count > 6) Object.assign(node.widget.attrs, { scroll: "1", maxHeight: "194" })
			}
			if (node?.tag === "button" && node.widget)
				node.widget.attrs.label = p.attrs["aria-label"] ?? p.attrs.label ?? node.label()
		}
		hooks.commit()
	}
	function close() {
		if (closed) return
		closed = true
		clearTimeout(startup)
		clearTimeout(timer)
		flush()
		child.stdin.destroy()
		child.kill("SIGKILL")
	}
	function fail() {
		if (closed) return
		close()
		draw([{ id: 1, parent: 0, tag: "#text", text: "Widget unavailable", attrs: {}, events: [] }])
	}
	const startup = setTimeout(fail, 4000)
	child.on("error", fail)
	child.stdin.on("error", fail)
	child.on("exit", fail)
	let epoch = performance.now(),
		messages = 0
	createInterface({ input: child.stdout }).on("line", (line) => {
		if (closed) return
		if (performance.now() - epoch > 1000) {
			epoch = performance.now()
			messages = 0
		}
		if (++messages > 360 || line.length > 524288) return fail()
		const message = decode(line)
		if (Option.isNone(message)) return fail()
		const payload = message.value
		if (payload.type === "failed") return fail()
		if (payload.type === "tree") {
			clearTimeout(startup)
			draw(payload.parts)
			return
		}
		if (payload.type === "control") {
			const target = nodes.get(payload.id)
			if (target) hooks.control?.(payload.action, String(target.id))
			return
		}
		if (!instance || !payload.value) return
		pending = payload.value
		if (!timer) {
			flush()
			timer = setTimeout(() => {
				timer = undefined
				flush()
			}, 50)
		}
	})
	function update(next: ModView) {
		const data = { rows: next.rows, status: next.status, shared: next.shared ?? null }
		if (
			last &&
			last.shared === next.shared &&
			last.status === next.status &&
			Equal.equals(last.rows, next.rows)
		)
			return
		send(last ? { _tag: "update", data } : { _tag: "start", route: { surface, command }, source, data })
		last = next
	}
	update(mod)
	return {
		close,
		update,
		instance,

		profile,
		keyboard(value: string) {
			if (surface !== "command" && surface !== "window") return false
			if (value === "ModActions" && parts.some((p) => p.tag === "summary")) {
				toggleActions()
				return true
			}
			if (expanded && value !== "Escape") {
				const choices = buttons()
				if (!choices.length) return true
				if (value === "ArrowDown" || value === "ArrowUp") {
					index = (index + (value === "ArrowUp" ? -1 : 1) + choices.length) % choices.length
					focus(choices[index])
					return true
				}
				const action = choices[index]
				return (
					value === "Enter" &&
					action !== undefined &&
					dispatch(action, { kind: "click", id: action.id })
				)
			}
			if (value === "Escape") {
				if (expanded) toggleActions()
				else if (surface === "command") hooks.send(ShellCommand.cases.BackModCommand.make({}))
				else return false
				return true
			}
			const primary = parts.find(
				(p) => p.attrs["data-bk-primary"] !== undefined && p.attrs.disabled === undefined,
			)
			return (
				value === "Enter" &&
				primary !== undefined &&
				dispatch(primary, { kind: "click", id: primary.id })
			)
		},
	}
}
