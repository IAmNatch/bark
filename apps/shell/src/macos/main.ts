import { chromium } from "../engine/chromium/engine.ts"
import { webKit } from "../engine/webkit/bridge.ts"
import { builtEngines } from "./engines.ts"
import { runRune } from "./Rune.ts"

// The engines macOS has: Chromium, with WebKit for the sites whose rule says so, where the native process
// was built with Chromium (`engines.ts`); WebKit alone without it, or where `BARK_ENGINE=webkit` asks.
await runRune({
	engines:
		builtEngines.includes("Chromium") && process.env.BARK_ENGINE !== "webkit"
			? [chromium, webKit]
			: [webKit],
})
