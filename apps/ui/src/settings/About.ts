/** Settings ▸ About: Bark's version, its updates and the ways back to its help. */
import {
	ActionId,
	BrowserState,
	ShellCommand,
	shortcutOf,
	supports,
	updateBusy,
	type UpdateState,
	UpdateStatus,
} from "@bark/protocol"
import { Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { isMac, shortcutText } from "../keys.ts"
import { runAction, send, SendShellCommand } from "../SendShellCommand.ts"
import { ActionButton, Group, Page, Row, Switch } from "./parts.ts"
import { settingsPart } from "./part.ts"

const AboutMessage = UiSchema.TaggedEnum({
	ClickedAction: { id: ActionId },
	ClickedBetaUpdates: { enabled: Schema.Boolean },
})

const clicked = (id: ActionId) => AboutMessage.ClickedAction({ id })

/** What the update line says now. */
export const updateText = (update: UpdateState): string =>
	UpdateStatus.match(update.status, {
		Idle: () => "Bark looks for updates at launch and every few hours.",
		Checking: () => "Checking for updates…",
		Downloading: () => "Downloading an update…",
		UpToDate: () => "Bark is up to date.",
		Ready: ({ version }) => `Bark ${version} is ready, and installs when Bark restarts.`,
		Failed: ({ message }) => message,
	})

export const AboutSettings = Html.component({
	name: "AboutSettings",
	props: BrowserState,
	model: Schema.Struct({}),
	message: AboutMessage,
})
	.make({
		init: () => ({}),
		update: {
			ClickedAction: ($, { id }) => $.run(runAction(id)),
			ClickedBetaUpdates: ($, { enabled }) =>
				$.run(send(ShellCommand.cases.SetBetaUpdates.make({ enabled }))),
		},
		view: (h) => {
			const browser = h.props
			const ready = UpdateStatus.guards.Ready(browser.update.status)
			const shortcuts = shortcutOf("ShowShortcuts", browser.keyBindings)
			return Page(h).children(
				h.div
					.attrs(settingsPart("settings-about"))
					.children(
						h.span
							.attrs(settingsPart("settings-about-mark"))
							.children(h.span.class("mark").attr("aria-hidden", "true")),
						h.div
							.attrs(settingsPart("settings-about-text"))
							.children(
								h.span.attrs(settingsPart("settings-about-name")).children("Bark"),
								h.span
									.attrs(settingsPart("settings-row-detail"))
									.children(`Version ${browser.update.version}`),
							),
					),
				supports(browser, "Updates") &&
					Group(h, "Updates", [
						Row(
							h,
							"Software update",
							updateText(browser.update),
							ready
								? ActionButton(
										h,
										browser,
										"RestartToUpdate",
										clicked,
										"Restart to update",
										true,
									)
								: ActionButton(h, browser, "CheckForUpdates", clicked, "Check now"),
						),
						Row(
							h,
							"Beta updates",
							ready
								? "Changing this setting won’t cancel the update that’s ready to install."
								: browser.betaUpdates
									? "Turn off to switch back when a newer stable version is available."
									: "Try new features early. Beta versions may be less reliable.",
							Switch(
								h,
								"Beta updates",
								browser.betaUpdates,
								AboutMessage.ClickedBetaUpdates({ enabled: !browser.betaUpdates }),
								updateBusy(browser.update.status),
							),
						),
					]),
				Group(h, "Help", [
					Row(
						h,
						"Keyboard shortcuts",
						shortcuts === null
							? "Search all shortcuts."
							: `Press ${shortcutText(shortcuts, isMac(browser))} to search all shortcuts.`,
						ActionButton(h, browser, "ShowShortcuts", clicked, "Show"),
					),
					Row(
						h,
						"Welcome to Bark",
						"Revisit the setup guide.",
						ActionButton(h, browser, "ShowOnboarding", clicked, "Open…"),
					),
					Row(
						h,
						"Intro",
						"Play the opening animation with sound.",
						ActionButton(h, browser, "PlayIntro", clicked, "Replay"),
					),
				]),
			)
		},
	})
	.pipe(Component.provide(SendShellCommand.layer))
