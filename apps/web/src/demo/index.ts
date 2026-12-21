import { ThemeId, type BrowserState } from "@bark/protocol"
import { themePaint, paintEnvironment } from "@bark/ui/rune/Styles"
import { mountBrowser, ShellBridge } from "@bark/ui/rune/Web"
import { Effect, Fiber, Stream } from "effect"
import { makeDemo, type DemoEvent } from "./shell.ts"
import { boostCss } from "@bark/shell/boosts"
import { capture } from "./capture.ts"
import { pageFind } from "./find.ts"
import { pagePanels } from "./panels.ts"
import { documents } from "./pages.ts"
import { element } from "./document.ts"
import type { LocalSession } from "./engine.ts"
import { sidebarDisplay } from "./sidebar.ts"
import { css } from "./styles.ts"

interface Rune {
	sidebar(docked?: number, floating?: number): void
	patch(json: string): void
	control(action: string, data: string): void
	free(): void
}
interface Wasm {
	default(): Promise<WebAssembly.Exports>
	Browser: new (canvas: string, height: number, output: (line: string) => void) => Rune
}
const url = new URL("rune/bark.js", document.baseURI).href
const module: Wasm = await import(/* @vite-ignore */ url)
await module.default()

class BarkDemo extends HTMLElement {
	static observedAttributes = ["theme"]
	private bridge?: ShellBridge["Service"]
	private stop?: () => void

	attributeChangedCallback() {
		this.bridge?.sendNow({ _tag: "SelectTheme", id: ThemeId.make(this.getAttribute("theme") ?? "bark") })
	}

