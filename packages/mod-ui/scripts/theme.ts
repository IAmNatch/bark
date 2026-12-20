import { generateCss } from "@mapletechlabs/tessera/css"
import { hazelStyles, hazelTokens } from "@mapletechlabs/tessera/ui/hazel"
import { Effect } from "effect"

export { tablerLicense } from "@mapletechlabs/tessera/ui/web/tabler"

/** The Hazel styles used by Bark's compact mod-widget vocabulary. */
export const widgetStyles = [
	hazelStyles.stack,
	hazelStyles.text,
	hazelStyles.divider,
	hazelStyles.dividerRow,
	hazelStyles.dividerLine,
	hazelStyles.badge,
	hazelStyles.progressTrack,
	hazelStyles.progressFill,
	hazelStyles.button,
	hazelStyles.toggleRow,
	hazelStyles.toggleTrack,
	hazelStyles.toggleThumb,
] as const

// Run at build time so the widget only loads its own CSS, without a compiler or the full catalog.
export const widgetCss = Effect.runSync(
	generateCss({
		tokens: hazelTokens,
		styles: widgetStyles,
	}),
)
