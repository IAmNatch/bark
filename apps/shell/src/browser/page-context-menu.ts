/** Build the native menu for the page that was clicked, including its profile's mods and extensions. */
import type { ContextMenuRequest, Page, PageMenu, PageMenuContext } from "@bark/engine"
import { type Desktop, MenuItem } from "@bark/engine/desktop"
import { Match } from "effect"
import type { Profile } from "../browser-model.ts"

const shownAt = (context: PageMenuContext, params: ContextMenuRequest) =>
	Match.value(context).pipe(
		Match.when("page", () => true),
		Match.when("link", () => params.linkUrl !== ""),
		Match.when("image", () => params.image),
		Match.when("selection", () => params.selection !== ""),
		Match.exhaustive,
	)

interface PageMenuOptions {
	readonly desktop: Pick<Desktop["Service"], "popup" | "writeText">
	readonly ownerOf: (page: Page) => Profile
	readonly openLink: (owner: Profile, url: string, activate: boolean) => void
	readonly modMenuOf: (owner: Profile) => PageMenu
}

export const makePageContextMenu = ({ desktop, ownerOf, openLink, modMenuOf }: PageMenuOptions) => {
	return (contents: Page, params: ContextMenuRequest, pageOwner?: Profile) => {
		const owner = pageOwner ?? ownerOf(contents)
		const items: Array<MenuItem> = []
		if (params.linkUrl !== "") {
			items.push(
				MenuItem.Action({
					label: "Open Link in New Tab",
					run: () => void openLink(owner, params.linkUrl, false),
				}),
				MenuItem.Separator(),
			)
		}
		if (params.image) {
			items.push(
				MenuItem.Action({
					label: "Copy Image",
					run: () => contents.copyImageAt(params.x, params.y),
				}),
				MenuItem.Action({
					label: "Copy Image Address",
					run: () => desktop.writeText(params.sourceUrl),
				}),
				MenuItem.Separator(),
			)
		}
		if (params.editable && params.misspelledWord !== "") {
			const guesses = params.suggestions.slice(0, 5)
			items.push(
				...(guesses.length === 0
					? [
							MenuItem.Action({
								label: "No Guesses Found",
								enabled: false,
								run: () => undefined,
							}),
						]
					: guesses.map((guess) =>
							MenuItem.Action({
								label: guess,
								run: () => contents.replaceMisspelling(guess),
							}),
						)),
				MenuItem.Action({
					label: "Learn Spelling",
					run: () => contents.learnSpelling(params.misspelledWord),
				}),
				MenuItem.Separator(),
			)
		}
		if (params.editable) {
			items.push(
				MenuItem.Edit({ role: "Cut" }),
				MenuItem.Edit({ role: "Copy" }),
				MenuItem.Edit({ role: "Paste" }),
				MenuItem.Separator(),
			)
		} else if (params.selection !== "") {
			items.push(MenuItem.Edit({ role: "Copy" }), MenuItem.Separator())
		}
		items.push(
			MenuItem.Action({ label: "Back", enabled: contents.canGoBack(), run: contents.goBack }),
			MenuItem.Action({
				label: "Forward",
				enabled: contents.canGoForward(),
				run: contents.goForward,
			}),
			MenuItem.Action({ label: "Reload", run: contents.reload }),
		)
		const menu = modMenuOf(owner)
		const modItems = menu.items.flatMap(({ label, context, run }) =>
			shownAt(context, params) ? [MenuItem.Action({ label, run })] : [],
		)
		if (modItems.length)
			items.push(MenuItem.Separator(), MenuItem.Submenu({ label: menu.label, items: modItems }))
		const fromExtensions = owner.session.extensions.menuItems(contents, params)
		if (fromExtensions.length > 0) items.push(MenuItem.Separator(), ...fromExtensions)
		items.push(
			MenuItem.Separator(),
			MenuItem.Action({
				label: "Inspect Element",
				run: () => contents.inspectElement(params.x, params.y),
			}),
		)
		desktop.popup(items)
	}
}
