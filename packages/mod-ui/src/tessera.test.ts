import { View } from "@effect/ui"
import { isStyle } from "@mapletechlabs/tessera/style"
import { widgets } from "./controls.ts"
import { iconNames, type UI } from "@mapletechlabs/tessera/ui"
import { makeWebIcons } from "@mapletechlabs/tessera/ui/web/icons"
import { tablerIcons } from "@mapletechlabs/tessera/ui/web/tabler"
import { expect, it } from "vitest"
import { widgetCss, widgetStyles } from "../scripts/theme.ts"
import { keys } from "./tessera.ts"
import { styles } from "./styles.ts"

it("ships the styles for the widget builders without the rest of the catalog", () => {
	expect(new Set(keys).size).toBe(keys.length)
	expect(widgetStyles.length).toBeGreaterThan(0)
	expect(widgetCss).toContain("--ts-color-fg:")
	expect(widgetCss).toContain("--ts-color-primary:")
	expect(widgetCss).toContain(".ts-")
	// Excludes unrelated full-catalog styles (e.g. toast/dialog backdrop blur or modal max-width).
	expect(widgetCss).not.toContain("--ts-z-toast")
})

it("takes the widget ink, dividers and primary action from the live Bark theme", () => {
	expect(styles).toContain("--ts-color-fg: var(--text)")
	expect(styles).toContain("--ts-color-border: var(--line)")
	expect(styles).toContain("--ts-color-primary: var(--accent)")
})

it("provides artwork for every icon in the widget vocabulary", () => {
	const icons = makeWebIcons(tablerIcons)
	for (const name of iconNames) expect(icons.svg(name), name).toMatch(/<(path|rect|circle) /)
})

const h = widgets.vocabulary.tags as Pick<UI.TesseraTags<boolean>, (typeof keys)[number]>

it("composes every widget builder into shared primitive parts", () => {
	const node = View.build(
		h.stack.children(
			h.text.strong().children("Weather"),
			h.spacer,
			h.divider.label("or"),
			h.button.label("Push").icon("search").removable(),
			h.toggle.label("Enabled"),
			h.badge.label("Beta"),
			h.progress.value(0.4),
		),
		[],
	)
	const tags = new Set<string>()
	function visit(node: View.Node<unknown, unknown>) {
		if (node._tag !== "Element") return
		tags.add(node.tag)
		node.children.forEach(visit)
	}
	visit(node)
	expect(tags).toEqual(new Set(["ts:box", "ts:text", "ts:pressable", "ts:image"]))
	expect(node.children[3]).toMatchObject({
		props: { recipe: "button", label: "Push" },
		children: [
			{ props: { part: "icon", glyph: "search" } },
			{ props: { part: "label", words: "Push" } },
			{ props: { part: "remove", glyph: "close" } },
		],
	})
	expect(isStyle((node.children[3] as View.Element<unknown, unknown>).props.style)).toBe(true)
	expect(node.children[6]).toMatchObject({ children: [{ props: { part: "track", fraction: 0.4 } }] })
})

it("maps a widget press to exactly one controlled change, including the mixed state", () => {
	for (const [checked, mixed, next] of [
		[false, false, true],
		[true, false, false],
		[true, true, true],
	] as const) {
		const toggle = View.build(
			h.toggle
				.checked(checked)
				.indeterminate(mixed)
				.on("change", ({ checked }) => checked),
			[],
		)
		const { press } = toggle.handlers
		if (typeof press !== "function") throw new Error("Missing press handler")
		expect(press({})).toBe(next)
		expect(Object.keys(toggle.handlers)).toEqual(["press"])
	}
})
