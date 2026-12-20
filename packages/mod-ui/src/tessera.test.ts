import { View } from "@effect/ui"
import { createTheme, defineTokens, isStyle, style, StyleContractError } from "@mapletechlabs/tessera/style"
import { widgets } from "./controls.ts"
import { iconNames, type UI } from "@mapletechlabs/tessera/ui"
import { hazel } from "@mapletechlabs/tessera/ui/hazel"
import { makeWebIcons } from "@mapletechlabs/tessera/ui/web/icons"
import { tablerIcons } from "@mapletechlabs/tessera/ui/web/tabler"
import { WebHost } from "@mapletechlabs/tessera/web/host"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { widgetCss, widgetStyles } from "../scripts/theme.ts"
import { keys, makeHostLayer } from "./tessera.ts"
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

it("enforces strict Hazel styles at runtime in mod widget controls and WebHost", () => {
	const rogueStyle = style({ background: "#ff00ff" })
	expect(() => View.build(h.button.label("Rogue").style(rogueStyle), [])).toThrow(StyleContractError)

	const validButton = View.build(h.button.label("Valid").style(hazel.layout({ width: "full" })), [])
	expect(hazel.isStyle(validButton.props.style)).toBe(true)
	expect(hazel.validateStyle(validButton.props.style)).toEqual([])
})

it("rejects unbranded styles, foreign themes, and raw numeric primitive props in WebHost", async () => {
	const rogueStyle = style({ background: "#ff00ff" })
	const foreignTokens = defineTokens({
		palette: { white: "#ffffff" },
		space: { 1: 4 },
		radius: { md: 6 },
		duration: { fast: 150 },
		easing: { out: [0.23, 1, 0.32, 1] },
		weight: { strong: 500 },
		text: { body: { size: 14, lineHeight: 20 } },
	}).extend((_, p) => ({ color: { bg: p.white } }))
	const foreignTheme = createTheme(foreignTokens, { name: "foreign" })

	// Minimal Document stub so `WebHost.layer({ designSystem: hazel })` runs in Node tests.
	const makeEl = (tag: string): HTMLElement => {
		const attrs = new Map<string, string>()
		const classes = new Set<string>()
		const partial: Partial<HTMLElement> = {
			tagName: tag.toUpperCase(),
			dataset: {},
			setAttribute: (k: string, v: string) => {
				attrs.set(k, v)
			},
			removeAttribute: (k: string) => {
				attrs.delete(k)
			},
			toggleAttribute: (k: string, force?: boolean) => {
				if (force) {
					attrs.set(k, "")
					return true
				}
				attrs.delete(k)
				return false
			},
			append: () => {},
			remove: () => {},
			replaceChildren: () => {},
			addEventListener: () => {},
			removeEventListener: () => {},
			querySelector: () => null,
		}
		const styleStub: Partial<CSSStyleDeclaration> = {
			setProperty: () => {},
			removeProperty: () => "",
		}
		const classListStub: Partial<DOMTokenList> = {
			add: (...xs: string[]) => {
				for (const x of xs) classes.add(x)
			},
			remove: (...xs: string[]) => {
				for (const x of xs) classes.delete(x)
			},
		}
		// SAFETY: Test-only partial DOM element implementing the methods exercised by WebHost in Node.
		Object.assign(partial, {
			style: styleStub as CSSStyleDeclaration,
			classList: classListStub as DOMTokenList,
		})
		// SAFETY: Narrowing the checked partial element stub to HTMLElement for the Node WebHost test.
		return partial as HTMLElement
	}
	const viewStub: Partial<Window & typeof globalThis> = {
		addEventListener: () => {},
		removeEventListener: () => {},
	}
	const docStub: Partial<Document> = {
		// SAFETY: Head element stub matches HTMLHeadElement methods used by WebHost style injection.
		head: makeEl("head") as HTMLHeadElement,
		documentElement: makeEl("html"),
		// SAFETY: Window stub provides addEventListener/removeEventListener for WebHost click tracker.
		defaultView: viewStub as Window & typeof globalThis,
		createElement: makeEl,
		// SAFETY: Minimal Text node stub holding textContent.
		createTextNode: (text: string) => ({ textContent: text }) as Text,
		querySelector: () => null,
	}
	// SAFETY: Minimal Document stub implementing the DOM surface used by WebHost in this Node unit test.
	const stubDoc = docStub as Document

	await Effect.gen(function* () {
		const { host } = yield* WebHost
		expect(() => host.createElement("ts:box", { style: rogueStyle })).toThrow(StyleContractError)
		expect(() => host.createElement("ts:box", { padding: 13 })).toThrow(StyleContractError)
		expect(() => host.createElement("ts:text", { size: 15 })).toThrow(StyleContractError)
		expect(() => host.createElement("ts:box", { theme: foreignTheme })).toThrow(StyleContractError)

		const valid = host.createElement("ts:box", { style: hazel.layout({ width: "full" }) })
		expect(() => host.setProp(valid, "style", rogueStyle)).toThrow(StyleContractError)
		expect(() => host.setProp(valid, "padding", 9)).toThrow(StyleContractError)
	}).pipe(Effect.provide(makeHostLayer(stubDoc)), Effect.scoped, Effect.runPromise)
})
