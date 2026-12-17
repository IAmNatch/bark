/** Settings ▸ Agents: whether agents may control Bark, who is connected, and the command line tool. */
import { ActionId, BrowserState, ShellCommand } from "@bark/protocol"
import { Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { isMac } from "../keys.ts"
import { runAction, send, SendShellCommand } from "../SendShellCommand.ts"
import { ActionButton, Group, Page, Row, Switch } from "./parts.ts"
import { settingsPart } from "./part.ts"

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

export const AgentsSettings = Html.component({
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
			return Page(h).children(
				h.p
					.attrs(settingsPart("settings-intro"))
					.children(
						"Agents can control Bark through the local command line or MCP server. The sidebar marks tabs an agent is using.",
					),
				Group(h, null, [
					Row(
						h,
						"Allow agent control",
						agent.enabled ? clientsText(agent.clients) : "Agents cannot connect to Bark.",
						Switch(h, "Allow agent control", agent.enabled, clicked("ToggleAgentControl")),
					),
					agent.clients > 0 &&
						Row(
							h,
							"Connected agents",
							"Disconnect all agents and allow new connections.",
							h.button
								.attrs(settingsPart("settings-button", { destructive: true }))
								.on("click", AgentsMessage.ClickedStopAgents())
								.children("Disconnect"),
						),
				]),
				Group(h, "Command line", [
					Row(
						h,
						"bark",
						"Control Bark from your terminal.",
						ActionButton(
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
