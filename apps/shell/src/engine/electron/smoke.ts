import { checkSecurityKey } from "./security-key-smoke.ts"
import { ShellCommand } from "@bark/protocol"
import type { ExtensionPopup } from "@bark/engine"
import { join } from "node:path"
import { mkdirSync, writeFileSync } from "node:fs"
import { profilePartition, privatePartition } from "./partition.ts"
import { app, session } from "electron"
import { Effect, Layer, Schedule } from "effect"
import { developmentBrowser } from "../../runtime.ts"
import { Browser } from "../../browser.ts"
import { verifyBrowser } from "../smoke.ts"
import { ElectronDesktop } from "./ElectronDesktop.ts"
import { nativeContents } from "./natives.ts"
import { ElectronEngine } from "./ElectronEngine.ts"

const profile = process.env.BARK_PROFILE_DIR
if (!profile) throw new Error("Missing isolated smoke-test profile")
app.setPath("userData", profile)
const runtime = developmentBrowser().pipe(Layer.provideMerge(Layer.mergeAll(ElectronEngine, ElectronDesktop)))
const start = performance.now()
const verify = Effect.gen(function* () {
	const ui = yield* verifyBrowser(start)
	yield* Effect.promise(checkSecurityKey)
	const browser = yield* Browser
	const editor = browser.openTab("about:blank", true, "Today")
	const page = browser.contentsOf(editor)
	if (!page?.isInUse) return yield* Effect.die("Missing page activity observation")
	yield* page.loadAndWait("data:text/html,<textarea></textarea>")
	yield* page.run("document.querySelector('textarea').focus()")
	if (page.isInUse()) return yield* Effect.die("Untouched editor marked busy")
	yield* Effect.promise(() => nativeContents(page).insertText("draft"))
	while (!page.isInUse()) yield* Effect.sleep(10)
	yield* page.loadAndWait("data:text/html,<title>Clean</title>")
	if (page.isInUse()) return yield* Effect.die("Draft protection outlived its document")
	yield* page.run(`(async () => {
		const video = document.body.appendChild(document.createElement("video"))
		video.muted = true
		const canvas = document.createElement("canvas")
		video.srcObject = canvas.captureStream(1)
		canvas.getContext("2d").fillRect(0, 0, 1, 1)
		await video.play()
	})()`)
	while (!page.isInUse()) yield* Effect.sleep(10)
	yield* page.run("document.querySelector('video').pause()")
	while (page.isInUse()) yield* Effect.sleep(10)
	browser.close(editor)
	console.log("Electron tab activity smoke passed: trusted edit, navigation and muted playback")
	const fixture = join(profile, "fixture")
	mkdirSync(fixture)
	writeFileSync(
		join(fixture, "manifest.json"),
		JSON.stringify({
			name: "Bark smoke",
			manifest_version: 3,
			version: "1.0",
			action: { default_title: "Smoke action", default_popup: "popup.html" },
		}),
	)
	writeFileSync(join(fixture, "popup.html"), "<title>Smoke popup</title>")
	const extensions = session.fromPartition(profilePartition(browser.session().profile)).extensions
	const { id } = yield* Effect.promise(() => extensions.loadExtension(fixture))
	browser.setExtensionPinned(id, true)
	let opened: ExtensionPopup | undefined
	const stop = browser.onPopup((_, popup) => {
		if (popup.extension === id) {
			opened = popup
			popup.hold()
		}
	})
	while (!(yield* ui.run("document.querySelector('.extension-action')?.title === 'Smoke action'")))
		yield* Effect.sleep(30)
	yield* ui.run("document.querySelector('.extension-action').click();true")
	while (!opened || opened.page.title() !== "Smoke popup" || opened.page.isLoading())
		yield* Effect.sleep(30)
	opened.close()
	stop()
	extensions.removeExtension(id)
	while (yield* ui.run("!!document.querySelector('.extension-action')")) yield* Effect.sleep(30)
	console.log("Electron extension smoke passed: load, pin, title, click, popup and unload")

	const panelFixture = join(profile, "panel")
	mkdirSync(panelFixture)
	writeFileSync(
		join(panelFixture, "manifest.json"),
		JSON.stringify({
			name: "Bark panel",
			manifest_version: 3,
			version: "1.0",
			permissions: ["sidePanel"],
			action: { default_title: "Panel action" },
			side_panel: { default_path: "panel.html" },
		}),
	)
	writeFileSync(join(panelFixture, "panel.html"), "<title>Smoke panel</title>")
	const panel = yield* Effect.promise(() => extensions.loadExtension(panelFixture))
	browser.setExtensionPinned(panel.id, true)
	while (!(yield* ui.run("document.querySelector('.extension-action')?.title === 'Panel action'")))
		yield* Effect.sleep(30)
	const toggle = ui.run("document.querySelector('.extension-action').click();true")
	const panelView = () =>
		browser.window.views().find((view) => view.page.url() === `chrome-extension://${panel.id}/panel.html`)
	yield* toggle
	while (!panelView() || panelView()?.page.isLoading()) yield* Effect.sleep(20)
	const view = panelView()
	if (
		!view ||
		(yield* view.page.run("chrome.sidePanel.getLayout().then(layout => layout.side)")) !== "right"
	)
		return yield* Effect.die("Missing side panel API")
	yield* toggle
	while (!view.page.isDestroyed()) yield* Effect.sleep(20)
	yield* toggle
	while (!panelView()) yield* Effect.sleep(20)
	browser.runUserAction("NewPrivateProfile", "Ui")
	while (!browser.privateOnScreen()) yield* Effect.sleep(15)
	if (panelView() || browser.state().sidePanel !== null)
		return yield* Effect.die("Public side panel visible in private profile")
	const temporary = session.fromPartition(privatePartition(browser.session().profile))
	const listeners = temporary.listenerCount("will-download")
	if (!listeners) return yield* Effect.die("Missing download subscription")
	browser.runUserAction("ClosePrivateProfile", "Ui")
	while (browser.privateOnScreen() || temporary.listenerCount("will-download") >= listeners)
		yield* Effect.sleep(15)
	console.log("Electron private profile released its download listener")
	while (!panelView()) yield* Effect.sleep(20)
	extensions.removeExtension(panel.id)
	while (panelView() || browser.state().sidePanel !== null) yield* Effect.sleep(20)
	console.log("Electron side panel smoke passed: toggle, API, profile switch and unload")

	// Exercise the renderer's dragstart and target acceptance, which a direct TestHost drop skips.
	const first = browser.state().activeProfileId
	const a = browser.openTab("about:blank", true, "Favorite")
	const b = browser.openTab("about:blank", true, "Favorite")
	browser.runUserAction("NewProfile", "Ui")
	while (browser.state().activeProfileId === first) yield* Effect.sleep(15)
	const c = browser.openTab("about:blank", true, "Favorite")
	browser.run(ShellCommand.cases.SetShareFavorites.make({ enabled: true }))
	const waitForLocal = (index: number) =>
		ui
			.run(`(() => {
		const tiles = document.querySelectorAll(".profile-pane.active .favorite-select")
		return tiles.length === 3 && tiles[${index}].dataset.selectTab === ${JSON.stringify(c)}
	})()`)
			.pipe(Effect.repeat({ schedule: Schedule.spaced(20), until: (ready) => ready === true }))
	const drag = (from: number, to: number, after: boolean) =>
		ui.run(`(() => {
		const tiles = document.querySelectorAll(".profile-pane.active .favorite")
		const source = tiles[${from}], target = tiles[${to}]
		const rect = target.getBoundingClientRect()
		const dataTransfer = new DataTransfer()
		for (const type of ["dragstart", "dragenter", "dragover", "drop", "dragend"]) {
			const element = type === "dragstart" || type === "dragend" ? source : target
			element.dispatchEvent(new DragEvent(type, {
				bubbles: true, cancelable: true, dataTransfer,
				clientX: ${after} ? rect.right - 4 : rect.left + 4, clientY: rect.top + 5
			}))
		}
		return true
	})()`)
	yield* waitForLocal(0)
	yield* drag(2, 0, false)
	yield* waitForLocal(1)
	if (browser.state().sharedFavoriteOrder?.join() !== [b, c, a].join())
		return yield* Effect.die("Shared Favorite did not move before the local tile")
	yield* drag(1, 2, true)
	yield* waitForLocal(2)
	if (browser.state().sharedFavoriteOrder?.join() !== [b, a, c].join())
		return yield* Effect.die("Local Favorite did not move after the shared tile")
	console.log("Electron shared Favorites smoke passed: local and remote drag sources and targets")
})
Effect.runPromise(verify.pipe(Effect.provide(runtime), Effect.timeout("40 seconds"))).then(
	() => app.exit(0),
	(error) => {
		console.error(error)
		app.exit(1)
	},
)