	connectedCallback() {
		const root = this.shadowRoot ?? this.attachShadow({ mode: "open" })
		const style = element("style", "", css)
		const canvas = element("canvas", "")
		canvas.id = "bark-window"
		// Rune looks up its inline canvas on document, outside the shadow root.
		this.replaceChildren(canvas)
		const page = element("div", "page")
		const panels = pagePanels(page)
		const finder = pageFind(page)
		const boostSheet = new CSSStyleSheet()
		root.adoptedStyleSheets = [boostSheet]
		let applied = ""
		const toasts = element("div", "toasts")
		const notice = element("div", "notice")
		notice.role = "status"
		const frame = element("div", "frame")
		frame.append(element("slot", ""), page, toasts, notice)
		root.replaceChildren(style, frame)
		const send: ShellBridge["Service"]["sendNow"] = (cmd) => this.bridge?.sendNow(cmd)
		let state: BrowserState
		let timeout: number | undefined
		const message = (text: string) => {
			notice.textContent = text
			window.clearTimeout(timeout)
			timeout = window.setTimeout(() => (notice.textContent = ""), 2600)
		}
		const docs = documents(page, send, message)
		let session: (id: BrowserState["activeProfileId"]) => LocalSession
		const stopZap = () => {
			page.classList.remove("zapping")
			window.removeEventListener("keydown", cancelZap)
		}
		const cancelZap = (e: KeyboardEvent) => {
			if (e.key === "Escape") stopZap()
		}
		page.addEventListener(
			"click",
			(e) => {
				if (!page.classList.contains("zapping")) return
				e.preventDefault()
				e.stopPropagation()
				const target = e.target instanceof Element && e.target.closest("[data-zap]")
				const boost = state.site?.boost
				if (!target || !boost) return
				stopZap()
				notice.textContent = ""
				const selector = '[data-zap="' + target.getAttribute("data-zap") + '"]'
				send({
					_tag: "ChangeBoost",
					id: boost.id,
					change: { enabled: true, zaps: [...boost.zaps, selector] },
				})
			},
			true,
		)
		let reload = false
		let display: ReturnType<typeof sidebarDisplay>
		const paint = (next: BrowserState) => {
			if (next.toast && state?.toast?.id !== next.toast.id) notice.textContent = ""
			if (
				next.toast &&
				(!state?.toast || state.themeId !== next.themeId || state.appearance !== next.appearance)
			) {
				const colors = themePaint(paintEnvironment(next))
				for (const role of [
					"ink-text",
					"ink-muted",
					"ink-accent",
					"ink-palette",
					"sheet",
					"sheet-end",
					"edge",
					"rim",
				])
					toasts.style.setProperty("--" + role, colors[role] ?? null)
			}
			if (state?.activeTabId !== next.activeTabId || state?.site?.origin !== next.site?.origin) {
				stopZap()
				notice.textContent = ""
			}
			if (state?.agent.clients && !next.agent.clients) message("Agent stopped")
			state = next
			frame.classList.toggle("hidden-sidebar", !state.sidebarVisible)
			display.layout(state, this.clientWidth)
			if (state.overlay?._tag !== "Find") finder.clear()
			page.hidden = !state.activeTabId
			page.classList.toggle("palette", state.overlay?._tag === "Palette")
			panels.show(state)
			if (state.overlay || state.menu) stopZap()
			page.classList.toggle("dark", !!state.site?.darkMode)
			const sheet = boostCss(state.site?.boost ?? undefined).replace(/\bbody\b/g, ".document")
			if (sheet !== applied) {
				applied = sheet
				boostSheet.replaceSync("")
				if (sheet) {
					try {
						boostSheet.insertRule("@scope (.document) { " + sheet + " }")
					} catch {
						message("Couldn’t apply this Boost CSS.")
					}
				}
			}
			if (state.themeId !== this.getAttribute("theme"))
				this.dispatchEvent(new CustomEvent("switched", { detail: { theme: state.themeId } }))
			const active = state.tabs.find((tab) => tab.id === state.activeTabId)
			docs.show(session(state.activeProfileId), state, active, reload)
			reload = false
		}
		const event = (e: DemoEvent) => {
			switch (e.type) {
				case "capture":
					void capture(page, boostSheet).then(e.report)
					break
				case "zap":
					page.classList.add("zapping")
					window.addEventListener("keydown", cancelZap)
					message("Click an element to hide it. Escape cancels.")
					break
				case "clear":
					reload = true
					break
				case "share":
					if (navigator.share) {
						void navigator.share({ title: e.tab.title, url: e.tab.url }).catch((error) => {
							if (error.name !== "AbortError") message("Couldn’t share the link.")
						})
					} else send({ _tag: "RunAction", id: "CopyUrl" })
					break
				case "finding":
					docs.reveal(e.id)
					break
				case "notice":
					message(e.text)
					break
				case "reload":
					reload = true
					paint(state)
					break
			}
		}
		const size = () => ({ width: this.clientWidth, height: this.clientHeight })
		const run = Effect.gen({ self: this }, function* () {
			const scheme = matchMedia("(prefers-color-scheme: dark)")
			const rune = yield* Effect.acquireRelease(
				Effect.sync(
					() =>
						new module.Browser(canvas.id, this.clientHeight, (line) => {
							if (line === "ready") {
								this.setAttribute("ready", "")
								this.dispatchEvent(new CustomEvent("mounted", { detail: {} }))
							} else if (line.startsWith("panel ")) panels.measure(line)
							else ui.input(line)
						}),
				),
				(app) => Effect.sync(() => app.free()),
			)
			display = sidebarDisplay(page, toasts, rune)
			yield* Effect.addFinalizer(() => Effect.sync(display.close))
			const bridge = yield* makeDemo(
				event,
				(url) => Effect.tryPromise(() => navigator.clipboard.writeText(url)),
				size,
				() => scheme.matches,
				display,
				finder.search,
			)
			session = bridge.session
			this.bridge = bridge
			this.attributeChangedCallback()
			yield* Effect.forkScoped(Stream.runForEach(bridge.states, (s) => Effect.sync(() => paint(s))))
			const ui = yield* mountBrowser(
				(patch) => {
					panels.drop(patch.drop)
					rune.patch(JSON.stringify(patch))
				},
				{
					size,
					control: (action, data) => rune.control(action, data),
				},
				toasts,
			).pipe(Effect.provideService(ShellBridge, bridge))
			const position = (e: PointerEvent) => {
				const rect = frame.getBoundingClientRect()
				return [e.clientX - rect.left, e.clientY - rect.top] as const
			}
			page.oncontextmenu = (e) => {
				if (
					e.target instanceof HTMLElement &&
					e.target.closest("input,textarea,select,[contenteditable]")
				)
					return
				if (window.getSelection()?.toString()) return
				e.preventDefault()
				const frameBox = frame.getBoundingClientRect()
				canvas.focus({ preventScroll: true })
				bridge.pageMenu(Math.round(e.clientX - frameBox.left), Math.round(e.clientY - frameBox.top))
			}
			frame.onpointerenter = (e) => ui.windowPointer("pointerenter", ...position(e))
			frame.onpointerleave = (e) => ui.windowPointer("pointerleave", ...position(e))
			page.onpointermove = (e) => {
				if (state.sidebarFloating) ui.pagePointer(...position(e))
			}
			const observer = new ResizeObserver(() => {
				bridge.refresh()
				ui.resize()
			})
			observer.observe(this)
			scheme.addEventListener("change", bridge.refresh)
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					observer.disconnect()
					scheme.removeEventListener("change", bridge.refresh)
				}),
			)
			return yield* Effect.never
		})
		const fiber = Effect.runFork(run.pipe(Effect.scoped))
		this.stop = () => {
			docs.close()
			finder.clear()
			stopZap()
			window.clearTimeout(timeout)
			Effect.runFork(Fiber.interrupt(fiber))
			this.bridge = undefined
		}
	}
	disconnectedCallback() {
		this.stop?.()
	}
}
customElements.define("bark-demo", BarkDemo)
