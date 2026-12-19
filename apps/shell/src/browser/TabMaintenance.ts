/** Tab sleep and archiving use the same live state as tab rendering and page teardown. */
import { Desktop } from "@bark/engine/desktop"
import { Context, Effect, Layer, Schedule } from "effect"
import { ARCHIVE_CHECK_MS } from "../archive.ts"
import { AgentControl } from "./AgentControl.ts"
import { BrowserPrefs } from "./BrowserPrefs.ts"
import { BrowserRuntime } from "./BrowserRuntime.ts"
import type { CommandHandlers } from "./commands.ts"
import { PageLifecycle } from "./PageLifecycle.ts"
import { ProfileRegistry } from "./ProfileRegistry.ts"
import { SecondaryWindows } from "./SecondaryWindows.ts"
import { makeSleepAndArchive } from "./sleep-and-archive.ts"
import { TabStore } from "./TabStore.ts"
import { WindowChrome } from "./WindowChrome.ts"

const LIFECYCLE_CHECK_MS = 60 * 1_000

export class TabMaintenance extends Context.Service<TabMaintenance>()("bark/browser/TabMaintenance", {
	make: Effect.gen(function* () {
		const { isDriven } = yield* AgentControl
		const { prefs, changeLayout } = yield* BrowserPrefs
		const { clock, runFork, publish, publishNow, tearingDown } = yield* BrowserRuntime
		const { overlays } = yield* WindowChrome
		const { profiles, current } = yield* ProfileRegistry
		const { tabs, tabPersistence, isShown, closeAll, select, addTab } = yield* TabStore
		const { closePage, isClosing } = yield* PageLifecycle
		const { littleArcs, littleArcWindows, floatingVideos, pagePlaying } = yield* SecondaryWindows
		const desktop = yield* Desktop
		const { manage, archiveIdle, archive, commands } = yield* makeSleepAndArchive({
			profile: current,
			profiles,
			tabs,
			littleArcs,
			now: () => clock.currentTimeMillisUnsafe(),
			tearingDown,
			memory: () => desktop.memory?.(),
			processMemory: () => desktop.processMemory?.(),
			memorySaver: () => prefs().memorySaver,
			isShown,
			isDriven,
			closing: isClosing,
			pictured: floatingVideos.pictured,
			playing: (contents) => pagePlaying.get(contents) === true,
			focusedLittleArc: littleArcWindows.focusedLittleArc,
			closePage,
			closeAll,
			closeArchive: () => overlays.closeIfShowing("Archive"),
			select,
			addTab,
			changed: tabPersistence.changed,
			runFork,
			publish,
			publishState: Effect.sync(publishNow),
		})

		// Subscribe only after all restored profiles and the sync controller are ready.
		const start = Effect.gen(function* () {
			yield* Effect.sync(manage).pipe(
				Effect.schedule(Schedule.spaced(LIFECYCLE_CHECK_MS)),
				Effect.forkScoped,
			)
			yield* Effect.sync(archiveIdle).pipe(
				Effect.schedule(Schedule.spaced(ARCHIVE_CHECK_MS)),
				Effect.forkScoped,
			)
		})
		const settings = {
			SetMemorySaver: ({ mode }) => {
				if (changeLayout({ memorySaver: mode })) manage()
			},
		} satisfies CommandHandlers<"SetMemorySaver">
		return { start, archive, commands: { ...commands, ...settings } }
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
