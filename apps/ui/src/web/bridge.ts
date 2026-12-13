import { ShellCommand, type SyncRequest } from "@bark/protocol"
import { Layer, Effect, Schema, Stream } from "effect"
import { ShellBridge, bridgeFrom, type BarkPreload } from "../ShellBridge.ts"
declare global {
	interface Window {
		readonly bark?: BarkPreload
	}
}

const encodeCommand = Schema.encodeSync(ShellCommand)
export const bridgeLayer = Layer.effect(
	ShellBridge,
	Effect.sync(() => {
		const preload = window.bark
		if (preload === undefined) {
			return {
				states: Stream.never,
				sync: (_request: SyncRequest) => undefined,
				histories: Stream.never,
				send: (_command: ShellCommand) => Effect.void,
				sendNow: (_command: ShellCommand) => undefined,
			}
		}
		return bridgeFrom(preload)
	}),
)

/** Only the trusted frame owner chooses a command. The source of a widget cannot access this bridge. */
export const sendWidgetEvent = (command: Extract<ShellCommand, { _tag: "BackModCommand" | "SetModState" }>) =>
	window.bark?.send(encodeCommand(command))
