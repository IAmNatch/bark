import { backdropOf, type Backdrop, type BrowserState, DEFAULT_THEME, type Profile } from "@bark/protocol"
import { themeStyle } from "./theme.ts"
import { shownTheme, shownWindowOpacity } from "../theme.ts"
import type { H } from "../app/def.ts"
/** A profile's theme as the window shows it in the system's current appearance. */
const profileBackdrop = (browser: BrowserState, profile: Profile) =>
	backdropOf(
		browser.themes.find((theme) => theme.id === profile.themeId) ?? DEFAULT_THEME,
		browser.appearance,
	)

const BackdropLayer = (h: H, backdrop: Backdrop) => {
	const style = themeStyle(backdrop)
	return h.div
		.class("backdrop-layer")
		.children(
			h.div
				.class("backdrop")
				.style({ "--backdrop": style["--backdrop"] ?? "", "--grain": style["--grain"] ?? "0" }),
		)
}

/**
 * The window's colour: a layer for each profile's theme, stacked, of which `SwipeProfiles` shows the
 * active profile's, and fades the next one's in over it as a swipe brings it in. All of them as solid as
 * the window's opacity, so the desktop shows through where the window can show it.
 */
export const Backdrops = (h: H, browser: BrowserState | null) =>
	h.div
		.class("backdrops")
		.attr("aria-hidden", "true")
		.style({ "--window-opacity": shownWindowOpacity(browser).toFixed(2) })
		.children(
			browser === null
				? BackdropLayer(h, shownTheme(browser).backdrop)
				: browser.profiles.map((profile) => BackdropLayer(h, profileBackdrop(browser, profile))),
		)
