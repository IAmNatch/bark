import { type SyncRequest, SyncStatus } from "@bark/protocol"
import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Match, Redacted, Schema } from "effect"
import { ShellBridge } from "./ShellBridge.ts"
import { settingsPart } from "./settings/part.ts"

const Secret = Schema.Redacted(Schema.String)
const Operation = Schema.Literals(["Create", "Join", "Now", "Disconnect"])
const Setup = Operation.pick(["Create", "Join"])
const Message = UiSchema.TaggedEnum({
	Begin: { mode: Setup },
	Edited: { confirm: Schema.Boolean, value: Secret },
	Submit: { operation: Operation },
	Cancel: {},
})
const blank = () => ({ mode: null, passphrase: Redacted.make(""), confirmation: Redacted.make("") })

/** Redact command arguments too. Only the dedicated, overlay-only IPC message carries the secret. */
class SendSync extends Command.Service<SendSync>()("settings/SendSync", {
	args: { operation: Operation, passphrase: Secret },
	success: Component.Noop,
}) {
	static readonly layer = this.toLayer(
		ShellBridge.useSync(
			(bridge) =>
				({ operation, passphrase }) =>
					Effect.sync(() => {
						const request: SyncRequest = Match.value(operation).pipe(
							Match.whenOr("Create", "Join", (_tag) => ({
								_tag,
								passphrase: Redacted.value(passphrase),
							})),
							Match.whenOr("Now", "Disconnect", (_tag) => ({ _tag })),
							Match.exhaustive,
						)
						bridge.sync(request)
						return Component.noop
					}),
		),
	)
}

export const SyncSettings = Html.component({
	name: "SyncSettings",
	props: SyncStatus,
	model: Schema.Struct({ mode: Schema.NullOr(Setup), passphrase: Secret, confirmation: Secret }),
	message: Message,
})
	.make({
		init: blank,
		update: {
			Begin: ($, { mode }) => $.evolve({ ...blank(), mode }),
			Edited: ($, { confirm, value }) =>
				$.evolve(confirm ? { confirmation: value } : { passphrase: value }),
			Cancel: ($) => $.evolve(blank()),
			Submit: ($, { operation }) =>
				$.evolve(blank()).run(SendSync.make({ operation, passphrase: $.model.passphrase })),
		},
		view: (h, { mode, passphrase, confirmation }) => {
			const { connected, busy, lastSync, problem } = h.props
			const create = mode === "Create"
			const value = Redacted.value(passphrase)
			const mismatch = create && value !== Redacted.value(confirmation)
			const disabled = value.trim().length < 12 || value.length > 1024 || mismatch
			const button = (label: string, message: typeof Message.Type, primary = false, inactive = false) =>
				h.button
					.attrs(settingsPart("settings-button", { primary }))
					.disabled(busy || inactive)
					.on("click", message)
					.children(label)
			const field = (confirm: boolean) => {
				const label = confirm
					? "Repeat passphrase"
					: create
						? "New passphrase · at least 12 characters"
						: "Sync passphrase"
				return h.label.attrs(settingsPart("settings-store-field")).children(
					h.input
						.attrs({
							type: "password",
							"aria-label": label,
							placeholder: label,
							autocomplete: "off",
							maxlength: "1024",
						})
						.value(confirm ? Redacted.value(confirmation) : value)
						.on("input", ({ value }) => Message.Edited({ confirm, value: Redacted.make(value) })),
				)
			}
			const status = busy
				? "Syncing…"
				: connected
					? lastSync === null
						? "Sync is on"
						: "Last synced " + new Date(lastSync).toLocaleTimeString()
					: "Sync is off"
			const detail = connected
				? "Bark checks every minute. Disconnecting keeps your local data and the encrypted folder."
				: "Share profiles, pinned web tabs, folders, themes, address bar position and quit confirmation through a folder such as iCloud Drive. Private profiles stay here."
			const instructions = create
				? "Choose a unique passphrase and keep it in a password manager. Bark can’t recover it. Bark creates a new Bark Sync folder inside the folder you choose."
				: "Use your original passphrase and choose the folder containing Bark Sync. Your pins will merge. Matching profiles and preferences will use the folder’s settings."
			const controls = connected
				? [
						button("Sync now", Message.Submit({ operation: "Now" }), true),
						button("Disconnect", Message.Submit({ operation: "Disconnect" })),
					]
				: mode
					? [
							button("Choose folder…", Message.Submit({ operation: mode }), true, disabled),
							button("Cancel", Message.Cancel()),
						]
					: [
							button("Set up sync", Message.Begin({ mode: "Create" }), true),
							button("Join existing sync", Message.Begin({ mode: "Join" })),
						]
			const summary = h.div.attrs(settingsPart("settings-row-text")).children(
				h.span.attrs(settingsPart("settings-row-label")).attr("role", "status").children(status),
				h.span.attrs(settingsPart("settings-row-detail")).children(detail),
				problem &&
					h.span
						.attrs(settingsPart("settings-store-note", { "tone-error": true }))
						.attr("role", "alert")
						.children(problem),
			)
			const setup =
				!busy &&
				mode &&
				!connected &&
				h.div
					.attrs(settingsPart("settings-row-text"))
					.children(
						h.span.attrs(settingsPart("settings-row-detail")).children(instructions),
						field(false),
						create && field(true),
						mismatch &&
							Redacted.value(confirmation) &&
							h.span
								.attrs(settingsPart("settings-store-note", { "tone-error": true }))
								.children("Passphrases don’t match."),
					)
			return h.section
				.attrs(settingsPart("settings-group"))
				.children(
					h.h3.attrs(settingsPart("settings-group-title")).children("Encrypted folder sync"),
					h.div
						.attrs(settingsPart("settings-card"))
						.children(
							h.div.attrs(settingsPart("settings-row")).children(summary),
							setup && h.div.attrs(settingsPart("settings-row")).children(setup),
							h.div.attrs(settingsPart("settings-row")).children(...controls),
						),
				)
		},
	})
	.pipe(Component.provide(SendSync.layer))
