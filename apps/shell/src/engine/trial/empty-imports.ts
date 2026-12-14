import { Effect, Layer } from "effect"
import { ArcImport, ChromiumImport } from "@bark/protocol"
import { Arc } from "../../arc-import.ts"
import { Chromium } from "../../chromium-import.ts"

/** Smoke runs never scan browser profiles on the host machine. */
export const emptyImports = {
	arc: Layer.succeed(Arc, {
		directory: Effect.succeedNone,
		sidebarFile: Effect.succeedNone,
		readLibrary: () => Effect.succeed(ArcImport.cases.NotFound.make({})),
		importCookies: () => Effect.succeed(0),
	}),
	chromium: Layer.succeed(Chromium, {
		scan: Effect.succeed(ChromiumImport.cases.Ready.make({ profiles: [] })),
		readBookmarks: () => Effect.succeed([]),
		readHistory: () => Effect.succeed([]),
	}),
}
