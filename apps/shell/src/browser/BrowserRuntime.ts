/**
 * Shared browser runtime primitives: the browser's layer scope, forked fiber runtime, serialized disk
 * writes held across quit, host capabilities, throttled UI state publishing (`Cell` + `publish`), and
 * change / stop-agent listeners.
 */
import { Engine, EngineHandoff, type HostWindow } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import type { HostFeature } from "@bark/protocol"
import { Clock, Context, Effect, FiberSet, Layer, Match } from "effect"
import { windowModeOf } from "../env.ts"
import { Storage } from "../storage.ts"
import { makeTimer } from "../timers.ts"
import { makeCells } from "./cell.ts"
import { makeTabEngines } from "./tab-engines.ts"

const PUBLISH_INTERVAL_MS = 16

export class BrowserRuntime extends Context.Service<BrowserRuntime>()("bark/browser/BrowserRuntime", {
	make: Effect.gen(function* () {
		const engine = yield* Engine
		const routes = engine.routes
		const handoff = yield* EngineHandoff
		const trial = routes ?? handoff
		/** The standalone WebKit trial's origins to hand to Chromium, until the window closes. */
		const chromiumSites = new Set<string>()
		/** Which engine each page is made in (`tab-engines.ts`). */
		const tabEngines = makeTabEngines(engine)

		const desktop = yield* Desktop
		const storage = yield* Storage
		const clock = yield* Clock.Clock
		/** When this session began: the tab switcher lists only tabs shown since (`recent-tabs.ts`). */
		const launchedAt = clock.currentTimeMillisUnsafe()

		/** Runs what the engine's callbacks start, which are not Effects, with the layer's services. */
		const runFork = yield* FiberSet.makeRuntime()
		/** The layer's scope: what listens for as long as the browser runs. */
		const browserScope = yield* Effect.scope

		// Let pending profile writes finish before shutdown interrupts the browser's fibers.
		// Otherwise a profile deleted just before quitting can return on the next launch.
		const pendingWrites = yield* FiberSet.make<boolean, never>()
		const save = yield* FiberSet.runtime(pendingWrites)()
		desktop.holdQuit(FiberSet.awaitEmpty(pendingWrites))
		const write = (file: string, text: string) => void save(storage.save(file, text))
		const userData = desktop.path("userData")

		/** What this host cannot do of what the UI offers. It does not change while Bark runs. */
		const unsupported: ReadonlyArray<HostFeature> = [
			...new Set<HostFeature>([
				...engine.capabilities.unsupported,
				...(engine.capabilities.pictureInPicture ? [] : ["PictureInPicture" as const]),
				...(engine.capabilities.extensions ? [] : ["Extensions" as const]),
				...(desktop.unsupported ?? []),
			]),
		]

		const windowMode = yield* windowModeOf(process.env)
		/** Shows a window as `BARK_WINDOW` says: in front, behind the current app, or not at all. */
		const showIn = (target: HostWindow) =>
			Match.value(windowMode).pipe(
				Match.when("shown", () => target.show()),
				Match.when("background", () => target.showInactive()),
				Match.when("hidden", () => undefined),
				Match.exhaustive,
			)

		/**
		 * Set once the main window starts to close. Its views go with it, and each tab's `destroyed` follows
		 * the window's own: closing those tabs one by one would touch the destroyed window, and saving after
		 * each would forget the Favorites and Pinned tabs that are to be restored next time.
		 */
		let mainWindow: HostWindow | undefined
		let windowClosing = false
		const bindMainWindow = (window: HostWindow) => {
			mainWindow = window
		}
		const markClosing = () => {
			windowClosing = true
		}
		const tearingDown = () => windowClosing || (mainWindow?.isDestroyed() ?? false)

		/** Who wants to hear about every state publish: the control server, for `watch` and agent control. */
		const listeners = new Set<() => void>()
		const stopListeners = new Set<() => void>()
		const beforePublish = new Set<() => void>()
		let publisher: () => void = () => {}

		const publishing = yield* makeTimer
		let publishedAt = 0
		const publishState = Effect.sync(() => publisher())

		/** Sends the state to the UI once whatever else is changing now has changed too. */
		const publish = () => {
			for (const hook of beforePublish) hook()
			return publishing.startIfIdle(
				Math.max(0, PUBLISH_INTERVAL_MS - (performance.now() - publishedAt)),
				publishState,
			)
		}

		/** State the UI is drawn from, whose changes send it the state (`browser/cell.ts`). */
		const cell = makeCells(() => publish())

		return {
			engine,
			routes,
			handoff,
			trial,
			chromiumSites,
			tabEngines,
			clock,
			launchedAt,
			runFork,
			browserScope,
			save,
			write,
			userData,
			unsupported,
			windowMode,
			showIn,
			bindMainWindow,
			markClosing,
			tearingDown,
			cell,
			publish,
			publishNow: () => publisher(),
			setPublisher: (next: () => void) => {
				publisher = next
			},
			markPublished: () => {
				publishedAt = performance.now()
			},
			runBeforePublish: () => {
				for (const hook of beforePublish) hook()
			},
			onBeforePublish: (hook: () => void) => {
				beforePublish.add(hook)
				return () => {
					beforePublish.delete(hook)
				}
			},
			onChange: (listener: () => void) => {
				listeners.add(listener)
				return () => listeners.delete(listener)
			},
			notifyChange: () => {
				for (const listener of listeners) listener()
			},
			onStopAgents: (listener: () => void) => {
				stopListeners.add(listener)
				return () => stopListeners.delete(listener)
			},
			notifyStopAgents: () => {
				for (const listener of stopListeners) listener()
			},
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
