/**
 * What a session adds to its pages' own menus on a host that shows them itself (`Session.setPageMenu`):
 * WebKit's menu opens in the native process at once, with no time to ask the shell, so each profile's items
 * wait there (`pageMenu`), and the one chosen comes back by its key (`MenuItem`).
 */
import type { PageMenu } from "@bark/engine"
import type { PageTransportDefinition } from "./transport.ts"

export const makePageMenus = (transport: PageTransportDefinition) => {
	/** What each item chosen runs, by its key: keys are never used again, so a stale one runs nothing. */
	const runs = new Map<number, () => void>()
	/** Each profile's keys, for its items to go when they are replaced. */
	const keys = new Map<string, ReadonlyArray<number>>()
	let next = 0
	const set = (profile: string, menu: PageMenu) => {
		for (const key of keys.get(profile) ?? []) runs.delete(key)
		const items = menu.items.map(({ label, context, run }) => {
			const key = ++next
			runs.set(key, run)
			return { key, label, context }
		})
		keys.set(
			profile,
			items.map(({ key }) => key),
		)
		transport.send({ op: "pageMenu", id: 0, profile, label: menu.label, items })
	}
	return {
		set,
		/** The session closed: its items go, here and in the host. */
		forget: (profile: string) => set(profile, { label: "", items: [] }),
		/** A page's menu item was chosen. */
		chosen: ({ key }: { readonly key: number }) => runs.get(key)?.(),
	}
}
