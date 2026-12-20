/** The widget frame and the isolated Rune helper build the same compact control tree. */
import { View } from "@effect/ui"
import { compose, defineVocabulary } from "@mapletechlabs/tessera"
import { type BrandedStyle } from "@mapletechlabs/tessera/style"
import { Spec, UI as Tessera, iconNames } from "@mapletechlabs/tessera/ui"
import { hazel, hazelStyles } from "@mapletechlabs/tessera/ui/hazel"

import { widgetRecipes as keys } from "./style.ts"

export { keys }
type Key = (typeof keys)[number]
export type Elements = Tessera.Requires<Key>
type Element = View.Element<unknown, unknown>
type Props = Element["props"]
const h = compose((h) => h)
const artwork = new Set<string>(iconNames)
const words = (value: unknown) => (typeof value === "string" ? value : "")
const part = (
	kind: "box" | "image" | "text",
	name: string,
	props: Props = {},
	children: Element[] = [],
): Element => ({
	...View.build(h[kind], []),
	elementKey:
		name + (props.src ? "-image" : props.spinner ? "-" + props.spinner : props.bars ? "-bars" : ""),
	props: { part: name, ...props },
	children,
})
const label = (name: string, value: unknown) => part("text", name, { words: words(value) })
const icon = (name: string, value: unknown) => part("image", name, { glyph: value })

// A toggle and an action both accept a press, but have different focus targets in the frame.
function identify(child: View.Node<unknown, unknown>, index: number) {
	if (child._tag !== "Element" || child.elementKey !== undefined || !child.props.recipe) return child
	return { ...child, elementKey: words(child.props.recipe) + ":" + index }
}

