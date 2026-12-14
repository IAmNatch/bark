/**
 * The engines this build of Bark for macOS has, in its order: the first is the browser's engine. Chromium
 * is there where the native process was built with it, whose framework is then beside the executable's
 * folder (`scripts/rune.ts`); WebKit always is.
 */
import type { EngineName } from "@bark/engine"
import { existsSync } from "node:fs"
import { join } from "node:path"

const chromiumBuilt = existsSync(
	join(import.meta.dirname, "Frameworks/Chromium Embedded Framework.framework"),
)

export const builtEngines: ReadonlyArray<EngineName> = chromiumBuilt ? ["Chromium", "WebKit"] : ["WebKit"]
