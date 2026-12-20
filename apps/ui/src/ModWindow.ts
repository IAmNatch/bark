import { BrowserState, modCommand } from "@bark/protocol"
import { Subscription, UiSchema } from "@effect/ui"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Schema, Stream } from "effect"
import { ShellBridge } from "./ShellBridge.ts"
import { ModFrame } from "./tessera/extensions.ts"

const Message = UiSchema.TaggedEnum({ Changed: { state: BrowserState } })

/** The native window owns the title bar and its controls. Only its content is supplied by the mod. */
export const ModWindow = UI.core({
	name: "ModWindow",
	props: Schema.Struct({ id: Schema.String, command: Schema.String }),
	model: Schema.Struct({ browser: Schema.NullOr(BrowserState) }),
	message: Message,
}).make({
	init: () => ({ browser: null }),
	update: { Changed: ($, { state }) => $.evolve({ browser: state }) },
	subscriptions: () => [
		Subscription.make(
			"state",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				Stream.map((state) => Message.Changed({ state })),
			),
		),
	],
	view: (h, { browser }) => {
		const mod = browser?.mods.find((each) => each.manifest.id === h.props.id)
		const entry = modCommand(mod, h.props.command)
		const source = mod?.manifest.ui?.source ?? mod?.manifest.sidebar?.widget?.source
		return h.frame.surface("flush").children(
			h.stack
				.axis("horizontal")
				.children(h.text.children(`${mod?.manifest.name ?? ""} · ${entry?.title ?? ""}`)),
			browser !== null &&
				mod !== undefined &&
				mod.enabled &&
				source !== undefined &&
				entry !== undefined &&
				h
					.extension(ModFrame, {
						mod: mod.manifest.id,
						profile: browser.activeProfileId,
						surface: "window",
						command: entry.id,
						height: "window",
					})
					.key(
						JSON.stringify([
							browser.activeProfileId,
							mod.manifest.id,
							mod.instance ?? source,
							"window",
							entry.id,
						]),
					),
		)
	},
})
