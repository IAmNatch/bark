import { type Extensions, type ExtensionRuntime, type Page, ScriptFailed } from "@bark/engine"
import { Effect, Stream, type Scope } from "effect"
import { followDarkReader } from "./dark-reader.ts"

/**
 * A profile has one install list. A click, grant or badge belongs to the engine
 * of the selected page, even when the last tab the other engine saw still exists.
 */
export const hybridExtensions = (
	primary: Extensions,
	runtime: ExtensionRuntime | undefined,
	scope: Scope.Scope,
	isWebKit: (page: Page) => boolean,
): Extensions => {
	let selected: Page | undefined
	if (runtime) primary.sharePackages?.(runtime.reconcile)
	const owner = (page: Page) => (isWebKit(page) ? runtime : primary)
	const current = () => (selected ? owner(selected) : primary)
	const popupsOf = (source: Extensions | ExtensionRuntime, other?: Extensions | ExtensionRuntime) =>
		source.popups.pipe(
			Stream.filter((popup) => {
				if (current() === source) return true
				// Loading a popup can finish after the user switches engines.
				popup.close()
				return false
			}),
			Stream.tap((popup) =>
				other && runtime?.support(popup.extension) === "Available"
					? followDarkReader(popup, other, scope)
					: Effect.void,
			),
		)
	return {
		...primary,
		list: () =>
			primary.list().map((each) => ({ ...each, webKit: runtime?.support(each.id) ?? "Unavailable" })),
		changes: runtime ? Stream.merge(primary.changes, runtime.changes) : primary.changes,
		popups: runtime
			? Stream.merge(popupsOf(primary, runtime), popupsOf(runtime, primary))
			: popupsOf(primary),
		tabAdded: (page, window) => owner(page)?.tabAdded(page, window),
		tabRemoved: (page) => {
			if (page === selected) selected = undefined
			owner(page)?.tabRemoved(page)
		},
		tabSelected: (page) => {
			selected = page
			owner(page)?.tabSelected(page)
		},
		menuItems: (page, request) => owner(page)?.menuItems(page, request) ?? [],
		badge: (id) => current()?.badge?.(id),
		activate: (ui, action) => {
			const target = current()
			if (!target || (target === runtime && runtime?.support(action.id) !== "Available")) {
				const loading = runtime?.support(action.id) === "Loading"
				return Effect.fail(
					new ScriptFailed({
						cause: loading
							? "This extension is still starting in WebKit."
							: "This extension needs Chromium. Open this site in Chromium to use it.",
					}),
				)
			}
			return target.activate(ui, action)
		},
	}
}
