/**
 * Clicking an extension's toolbar button from the shell, using the same action as the UI: its
 * popup opens at the top right of the tab, or the extension hears `action.onClicked`. The app menu's
 * Extensions items and agents' `extension_popup` click it this way.
 */
import type { Browser } from "./browser.ts"
import { defaultPopupAnchor } from "./extension-popup.ts"

export const clickExtensionButton = (
	browser: Pick<Browser["Service"], "window" | "activateExtension">,
	id: string,
) =>
	browser.activateExtension({
		id,
		menu: false,
		alignment: "bottom left",
		anchor: defaultPopupAnchor(browser.window.contentSize()),
	})
