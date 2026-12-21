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
	// Keep the browser out of the initial page bundle. The prerendered photo and
	// theme controls stay usable if the extra chunk cannot be fetched.
	const loadDemo = async () => {
		try {
			// An embedded Rune canvas starts on the GPU. Keep the picture on
			// devices without an adapter and avoid downloading the Wasm there.
			if (await navigator.gpu?.requestAdapter()) await import("./demo/index.ts")
		} catch (error) {
			console.warn("Bark demo could not start", error)
		}
	}
	const demo = root.querySelector("bark-demo")
	if (demo && "IntersectionObserver" in window) {
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some((entry) => entry.isIntersecting)) return
			observer.disconnect()
			void loadDemo()
		})
		observer.observe(demo)
	} else {
		// In development the page may still be mounting.
		void loadDemo()
	}
}
