import { Layer } from "effect"
import { resolve } from "node:path"
import { webAddress } from "../web-address.ts"
import { chromium } from "../engine/chromium/engine.ts"
import { RuneEngines } from "../rune/Platform.ts"
import { runRune } from "../rune/Rune.ts"
import { forwardLink } from "./activation.ts"
import { desktopApplication } from "./platform.ts"

const { platform: desktopPlatform, profile } = desktopApplication()
const address = process.argv[2] && webAddress(process.argv[2])
if (!address || !(await forwardLink(resolve(process.env.BARK_PROFILE_DIR || profile), address.href)))
	await runRune(Layer.merge(desktopPlatform, RuneEngines.layer(chromium)))
