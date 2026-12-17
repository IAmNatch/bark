/** Resolve browser policy against the installed adapters. The same routing applies to tabs and Peek. */
import type { EngineDefinition, EngineName, Session, View } from "@bark/engine"
import { webAddress } from "../web-address.ts"
import { engineOf } from "../site-engines.ts"
import type { Profile } from "../browser-model.ts"

export type TabEngines = ReturnType<typeof makeTabEngines>

export const makeTabEngines = (engine: EngineDefinition) => {
	const { routes, name } = engine
	const engineOfView = (view: View) => routes?.owner(view) ?? name
	const capabilities = (id: EngineName) => routes?.capabilities(id) ?? engine.capabilities
	return {
		forAddress: (owner: Profile, input: string) => {
			const url = routes && webAddress(input)
			return routes && url ? engineOf(owner.siteEngines.choices, url.href, routes.names) : name
		},
		createView: (session: Session, id: EngineName) =>
			routes ? routes.createView(session, id) : engine.createPageView(session),
		engineOfView,
		syncCookies: (session: Session, url: string, last: EngineName) =>
			routes && webAddress(url) ? routes.syncCookies(session, url, last) : undefined,
		countsBlocked: (view: View | null | undefined) =>
			view
				? capabilities(engineOfView(view)).countsBlocked
				: !routes && engine.capabilities.countsBlocked,
		asksToLeave: (id: EngineName) => capabilities(id).asksToLeave,
	}
}
