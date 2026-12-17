/**
 * Bark's own pieces in a Tessera screen (`h.extension`): a Bark glyph, a page's favicon and a mod's frame.
 * Each is declared once, with its props, and drawn here as the parts Bark's hosts already know (`Icon.ts`,
 * `app/Widget.ts`), so Rune draws them natively and the mod host finds its frames.
 */
import { UI } from "@mapletechlabs/tessera"
import { Schema } from "effect"
import { NativeClass, nativeAttributes } from "../native-contract.ts"
import { firstGlyph } from "../tabs.ts"
import type { Kit } from "./primitives.ts"

/** A Bark glyph by name (`Icon.ts`'s `Glyph`): the browser's actions have glyphs Tessera's set lacks. */
export const Glyph = UI.extension({
	name: "bark.glyph",
	props: Schema.Struct({ name: Schema.String }),
	platforms: ["web"],
})

/** A page's favicon, or its title's first letter on a tile while it has none. */
export const Favicon = UI.extension({
	name: "bark.favicon",
	props: Schema.Struct({ title: Schema.String, favicon: Schema.NullOr(Schema.String) }),
	platforms: ["web"],
})

/** Where a mod's view is drawn: its frame, which the mod host fills (`rune/Widgets.ts`). */
export const ModFrame = UI.extension({
	name: "bark.modFrame",
	props: Schema.Struct({
		mod: Schema.String,
		profile: Schema.String,
		surface: Schema.String,
		command: Schema.String,
		height: Schema.Finite,
	}),
	platforms: ["web"],
})

/** One extension as drawn: its node, and how its `args` change it. */
interface Drawing<N> {
	readonly node: N
	// BOUNDARY: an extension's `args` reach the host as a prop, untyped; each drawing decodes its own.
	readonly set: (args: unknown) => void
}

interface Drawn {
	readonly create: <N>(kit: Kit<N>) => Drawing<N>
}

const glyph = Schema.decodeUnknownOption(Glyph.props)
const favicon = Schema.decodeUnknownOption(Favicon.props)
const frame = Schema.decodeUnknownOption(ModFrame.props)

/** How Bark draws each extension it declares, by name. */
export const extensions = new Map<string, Drawn>([
	[
		Glyph.name,
		{
			create: (kit) => {
				const node = kit.el("span", { "aria-hidden": "true" })
				return {
					node,
					set: (args) => {
						const decoded = glyph(args)
						kit.attr(
							node,
							"class",
							decoded._tag === "Some" ? `icon icon-${decoded.value.name}` : undefined,
						)
					},
				}
			},
		},
	],
	[
		Favicon.name,
		{
			// Its picture, which the host draws natively, or a tile with a letter: made anew when it changes.
			create: (kit) => {
				const node = kit.el("span", { "data-ts-part": "favicon", "aria-hidden": "true" })
				let shown: typeof node | undefined
				let drawnFor: { readonly letter: string; readonly src: string | null } | undefined
				return {
					node,
					set: (args) => {
						const decoded = favicon(args)
						if (decoded._tag === "None") return
						const letter = firstGlyph(decoded.value.title).toUpperCase()
						const src = decoded.value.favicon
						// Each view passes new args: the picture is made again only when what it shows changes.
						if (drawnFor?.letter === letter && drawnFor.src === src) return
						drawnFor = { letter, src }
						if (shown !== undefined) kit.remove(shown)
						shown =
							src === null
								? kit.el("span", { class: "favicon placeholder", "aria-hidden": "true" })
								: kit.el("img", {
										class: NativeClass.favicon,
										src,
										alt: "",
										loading: "lazy",
										...nativeAttributes({ monogram: letter || "•" }),
									})
						if (src === null) kit.append(shown, kit.text(letter))
						kit.append(node, shown)
					},
				}
			},
		},
	],
	[
		ModFrame.name,
		{
			create: (kit) => {
				const node = kit.el("div")
				return {
					node,
					set: (args) => {
						const decoded = frame(args)
						if (decoded._tag === "None") return
						const { mod, profile, surface, command, height } = decoded.value
						kit.attr(node, "class", `mod-widget mod-widget-${surface}`)
						kit.attr(node, "data-mod", mod)
						kit.attr(node, "data-surface", surface)
						kit.attr(node, "data-command", command)
						kit.attr(node, "data-profile", profile)
						kit.attr(node, "data-height", String(height))
					},
				}
			},
		},
	],
])
