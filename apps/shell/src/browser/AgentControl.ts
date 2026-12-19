/** One driving set per browser. The control server owns clients and TabStore owns rendering. */
import type { AgentState, TabId } from "@bark/protocol"
import { Context, Effect, Layer } from "effect"
import { BrowserPrefs } from "./BrowserPrefs.ts"
import { BrowserRuntime } from "./BrowserRuntime.ts"

export class AgentControl extends Context.Service<AgentControl>()("bark/browser/AgentControl", {
	make: Effect.gen(function* () {
		const { initialAgentEnabled, saveAgentEnabled } = yield* BrowserPrefs
		const { publish } = yield* BrowserRuntime
		const stopListeners = new Set<() => void>()
		let state: AgentState = { enabled: initialAgentEnabled, clients: 0, driving: [] }
		return {
			onStopAgents: (listener: () => void) => {
				stopListeners.add(listener)
				return () => stopListeners.delete(listener)
			},
			notifyStopAgents: () => {
				for (const listener of stopListeners) listener()
			},
			current: () => state,
			isDriven: (id: TabId) => state.driving.includes(id),
			forgetDriven: (id: TabId) => {
				if (state.driving.includes(id))
					state = { ...state, driving: state.driving.filter((each) => each !== id) }
			},
			update: (clients: number, driving: ReadonlyArray<TabId>) => {
				state = { ...state, clients, driving }
			},
			toggle: () => {
				state = { ...state, enabled: !state.enabled }
				saveAgentEnabled(state.enabled)
				publish()
			},
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
