/**
 * Where Bark for macOS runs from. Installed, this is `Bark.app/Contents/Resources/app/main.js`
 * (`scripts/pack-rune.sh`) and the native process is beside the launcher in `Contents/MacOS`; run from the
 * workspace, `appBundle` is `undefined` and the native process is where Cargo built it (`scripts/rune.ts`).
 */
import { appDirectory } from "../app-directory.ts"
import { join } from "node:path"

export const appBundle = /^(.+\.app)\/Contents\/Resources\/app$/.exec(appDirectory)?.[1]

/** The native process: `Contents/MacOS/bark-rune` in the app, `dist/rune/release/bark-rune` in the workspace. */
export const nativeBinary =
	appBundle === undefined
		? join(appDirectory, "release/bark-rune")
		: join(appBundle, "Contents", "MacOS", "bark-rune")
