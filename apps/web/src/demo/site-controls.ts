import {
	BoostId,
	boostHostOf,
	changedBoost,
	emptyBoost,
	nextSiteDarkMode,
	zoomed,
	type Site,
	type SitePermissions,
	type ShellCommand,
	type Tab,
} from "@bark/protocol"

const ask: SitePermissions = {
	Camera: "Ask",
	Microphone: "Ask",
	Location: "Ask",
	Notifications: "Ask",
	Apps: "Ask",
	LocalNetwork: "Ask",
}

/** A demo profile has no OS permissions or persistent store. Keep decisions local to its example origins. */
export function siteControls() {
	const settings = new Map<string, Site>()
	const read = (tab: Tab, dark: boolean): Site => {
		const origin = new URL(tab.url).origin
		const host = boostHostOf(origin)
		const saved = settings.get(origin)
		const darkModeSetting = saved?.darkModeSetting ?? "Auto"
		return {
			origin,
			permissions: saved?.permissions ?? ask,
			muted: saved?.muted ?? false,
			darkModeSetting,
			darkMode: darkModeSetting === "Auto" ? dark : darkModeSetting === "Dark",
			zoom: saved?.zoom ?? 100,
			boostHost: host,
			boost: saved?.boost ?? null,
			...(host && { blocking: saved?.blocking ?? { host, on: true, blocked: 0, counted: true } }),
		}
	}
	const update = (site: Site, patch: Partial<Site>) => {
		if (site.origin) settings.set(site.origin, { ...site, ...patch })
	}
	const change = (site: Site, cmd: ShellCommand, dark: boolean) => {
		const { boost, blocking, permissions } = site
		switch (cmd._tag) {
			case "SetSitePermission":
				return update(site, { permissions: { ...permissions, [cmd.permission]: cmd.setting } })
			case "ToggleSiteBlocking":
				if (blocking) update(site, { blocking: { ...blocking, on: !blocking.on } })
				return
			case "ToggleSiteMuted":
				return update(site, { muted: !site.muted })
			case "ToggleSiteDarkMode":
				return update(site, {
					darkModeSetting: nextSiteDarkMode(site.darkModeSetting ?? "Auto", dark),
				})
			case "ZoomSite":
				return update(site, { zoom: zoomed(site.zoom, cmd.direction) })
			case "CreateBoost":
			case "ZapElements":
				if (!boost && site.boostHost)
					update(site, { boost: emptyBoost(BoostId.make(site.boostHost), site.boostHost) })
				return
			case "ChangeBoost":
				if (boost?.id === cmd.id)
					update(site, { boost: changedBoost(boost, { ...cmd.change, js: "" }) })
				return
			case "DeleteBoost":
				if (boost?.id === cmd.id) update(site, { boost: null })
		}
	}
	return { read, change, resetPermissions: (site: Site) => update(site, { permissions: ask }) }
}
