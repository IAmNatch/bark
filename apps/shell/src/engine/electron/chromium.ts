import { spawn } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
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
import { fairPlayDemo, serveCheck } from "../trial/check.ts"
import { checkFairPlay } from "../trial/fairplay.ts"
import { acceptPages, handoff, launcherProfile, smoke } from "../trial/window.ts"
import { hybridPlatform } from "./hybrid.ts"
import { NativeHost } from "../webkit/host.ts"
import { checkChromium, checkHybrid } from "../trial/smoke.ts"

// A packaged preview has no launcher. It must never open the user's release profile,
// inherit a profile path to delete, or attach a control server.
const hybrid = app.isPackaged || process.env.BARK_TRIAL_HYBRID === "1"
const profile = app.isPackaged ? mkdtempSync(join(tmpdir(), "bark-preview-")) : launcherProfile()
if (app.isPackaged) {
	process.env.BARK_TELEMETRY = "0"
	process.env.BARK_CONTROL = "0"
	writeFileSync(join(profile, "intro.json"), JSON.stringify({ played: true }))
	const cleanup = spawn(join(process.resourcesPath, "preview-cleanup"), [basename(profile)], {
		env: { TMPDIR: tmpdir() },
		stdio: "ignore",
		detached: true,
	})
	cleanup.on("error", (error) => {
		console.error("Could not start temporary profile cleanup", error)
		app.exit(1)
	})
	cleanup.unref()
	if (smoke) console.log("Preview profile", basename(profile))
}
app.setName(hybrid ? "Bark Hybrid" : "Bark Chromium")
app.setPath("userData", profile)
app.userAgentFallback = chromeUserAgent(app.userAgentFallback)
process.once("disconnect", quitWithoutAsking)
process.once("SIGTERM", quitWithoutAsking)
const platform = hybrid ? hybridPlatform(profile) : Layer.mergeAll(ElectronEngine, handoff("Chromium"))
const runtime = developmentBrowser().pipe(Layer.provideMerge(Layer.mergeAll(platform, ElectronDesktop)))
Effect.runPromise(
	Effect.gen(function* () {
		yield* installMenu
		yield* acceptPages(app.isPackaged ? yield* Effect.promise(() => serveCheck(smoke)) : undefined)
		const host = yield* Effect.serviceOption(NativeHost)
		if (host._tag === "Some") {
			if (smoke) {
				const [first] = BaseWindow.getAllWindows()
				yield* checkHybrid(host.value)
				if (app.isPackaged && process.env.BARK_TRIAL_FAIRPLAY === "1") {
					const browser = yield* Browser
					const id = browser.activeTabId()
					const page = id && browser.contentsOf(id)
					if (!page || browser.engineOfPage(page) !== host.value.engine)
						return yield* Effect.die("Expected the restored WebKit tab")
					page.load(fairPlayDemo)
					yield* checkFairPlay
				}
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
