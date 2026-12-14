import { existsSync } from "node:fs"
import { join } from "node:path"
import { chromiumRoot, taggedChromium } from "../engine/chromium/engine.ts"
import { chromiumBesideWebKit } from "../engine/hybrid.ts"
import { webKit } from "../engine/webkit/bridge.ts"
import { runRune } from "./Rune.ts"

/**
 * Whether the native process has Chromium for pages beside WebKit's: a build with the `chromium` feature
 * puts the framework beside the executable's folder (`scripts/rune.ts`).
 */
const chromiumBuilt = existsSync(
	join(import.meta.dirname, "Frameworks/Chromium Embedded Framework.framework"),
)

// Chromium's pages, with WebKit's beside them for the sites whose rule says so, where the native process
// has Chromium, unless `BARK_ENGINE=webkit` asks for WebKit alone.
await runRune(
	webKit,
	chromiumBuilt && process.env.BARK_ENGINE !== "webkit"
		? {
				tagged: taggedChromium,
				fields: (root) => ({ root: chromiumRoot(root) }),
				compose: (line) =>
					chromiumBesideWebKit(webKit.hooks ?? {}, taggedChromium.engine.hooks ?? {}, line),
			}
		: undefined,
)
