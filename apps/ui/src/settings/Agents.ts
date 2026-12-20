/** Settings ▸ Agents: whether agents may control Bark, who is connected, and the command line tool. */
import { ActionId, BrowserState, ShellCommand } from "@bark/protocol"
import { Component, UiSchema } from "@effect/ui"
import { Schema } from "effect"
import { barkScreen } from "../tessera/screen.ts"
import { isMac } from "../keys.ts"
import { runAction, send, SendShellCommand } from "../SendShellCommand.ts"
import { TsActionButton, TsGroup, TsPage, TsRow, TsSwitch } from "./ts-parts.ts"
import { settingsStyles } from "../design/index.ts"

const AgentsMessage = UiSchema.TaggedEnum({
	ClickedAction: { id: ActionId },
	ClickedStopAgents: {},
})

const clicked = (id: ActionId) => AgentsMessage.ClickedAction({ id })

/** What the switch's row says of the agents connected now. */
const clientsText = (clients: number) =>
	clients === 0
		? "No agent is connected."
		: clients === 1
			? "1 agent is connected."
			: `${clients} agents are connected.`

export const AgentsSettings = barkScreen({
	name: "AgentsSettings",
	props: BrowserState,
	model: Schema.Struct({}),
	message: AgentsMessage,
})
	.make({
		init: () => ({}),
		update: {
			ClickedAction: ($, { id }) => $.run(runAction(id)),
			ClickedStopAgents: ($) => $.run(send(ShellCommand.cases.StopAgents.make({}))),
		},
		view: (h) => {
			const browser = h.props
			const { agent } = browser
			return TsPage(h).children(
				h.text
					.style(settingsStyles.intro())
					.tone("muted")
					.children(
						"Agents can control Bark through the local command line or MCP server. The sidebar marks tabs an agent is using.",
					),
				TsGroup(h, null, [
					TsRow(
						h,
						"Allow agent control",
						agent.enabled ? clientsText(agent.clients) : "Agents cannot connect to Bark.",
						TsSwitch(h, "Allow agent control", agent.enabled, () =>
							clicked("ToggleAgentControl"),
						),
					),
					agent.clients > 0 &&
						TsRow(
							h,
							"Connected agents",
							"Disconnect all agents and allow new connections.",
							h.button
								.variant("secondary")
								.destructive()
								.label("Disconnect")
								.on("press", () => AgentsMessage.ClickedStopAgents()),
						),
				]),
				TsGroup(h, "Command line", [
					TsRow(
						h,
						"bark",
						"Control Bark from your terminal.",
						TsActionButton(
							h,
							browser,
							"InstallCommandLineTool",
							clicked,
							isMac(browser) ? "Install…" : "Show location…",
						),
					),
				]),
			)
		},
	})
	.pipe(Component.provide(SendShellCommand.layer))
