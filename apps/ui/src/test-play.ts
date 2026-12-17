import { HtmlPlay, TestGlobalEvents } from "@effect/ui/html/testing"
import { TestClock } from "effect/testing"
import { Overlay } from "./Overlay.ts"
import type { TestHost } from "@effect/ui/testing"
import { Effect, Layer, type Scope } from "effect"
import { IntroSound } from "./IntroSound.ts"
import { tesseraTestHost } from "./tessera/test-host.ts"
import { TestHtmlHost, TestShell, testShell } from "./test-shell.ts"

/** The test host for both documents. `flush` is when a render runs among the scheduler's work (`TestHost.Flush`). */
export const overlayHostWith = (flush?: TestHost.Flush) =>
	Layer.mergeAll(
		tesseraTestHost(flush).pipe(Layer.provideMerge(TestHtmlHost)),
		Layer.succeed(IntroSound, { play: Effect.void, fade: Effect.void }),
	)

export const overlayHost = overlayHostWith()

export const mountOverlay = Effect.gen(function* () {
	const shell = yield* TestShell
	const play = yield* HtmlPlay.make(Overlay, {})
	return { play, shell }
})

const playLayer = Layer.mergeAll(overlayHost, testShell(), TestClock.layer(), TestGlobalEvents.layer)

/** A fresh host, virtual clock and recording bridge per test, closed together. */
export const runPlay = <E>(program: Effect.Effect<void, E, Layer.Success<typeof playLayer> | Scope.Scope>) =>
	program.pipe(Effect.scoped, Effect.provide(playLayer), Effect.runPromise)
