import { iconNames } from "@mapletechlabs/tessera/ui"
import { makeWebIcons } from "@mapletechlabs/tessera/ui/web/icons"
import { tablerIcons } from "@mapletechlabs/tessera/ui/web/tabler"
import { expect, it } from "vitest"
import { widgetCss } from "../scripts/theme.ts"
import { keys } from "./tessera.ts"
import { styles } from "./styles.ts"

it("ships the styles for the widget builders without the rest of the catalog", () => {
	expect(new Set(keys).size).toBe(keys.length)
	for (const key of keys) expect(widgetCss).toContain(`[data-ts="${key}"]`)
	expect(widgetCss).not.toContain('[data-ts="message"]')
	expect(widgetCss).not.toContain('[data-ts="dialog"]')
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
