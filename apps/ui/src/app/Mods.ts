import { providerControl, type ModView, type ProfileId } from "@bark/protocol"
import { listingFor } from "../mods/store.ts"
import { ModProviderButton, SidebarModCard } from "../tessera/chrome-page.ts"
import { ModFrame } from "./Widget.ts"
import { AppMessage, type H } from "./def.ts"

const ProviderButton = (h: H, profile: ProfileId, mod: ModView) => {
	const control = providerControl(mod)
	if (!control) return null
	const { title, action } = control
	const button = h
		.extension(ModProviderButton, {
			title,
			tooltip: mod.providerVersion ? `1Password extension ${mod.providerVersion}` : title,
			disabled: action === null,
		})
		.key(JSON.stringify([profile, mod.manifest.id, "provider"]))
	return action === null
		? button
		: button.on("press", () => AppMessage.ClickedModProvider({ profile, id: mod.manifest.id, action }))
}

export const SidebarMods = (
	h: H,
	profile: ProfileId,
	mods: ReadonlyArray<ModView>,
	position: "abovePins" | "belowPins",
) =>
	mods
		.filter(
			({ manifest, enabled, hidden }) =>
				enabled &&
				!hidden?.includes("sidebar") &&
				(manifest.sidebar || manifest.ui?.sidebar || manifest.provider) &&
				(manifest.sidebar?.position ?? "abovePins") === position,
		)
		.map((mod) => {
			if (mod.manifest.provider) return ProviderButton(h, profile, mod)
			const {
				manifest: { name, id, sidebar },
				rows,
				status,
			} = mod
			const listing = listingFor(id)
			const widget = mod.manifest.ui?.sidebar ?? sidebar?.widget
			return h
				.extension(SidebarModCard, {
					name,
					glyph: listing?.glyph,
					failed: status === "Failed",
					failedText: rows.length ? "Out of date" : "Unavailable",
					refreshable: sidebar?.source !== undefined,
					loading: status === "Loading",
					refreshTitle:
						sidebar?.source !== undefined
							? `Refresh · every ${sidebar.source.minutes} min`
							: undefined,
					hasWidget: widget !== undefined,
					rows: widget !== undefined ? [] : rows,
				})
				.key(JSON.stringify([profile, id]))
				.on("refresh", () => AppMessage.ClickedModRefresh({ profile, id }))
				.on("openLink", ({ url }) => AppMessage.ClickedModLink({ profile, id, url }))
				.children(
					widget !== undefined && ModFrame(h, profile, mod, "sidebar", { height: widget.height }),
				)
		})
