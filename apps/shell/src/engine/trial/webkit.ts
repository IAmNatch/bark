import { Effect, Layer } from "effect"
import { join } from "node:path"
import { developmentBrowser } from "../../runtime.ts"
import { portablePlatform } from "../portable/platform.ts"
import { EngineSetup } from "../registry.ts"
import { EngineId } from "@bark/protocol"
import { webKit } from "../webkit/bridge.ts"
import { acceptPages, handoff, launcherProfile, smoke } from "./window.ts"
import { checkFairPlay } from "./fairplay.ts"
import { checkNetflix } from "./netflix.ts"
import { checkWebKit } from "./smoke.ts"

const { transport, exited } = webKit(
	join(import.meta.dirname, "bark-webkit"),
	join(import.meta.dirname, "../../ui/dist"),
)
const runtime = developmentBrowser().pipe(
	Layer.provideMerge(
		Layer.mergeAll(
			portablePlatform(transport, launcherProfile()),
			handoff("WebKit"),
			// WebKit is this window's only engine, and the one its pages open in.
			Layer.succeed(EngineSetup, {
				primary: { id: EngineId.make("WebKit"), name: "WebKit" },
				others: [],
			}),
		),
	),
)
const fairPlay = process.env.BARK_TRIAL_FAIRPLAY === "1"
const hostExit = Effect.promise(() => exited).pipe(
	Effect.flatMap((code) =>
		code === 0 && !fairPlay ? Effect.void : Effect.die("WebKit exited with code " + code),
	),
)
const main = Effect.gen(function* () {
	yield* acceptPages()
	if (fairPlay) return yield* checkFairPlay
	if (process.env.BARK_TRIAL_NETFLIX === "1") yield* checkNetflix
	if (smoke) yield* checkWebKit
	else return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(runtime), Effect.raceFirst(hostExit))
for (const signal of ["SIGTERM", "SIGINT", "disconnect"] as const) process.once(signal, transport.quit)
try {
	await Effect.runPromise(main)
} finally {
	transport.quit()
	await exited
	if (process.connected) process.disconnect?.()
}
