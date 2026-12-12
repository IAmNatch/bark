import { Effect, Layer } from "effect"
import { app, BaseWindow } from "electron"
import { Browser } from "../../browser.ts"
import { makeTimer } from "../../timers.ts"
import { installMenu } from "../../menu.ts"
import { developmentBrowser } from "../../runtime.ts"
import { chromeUserAgent } from "../../user-agent.ts"
import { ElectronDesktop } from "./ElectronDesktop.ts"
import { ElectronEngine } from "./ElectronEngine.ts"
import { quitWithoutAsking } from "./quitting.ts"
import { acceptPages, handoff, profile, smoke } from "../trial/window.ts"
import { connectWebKit } from "./hybrid.ts"
import { checkChromium, checkHybrid } from "../trial/smoke.ts"

const hybrid = process.env.BARK_TRIAL_HYBRID === "1"
app.setName(hybrid ? "Bark Hybrid" : "Bark Chromium")
app.setPath("userData", profile)
app.userAgentFallback = chromeUserAgent(app.userAgentFallback)
process.once("disconnect", quitWithoutAsking)
process.once("SIGTERM", quitWithoutAsking)
const embedded = hybrid ? connectWebKit(profile) : undefined
const platform = embedded?.platform ?? Layer.mergeAll(ElectronEngine, handoff("Chromium"))
const runtime = developmentBrowser().pipe(Layer.provideMerge(Layer.mergeAll(platform, ElectronDesktop)))
Effect.runPromise(
	Effect.gen(function* () {
		yield* installMenu
		yield* acceptPages
		if (embedded) {
			if (smoke) {
				const [first] = BaseWindow.getAllWindows()
				yield* checkHybrid(embedded.clickAt)
				if (!first || BaseWindow.getAllWindows().length !== 1 || first.isDestroyed())
					return yield* Effect.die("The host window changed")
				console.log("Both engines used the same native window")
				first.close()
			}
			return yield* Effect.never
		}
		// Keep the window available briefly in case the next handoff is already on its way.
		const browser = yield* Browser
		const idle = yield* makeTimer
		const stop = browser.onChange(() => {
			if (browser.hasTabs() || browser.state().overlay !== null) return idle.cancel()
			idle.startIfIdle(
				"5 seconds",
				Effect.sync(() => {
					if (!browser.window.isDestroyed() && !browser.hasTabs()) browser.window.close()
				}),
			)
		})
		yield* Effect.addFinalizer(() => Effect.sync(stop))
		if (smoke) yield* checkChromium
		return yield* Effect.never
	}).pipe(Effect.scoped, Effect.provide(runtime)),
).catch((error) => {
	console.error(error)
	app.exit(1)
})
