import { Spec, UI } from "@mapletechlabs/tessera/ui"
import { Schema } from "effect"

// These controls own host state across renders (edit revisions, row lookup, focus or exit motion).
// Derive their extension contracts from the same schemas the fluent builders check.
function native<K extends UI.CoreKey>(key: K) {
	const spec = Spec.tags[key]
	const fields: Record<string, Schema.optional<Schema.Codec<unknown, unknown>>> = Object.fromEntries(
		Object.entries(spec.props).map(([name, prop]) => [name, Schema.optional(prop.schema)]),
	)
	return UI.extension({
		name: `bark.${key}`,
		props: Schema.Struct(fields),
		events: spec.events,
		content: spec.content === "elements" || spec.slots.length ? "elements" : "none",
		platforms: ["web"],
	})
}

export const controls = {
	sheet: native("sheet"),
	dialog: native("dialog"),
	popover: native("popover"),
	list: native("list"),
	item: native("item"),
	searchField: native("searchField"),
	textField: native("textField"),
	textArea: native("textArea"),
	select: native("select"),
	slider: native("slider"),
	tabBar: native("tabBar"),
	choiceGroup: native("choiceGroup"),
}

export type NativeControl = keyof typeof controls
export const nativeKeys = Object.keys(controls) as NativeControl[]
export const isNativeControl = (key: string): key is NativeControl => Object.hasOwn(controls, key)
