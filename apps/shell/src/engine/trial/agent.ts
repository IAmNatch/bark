import { Effect, Option, Schedule, Stream } from "effect"
import { DevToolsEvent, type DevToolsMethod, type DevToolsParams, type Page } from "@bark/engine"

/** The fewest characters a picture's data has: one that is shorter pictures nothing. */
const SHOT_MIN_CHARS = 100

/** Where the check puts what it presses: the page's top left corner, over everything else in it. */
const TARGET = "position:fixed;left:0;top:0;width:160px;height:80px;z-index:2147483647;background:#000"

/**
 * What agent control does to a tab, through the page's own DevTools (`Page.devTools`), as
 * `control/pages.ts` does it: Chromium's protocol itself (`chromium/devtools.ts`), and WebKit's
 * equivalents of it (`webkit/devtools.ts`). It attaches, runs a script in an isolated world, presses the
 * page as a person would, answers a dialog that waits for it, takes a picture and lets go. The page is
 * left as it was.
 */
export const checkAgent = Effect.fn("Trial.checkAgent")(function* (page: Page) {
	if (Option.isNone(page.devTools)) return yield* Effect.die("Agent control cannot drive the page")
	const client = page.devTools.value
	const send = <M extends DevToolsMethod>(method: M, params: DevToolsParams<M>) =>
		client.send(method, params).pipe(
			Effect.mapError((error) => new Error(`${method} failed: ${error.message}`)),
			Effect.orDie,
		)
	const until = (what: string, ready: Effect.Effect<boolean>) =>
		ready.pipe(
			Effect.repeat({ schedule: Schedule.spaced(40), until: Boolean }),
			Effect.timeout("10 seconds"),
			Effect.mapError(() => new Error("Timed out waiting for " + what)),
			Effect.orDie,
		)
	yield* Effect.scoped(
		Effect.gen(function* () {
			const heard: Array<DevToolsEvent> = []
			yield* Stream.runForEach(client.events, (event) => Effect.sync(() => heard.push(event))).pipe(
				Effect.forkScoped({ startImmediately: true }),
			)
			yield* client.attach.pipe(Effect.orDie)
			yield* send("Page.enable", {})
			const { frameTree } = yield* send("Page.getFrameTree", {})
			const world = yield* send("Page.createIsolatedWorld", {
				frameId: frameTree.frame.id,
				worldName: "bark-check",
			})
			const evaluated = yield* send("Runtime.evaluate", {
				expression: "document.querySelector('h1').textContent.length > 0",
				contextId: world.executionContextId,
				returnByValue: true,
			})
			if (evaluated.result.value !== true)
				return yield* Effect.die(
					"A script in an isolated world gave " + String(evaluated.result.value),
				)
			console.log("Agent control ran a script in the page's isolated world")

			yield* page.run(
				`(()=>{const b=document.createElement("button");b.id="bark-agent-press";b.style.cssText=${JSON.stringify(TARGET)};b.onclick=(event)=>{window.barkAgentPress=event.isTrusted;b.remove()};document.body.appendChild(b);return true})()`,
			)
			// As `control/pages.ts` clicks: the pointer moves there, then presses. A page that has not laid out
			// the button yet takes no press, so it is pressed again until it has felt one.
			const press = Effect.forEach(["mouseMoved", "mousePressed", "mouseReleased"] as const, (type) =>
				send("Input.dispatchMouseEvent", {
					type,
					x: 80,
					y: 40,
					...(type !== "mouseMoved" && { button: "left", clickCount: 1 }),
				}),
			)
			yield* until(
				"the agent's press",
				press.pipe(
					Effect.andThen(Effect.sleep("250 millis")),
					Effect.andThen(page.run("window.barkAgentPress===true")),
					Effect.map((pressed) => pressed === true),
					Effect.orDie,
				),
			).pipe(
				Effect.tapDefect(() =>
					page
						.run(
							"JSON.stringify([window.barkAgentPress, document.elementFromPoint(80,40)?.id, document.visibilityState, document.hasFocus()])",
						)
						.pipe(
							Effect.map((state) => console.error("The page was", state)),
							Effect.ignore,
						),
				),
			)
			console.log("Agent control pressed the page, trusted")

			const opened = () =>
				heard.some(
					(event) =>
						DevToolsEvent.$is("Message")(event) &&
						event.method === "Page.javascriptDialogOpening",
				)
			yield* page.run(`setTimeout(()=>{window.barkAgentConfirm=confirm("Bark agent check")});true`)
			yield* until("the dialog to wait for the agent", Effect.sync(opened))
			yield* send("Page.handleJavaScriptDialog", { accept: false })
			yield* until(
				"the page to hear the agent's answer",
				page.run("window.barkAgentConfirm===false").pipe(
					Effect.map((answered) => answered === true),
					Effect.orDie,
				),
			)
			console.log("A dialog waited for agent control, which answered it")

			// An offscreen page draws only when something changes: each try asks for a frame first.
			yield* Effect.suspend(() => {
				page.invalidate()
				return send("Page.captureScreenshot", { format: "png" }).pipe(
					Effect.flatMap((shot) =>
						shot.data.length >= SHOT_MIN_CHARS
							? Effect.void
							: Effect.die("Agent control's picture was empty"),
					),
				)
			}).pipe(Effect.timeout("3 seconds"), Effect.retry({ times: 2 }), Effect.orDie)
			console.log("Agent control pictured the page")

			client.detach()
			if (client.isAttached()) return yield* Effect.die("Agent control did not let go of the page")
			yield* until(
				"agent control to let go",
				Effect.sync(() => heard.some(DevToolsEvent.$is("Detached"))),
			)
			console.log("Agent control let go of the page")
			yield* page.run("delete window.barkAgentPress;delete window.barkAgentConfirm;true")
		}),
	)
})
