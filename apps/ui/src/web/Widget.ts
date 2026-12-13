import { MOD_STATE_LIMIT, ModView, ProfileId, ShellCommand, WIDGET_URL } from "@bark/protocol"
import { Component, Mount } from "@effect/ui"

import { Effect, Schema, Stream } from "effect"

import { sendWidgetEvent } from "./bridge.ts"

const themeProperties = [
	"color-scheme",
	"--text",
	"--text-muted",
	"--accent",
	"--key",
	"--line",
	"--card",
	"--card-shadow",
	"--field",
	"--field-shadow",
	"--hover",
	"--pressed",
	"--palette",
]
const Surface = Schema.Literals(["sidebar", "toolbar", "littleArc", "newTab", "command", "window"])

/** The host binds the port to this installation. A frame cannot choose a profile, another mod or a shell command. */
export const Widget = Mount.make(
	"ModView",
	{
		args: {
			profile: ProfileId,
			id: Schema.String,
			instance: Schema.String,
			surface: Surface,
			command: Schema.String,
			name: Schema.String,
			source: Schema.String,
			rows: ModView.fields.rows,
			status: ModView.fields.status,
			shared: Schema.NullOr(Schema.String),
		},
	},
	(node: HTMLDivElement, initial, changes) =>
		Effect.gen(function* () {
			const frame = document.createElement("iframe")
			frame.setAttribute("sandbox", "allow-scripts")
			frame.referrerPolicy = "no-referrer"
			const { name, profile, id, instance, source, surface, command } = initial
			frame.title = name
			const theme = () => {
				const css = getComputedStyle(node)
				return Object.fromEntries(themeProperties.map((key) => [key, css.getPropertyValue(key)]))
			}
			const { port1, port2 } = new MessageChannel()
			let pending: number | undefined
			let next: string | undefined
			const flush = () => {
				if (next !== undefined)
					sendWidgetEvent(
						ShellCommand.cases.SetModState.make({ profile, id, instance, value: next }),
					)
				next = undefined
			}
			port1.onmessage = (event: MessageEvent<unknown>) => {
				if (event.data === "back" && surface === "command")
					return sendWidgetEvent(ShellCommand.cases.BackModCommand.make({}))
				if (
					!instance ||
					typeof event.data !== "string" ||
					event.data.length > MOD_STATE_LIMIT ||
					event.data === ""
				)
					return
				next = event.data
				if (pending === undefined) {
					flush()
					pending = window.setTimeout(() => {
						pending = undefined
						flush()
					}, 50)
				}
			}
			let data = { rows: initial.rows, status: initial.status, shared: initial.shared }
			let loaded = false
			const observer = new MutationObserver(() => {
				if (loaded) port1.postMessage({ theme: theme() })
			})
			const app = node.closest(".app, .palette-layer, .little-arc, .mod-window")
			if (app) observer.observe(app, { attributes: true, attributeFilter: ["style"] })
			frame.addEventListener(
				"load",
				() => {
					loaded = true
					// The initial recipient has an opaque origin. All later updates use the private port.
					frame.contentWindow?.postMessage(
						{ source, surface, command, theme: theme(), data },
						"*",
						[port2],
					)
					if (surface === "command") frame.focus()
				},
				{ once: true },
			)
			frame.src = WIDGET_URL
			node.append(frame)
			yield* Stream.runForEach(changes, ({ rows, status, shared }) =>
				Effect.sync(() => {
					data = { rows, status, shared }
					if (loaded) port1.postMessage({ data })
				}),
			).pipe(
				Effect.ensuring(
					Effect.sync(() => {
						window.clearTimeout(pending)
						flush()
						observer.disconnect()
						port1.close()
						frame.remove()
					}),
				),
			)
			return Component.noop
		}),
)
