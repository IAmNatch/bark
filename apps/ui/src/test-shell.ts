/** An empty profile and a shell that records commands for Effect UI tests. */
import {
	type BrowserState,
	type History,
	type PaletteMemory,
	type SuggestedSearches,
	type ShellCommand,
	type SyncRequest,
} from "@bark/protocol"
import { TestHtmlHost as HtmlTestHost } from "@effect/ui/html/testing"
import { Context, Effect, Layer, PubSub, Stream } from "effect"
import { activeBrowserStates, ShellBridge } from "./ShellBridge.ts"
import { emptyBrowser } from "./empty-browser.ts"

export const testBrowser = emptyBrowser

/** Effect UI's test host: it tracks focus, which `HtmlPlay.blur` needs. */
export const TestHtmlHost = HtmlTestHost.layer()

/** One document per test. State replays to new subscribers, history arrives only while listening. */
export class TestShell extends Context.Service<TestShell>()("test/Shell", {
	make: (recorded?: Array<ShellCommand>) =>
		Effect.gen(function* () {
			const sent = recorded ?? []
			const operations: Array<SyncRequest["_tag"]> = []
			const states = yield* PubSub.unbounded<BrowserState>({ replay: 1 })
			const histories = yield* PubSub.unbounded<History>()
			const memories = yield* PubSub.unbounded<PaletteMemory>()
			const suggested = yield* PubSub.unbounded<SuggestedSearches>()
			const sendNow = (command: ShellCommand) => {
				sent.push(command)
			}
			return {
				sent,
				operations,
				state: (state: BrowserState) => PubSub.publish(states, state),
				history: (history: History) => PubSub.publish(histories, history),
				paletteMemory: (memory: PaletteMemory) => PubSub.publish(memories, memory),
				suggestions: (suggestion: SuggestedSearches) => PubSub.publish(suggested, suggestion),
				bridge: ShellBridge.of({
					states: Stream.fromPubSub(states),
					statesWhen: (active) => activeBrowserStates(Stream.fromPubSub(states), active),
					histories: Stream.fromPubSub(histories),
					paletteMemories: Stream.fromPubSub(memories),
					suggestedSearches: Stream.fromPubSub(suggested),
					visitPages: Stream.never,
					// Never retain passphrases in a test log.
					sync: (request) => {
						operations.push(request._tag)
					},
					send: (command) => Effect.sync(() => sendNow(command)),
					sendNow,
				}),
			}
		}),
}) {
	static readonly layer = (sent?: Array<ShellCommand>) => Layer.effect(this, this.make(sent))
}

export const testShell = (sent?: Array<ShellCommand>) =>
	Layer.effect(
		ShellBridge,
		TestShell.useSync((shell) => shell.bridge),
	).pipe(Layer.provideMerge(TestShell.layer(sent)))
