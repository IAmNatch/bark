import { emitCss } from "@mapletechlabs/tessera/css"
import { hazelRecipes, hazelTokens } from "@mapletechlabs/tessera/ui/hazel"
import { defineSystem, StyleProgram } from "@mapletechlabs/tessera/style"
import { Effect } from "effect"
import { keys } from "../src/tessera.ts"

export { tablerLicense } from "@mapletechlabs/tessera/ui/web/tabler"

// Run at build time so the widget only loads its own CSS, without a compiler or the full recipe catalog.
const selected = new Set<string>(keys)
export const widgetCss = Effect.runSync(
	emitCss().pipe(
		Effect.provide(
			StyleProgram.layer(
				defineSystem({
					name: "bark-widget",
					tokens: hazelTokens,
					recipes: hazelRecipes.filter(
						(recipe) =>
							recipe.target !== undefined &&
							recipe.target.kind === "primitive" &&
							selected.has(recipe.target.name),
					),
				}),
			),
		),
	),
)
