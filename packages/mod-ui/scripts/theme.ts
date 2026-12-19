import { generateCss } from "@mapletechlabs/tessera/css"
import { hazelRecipes, hazelTokens } from "@mapletechlabs/tessera/hazel"
import { defineSystem } from "@mapletechlabs/tessera/style"
import { keys } from "../src/tessera.ts"

export { tablerLicense } from "@mapletechlabs/tessera/web/tabler"

// Run at build time so the widget only loads its own CSS, without a compiler or the full recipe catalog.
const selected = new Set<string>(keys)
export const widgetCss = generateCss(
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
)
