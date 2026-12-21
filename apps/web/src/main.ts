import { BrowserHost, HtmlHydrate } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { Page } from "./Page.ts"
import "./styles.css"
import "./releases.css"

const root = document.getElementById("app")
if (root === null) throw new Error("index.html has no #app element")

// The built page arrives rendered, with the state `scripts/prerender.ts` left beside it, and is hydrated.
// The dev server's page arrives empty and is mounted.
const state = document.getElementById("state")?.textContent ?? null

if (import.meta.env.DEV && location.pathname.startsWith("/releases")) {
	const { releasePage } = await import("./Releases.ts")
	const {
		default: { releases },
	} = await import("./releases.json")
	const base = document.createElement("base")
	base.href = "/"
	document.head.prepend(base)
	const release = releases.find((r) => location.pathname === "/releases/" + r.version)
	Effect.runFork(Layer.launch(BrowserHost.mount(releasePage(release), {}, root)))
} else {
	Effect.runFork(
		Layer.launch(
			state === null
				? BrowserHost.mount(Page, {}, root)
				: HtmlHydrate.hydrate(Page, {}, root, JSON.parse(state)),
		),
	)
}
