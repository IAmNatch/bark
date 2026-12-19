/** A clipboard failure still permits a file, and a failed write cannot create a download. */
import { Desktop } from "@bark/engine/desktop"
import type { ScreenshotResult } from "@bark/protocol"
import { Effect } from "effect"
import { join } from "node:path"
import { Storage } from "../storage.ts"

export const makeScreenshotWriter = Effect.fn("Browser.makeScreenshotWriter")(function* () {
	const desktop = yield* Desktop
	const storage = yield* Storage
	return Effect.fn("Browser.saveScreenshot")(function* (png: Uint8Array) {
		const copied = yield* Effect.isSuccess(desktop.writePng(png))
		const taken = new Date().toLocaleString("sv-SE").replaceAll(":", ".").replace(" ", " at ")
		const file = join(desktop.path("downloads"), `Bark Screenshot ${taken}.png`)
		const saved = yield* storage.write(file, png)
		const result: ScreenshotResult = copied
			? saved
				? "CopiedScreenshot"
				: "ScreenshotClipboardOnly"
			: saved
				? "ScreenshotFileOnly"
				: "ScreenshotFailed"
		return { result, savedFile: saved ? file : undefined }
	})
})
