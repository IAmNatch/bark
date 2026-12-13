import { webStyle, webOnly, styled } from "../presentation.ts"
import type { BrowserState, ModView, ProfileId } from "@bark/protocol"
import type { Html } from "@effect/ui/html"
import { Icon } from "../Icon.ts"
type Surface = "sidebar" | "toolbar" | "littleArc" | "newTab" | "command" | "window"
export const ModFrame = <Msg>(
	h: Html.H<Msg>,
	profile: ProfileId,
	mod: ModView,
	surface: Surface,
	dimensions: { height: number | "window"; width?: number },
	command = "",
) => {
	const {
		manifest: { id, name, ui, sidebar },
		rows,
		status,
		instance,
		shared,
	} = mod
	const source = ui?.source ?? sidebar?.widget?.source
	if (!source || !mod.enabled) return null
	return webOnly(
		webStyle(
			h.div
				.class("mod-widget", "mod-widget-" + surface)
				.key(JSON.stringify([profile, id, instance ?? source, surface, command]))
				.attrs({
					"data-mod": id,
					"data-surface": surface,
					"data-command": command,
					"data-profile": profile,
					"data-width": dimensions.width?.toString(),
					"data-height": String(dimensions.height),
				}),
			(paint) => paint.size(dimensions.height, dimensions.width),
		),
		(element, adapter) =>
			element.onMount(
				adapter.Widget({
					profile,
					id,
					instance: instance ?? "",
					surface,
					command,
					name,
					source,
					rows,
					status,
					shared: shared ?? null,
				}),
			),
	)
}

export const ModStrip = <Msg>(
	h: Html.H<Msg>,
	browser: BrowserState,
	surface: "toolbar" | "littleArc",
	open: (id: string, command: string) => Msg,
) => {
	const entries = browser.mods.filter(
		(mod) => mod.enabled && !mod.hidden?.includes(surface) && mod.manifest.ui?.[surface],
	)
	if (!entries.length) return null
	return h.div
		.class("mod-strip")
		.attr("aria-label", "Bark mods")
		.children(
			entries.map((mod) => {
				const { name, id, ui } = mod.manifest
				const command = mod.hidden?.includes("commands") ? undefined : ui?.commands?.[0]
				const title = command && (surface === "littleArc" ? "Pop out " : "Open ") + command.title
				return styled(h.div, { layout: "row", expand: false, radius: 7, background: "key" })
					.key(id)
					.class("mod-compact")
					.attr("title", name)
					.children(
						ModFrame(h, browser.activeProfileId, mod, surface, {
							width: ui?.[surface]?.width ?? 28,
							height: 28,
						}),
						command &&
							h.button
								.class("mod-expand")
								.attrs({ "aria-label": title, title })
								.on("click", open(id, command.id))
								.children(Icon(h, surface === "littleArc" ? "expand" : "chevron-down")),
					)
			}),
		)
}
