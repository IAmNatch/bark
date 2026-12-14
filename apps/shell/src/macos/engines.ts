/**
 * The engines this build of Bark for macOS has, in its order: the first is the browser's engine. Chromium
 * is there where the native process was built with it, whose framework is then in `Frameworks` beside the
 * native process's folder: `Contents/Frameworks` in the app (`scripts/pack-rune.sh`), `dist/rune/Frameworks`
 * in the workspace (`scripts/rune.ts`), as `bark-chromium` looks for it. WebKit always is.
 */
import type { EngineName } from "@bark/engine"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { nativeBinary } from "./bundle.ts"

const chromiumBuilt = existsSync(
	join(dirname(nativeBinary), "../Frameworks/Chromium Embedded Framework.framework"),
)

export const builtEngines: ReadonlyArray<EngineName> = chromiumBuilt ? ["Chromium", "WebKit"] : ["WebKit"]
