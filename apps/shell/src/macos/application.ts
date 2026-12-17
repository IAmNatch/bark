import { Layer } from "effect"
import { RuneEngines } from "../rune/Platform.ts"
import { macPlatform } from "./platform.ts"
import { chromium } from "../engine/chromium/engine.ts"
import { webKit } from "../engine/webkit/bridge.ts"
import { builtEngines } from "./engines.ts"

// AppKit handles Chromium's beforeunload dialogs through BarkDialogs.
const pages =
	builtEngines.includes("Chromium") && process.env.BARK_ENGINE !== "webkit"
		? RuneEngines.layer({ ...chromium, asksToLeave: true }, webKit)
		: RuneEngines.layer(webKit)

export const macApplication = Layer.merge(macPlatform, pages)