function render(key: Spec.TagKey, node: Element): Element {
	const p = node.props
	const title = words(p.label)
	const props: Record<string, unknown> = {}
	props.recipe = key
	for (const name of ["key", "style", "theme", "group", "annotations"]) {
		if (name in p) props[name] = p[name]
	}
	const withStyle = (base: BrandedStyle<"hazel"> | undefined) => {
		if (base === undefined) return
		if (props.style !== undefined && props.style !== null && props.style !== false) {
			hazel.assertStyle(props.style, "widget.style")
			props.style = hazel.composeStyles(base, props.style as BrandedStyle<"hazel">)
		} else {
			props.style = base
		}
	}
	const root = (
		kind: "box" | "pressable" | "text",
		children: Element["children"],
		...options: string[]
	): Element => {
		for (const name of options) if (name in p) props[name] = p[name]
		return { ...node, tag: h[kind].tag, props, children }
	}
	const children: Element[] = []
	switch (key) {
		case "stack":
			withStyle(
				hazelStyles.stack({
					axis: p.axis as Parameters<typeof hazelStyles.stack>[0] extends infer O
						? O extends { axis?: infer A }
							? A
							: never
						: never,
					density: p.density as Parameters<typeof hazelStyles.stack>[0] extends infer O
						? O extends { density?: infer D }
							? D
							: never
						: never,
					align: p.align as Parameters<typeof hazelStyles.stack>[0] extends infer O
						? O extends { align?: infer A }
							? A
							: never
						: never,
					inset: p.inset as Parameters<typeof hazelStyles.stack>[0] extends infer O
						? O extends { inset?: infer I }
							? I
							: never
						: never,
				}),
			)
			return root(
				"box",
				node.children.map(identify),
				"axis",
				"density",
				"align",
				"inset",
				"wrap",
				"regularOnly",
				"compactOnly",
				"pinned",
				"entering",
			)
		case "spacer":
			return root("box", [])
		case "text":
			withStyle(
				hazelStyles.text({
					role: p.role as never,
					tone: p.tone as never,
					strong: p.strong === true ? true : undefined,
					numeric: p.numeric === true ? true : undefined,
					truncate: p.truncate === true ? true : undefined,
				}),
			)
			return root(
				"text",
				node.children,
				"role",
				"tone",
				"strong",
				"numeric",
				"truncate",
				"clamp",
				"dot",
				"regularOnly",
			)
		case "divider":
			withStyle(title ? hazelStyles.dividerRow : hazelStyles.divider)
			if (title)
				children.push(
					part("box", "lineStart", { style: hazelStyles.dividerLine }),
					label("label", title),
					part("box", "lineEnd", { style: hazelStyles.dividerLine }),
				)
			return root("box", children, "label")
		case "badge":
			withStyle(
				hazelStyles.badge({
					tone: p.tone as never,
					appearance: p.appearance as never,
					size: p.size as never,
					pill: p.pill === true ? true : undefined,
				}),
			)
			if (p.severity && p.severity !== "none")
				children.push(
					part("image", "icon", { bars: p.severity, standalone: p.appearance === "plain" }),
				)
			else if (p.image) children.push(part("image", "icon", { src: p.image }))
			else if (p.icon) children.push(icon("icon", p.icon))
			children.push(label("label", title))
			if (p.detail) children.push(label("detail", p.detail))
			props.title = p.title ?? (p.truncate ? title : undefined)
			return root(
				"box",
				children,
				"label",
				"tone",
				"appearance",
				"size",
				"severity",
				"pill",
				"truncate",
				"regularOnly",
			)
		case "progress": {
			const spin = p.appearance === "spinner" || p.appearance === "inline"
			if (spin) children.push(part("image", "spinner", { spinner: p.appearance }))
			if (title && p.appearance !== "inline" && p.appearance !== "meter")
				children.push(label("label", title))
			if (!spin)
				children.push(
					part("box", "track", {
						style: hazelStyles.progressTrack,
						fraction: p.value ?? 0,
						waiting: p.indeterminate,
						label: title,
						meter: p.appearance === "meter",
					}),
				)
			return root("box", children, "label", "appearance", "indeterminate", "value")
		}
		case "button": {
			const hasIcon = artwork.has(words(p.icon))
			const bare = (p.iconOnly || p.compactIconOnly) && hasIcon
			withStyle(
				hazelStyles.button({
					variant: (p.variant as never) ?? "primary",
					size: (p.size as never) ?? "regular",
					iconOnly: bare ? true : undefined,
					circle: p.circle === true ? true : undefined,
				}),
			)
			if (bare) props.iconOnly = true
			if (p.loading && !hasIcon) props.over = true
			props.label = title && p.detail ? words(p.detail) + " " + title : title
			if (p.loading) children.push(part("image", "icon", { spinner: "inline", over: !hasIcon }))
			else if (hasIcon) children.push(icon("icon", p.icon))
			if (!bare) {
				if (title && p.detail) children.push(label("detail", p.detail))
				if (title) children.push(label("label", title))
				if (p.trailingIcon) children.push(icon("trailingIcon", p.trailingIcon))
				if (p.shortcut) children.push(label("shortcut", p.shortcut))
			}
			if (p.removable) children.push(icon("remove", "close"))
			return root(
				"pressable",
				children,
				"disabled",
				"loading",
				"selected",
				"toggle",
				"circle",
				"destructive",
				"removable",
				"variant",
				"size",
				"regularOnly",
				"autoFocus",
				"shortcut",
			)
		}
		case "toggle": {
			const check = p.appearance === "checkbox"
			withStyle(hazelStyles.toggleRow)
			const lines = [label("label", title)]
			if (p.description) lines.push(label("description", p.description))
			const text = part("box", "text", {}, lines)
			const mark = p.indeterminate ? "minus" : p.checked ? "check" : undefined
			const indicator = check
				? part("box", "box", {}, mark ? [icon("mark", mark)] : [])
				: part("box", "thumb", { style: hazelStyles.toggleThumb })
			const control = part(
				"box",
				"control",
				{
					style: check ? undefined : hazelStyles.toggleTrack({ checked: p.checked === true }),
					check,
					checked: p.checked,
					mixed: p.indeterminate,
					disabled: p.disabled,
					label: title,
					description: p.description,
				},
				[indicator],
			)
			const toggle = root(
				"pressable",
				check ? [control, text] : [text, control],
				"label",
				"appearance",
				"disabled",
				"checked",
				"indeterminate",
			)
			const change = node.handlers.change
			return change === undefined
				? toggle
				: {
						...toggle,
						handlers: {
							press:
								typeof change === "function"
									? () => change({ checked: p.indeterminate === true || !p.checked })
									: change,
						},
					}
		}
		default:
			throw new Error("Unsupported widget control " + key)
	}
}

export const widgets = defineVocabulary(Spec.tags, render)
export const UI = {
	Presentation: Tessera.Presentation,
	component: widgets.subset(keys),
	subset: <K extends Key>(names: readonly K[]) => widgets.subset(names),
}
