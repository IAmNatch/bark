/**
 * What the shell writes to the native host on its stdin, one line each: a word that says what the line is
 * and what follows it. The Rust host reads the same lines (`read` in `native/rune/src/main.rs`) into serde
 * types of the same shape (`Item`, `Patch`); `wireFixtures` are lines this module writes, which the Rust test
 * `reads_the_lines_the_shell_writes` decodes (`bun run contract:rune` writes them, `bun run typecheck` checks
 * they are current). Every attribute is a string, as Rust reads it.
 */
import { Match, Schema } from "effect"

/** A part of the tree, as the native host draws it: its tag, its text, its attributes and its children's ids. */
export const Item = Schema.Struct({
	id: Schema.Int,
	tag: Schema.String,
	text: Schema.optional(Schema.String),
	attrs: Schema.Record(Schema.String, Schema.String),
	children: Schema.Array(Schema.Int),
})
export type Item = typeof Item.Type

/** What changed in a tree: the parts put (new or changed) and those dropped. */
export const Patch = Schema.Struct({
	put: Schema.Array(Item),
	drop: Schema.Array(Schema.Int),
	/**
	 * The whole tree rather than what changed: the native side drops whatever it leaves out. Sent when the
	 * native side lost a patch (`resync`).
	 */
	snapshot: Schema.optional(Schema.Literal(true)),
})
export type Patch = typeof Patch.Type

export const HostLine = Schema.TaggedUnion({
	/** A patch of the main window's tree (`patch`, or `snapshot` for a whole one). */
	Patch: { patch: Patch },
	/** A patch of a document's tree, the surface `id` draws (`surface`, or `surface-snapshot`). */
	Surface: { id: Schema.Int, patch: Patch },
	/** Where the sidebar's edge is while it slides out, or none once it has (`sidebar end`). */
	Sidebar: { left: Schema.NullOr(Schema.Finite) },
	/** Where the floating sidebar's left edge is while it slides. */
	Floating: { left: Schema.Finite },
	/** The smoke run's click on the part `id`. */
	Click: { id: Schema.Int },
})
export type HostLine = typeof HostLine.Type

/** The line the native host reads for `line`, without its newline. */
export const encodeLine = (line: HostLine): string =>
	Match.valueTags(line, {
		Patch: ({ patch }) => (patch.snapshot ? "snapshot " : "patch ") + JSON.stringify(patch),
		Surface: ({ id, patch }) =>
			(patch.snapshot ? "surface-snapshot " : "surface ") + id + " " + JSON.stringify(patch),
		Sidebar: ({ left }) => "sidebar " + (left ?? "end"),
		Floating: ({ left }) => "floating " + left,
		Click: ({ id }) => "click " + id,
	})

const ids = (list: ReadonlyArray<number>) => list.join(",")
const summary = (patch: Patch) =>
	[
		`snapshot=${patch.snapshot === true}`,
		`put=${ids(patch.put.map((item) => item.id))}`,
		`drop=${ids(patch.drop)}`,
		...patch.put.map(
			(item) =>
				`${item.id}:${item.tag}:${item.text ?? ""}:${Object.keys(item.attrs)
					.toSorted()
					.map((key) => `${key}=${item.attrs[key]}`)
					.join(";")}:${ids(item.children)}`,
		),
	].join(" ")

/** What the Rust test should read each line as: the same summary its side writes. */
const expected = (line: HostLine) =>
	Match.valueTags(line, {
		Patch: ({ patch }) => "patch " + summary(patch),
		Surface: ({ id, patch }) => `surface ${id} ` + summary(patch),
		Sidebar: ({ left }) => "sidebar " + (left ?? "none"),
		Floating: ({ left }) => "floating " + left,
		Click: ({ id }) => "click " + id,
	})

const row = {
	id: 7,
	tag: "button",
	attrs: { class: "tab-select", events: "click dragstart", dragSource: "3" },
	children: [8],
}
const text = { id: 8, tag: "text", text: "Ünïcode · tab", attrs: {}, children: [] }
const samples: ReadonlyArray<HostLine> = [
	HostLine.cases.Patch.make({ patch: { put: [row, text], drop: [3, 4] } }),
	HostLine.cases.Patch.make({ patch: { put: [text], drop: [], snapshot: true } }),
	HostLine.cases.Surface.make({ id: 2, patch: { put: [row], drop: [9] } }),
	HostLine.cases.Surface.make({ id: 5, patch: { put: [], drop: [], snapshot: true } }),
	HostLine.cases.Sidebar.make({ left: 12.5 }),
	HostLine.cases.Sidebar.make({ left: null }),
	HostLine.cases.Floating.make({ left: -40 }),
	HostLine.cases.Click.make({ id: 9 }),
]

const encodeChecked = Schema.encodeSync(HostLine)

/** `native/rune/src/wire_fixtures.txt`: each sample's expected reading, a tab, and its line. */
export const wireFixtures = () =>
	samples.map((line) => expected(line) + "\t" + encodeLine(encodeChecked(line))).join("\n") + "\n"
