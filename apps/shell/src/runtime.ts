import * as NodeServices from "@effect/platform-node/NodeServices"
import { Arc } from "./arc-import.ts"
import { Chromium } from "./chromium-import.ts"
import { ArchiveStore } from "./archive.ts"
import { IncomingLinks, type LinkInbox } from "./links.ts"
import { Updater } from "./updater.ts"
import { Browser, StartUrl } from "./browser.ts"
import { CommandLineTool } from "./cli-install.ts"
import { Feedback } from "./feedback.ts"
import { GitHub } from "./github.ts"
import { Haptics } from "./haptics.ts"
import { Storage } from "./storage.ts"
import { Telemetry, TelemetryExport } from "./telemetry.ts"
import type { Desktop } from "@bark/engine/desktop"
import { Layer } from "effect"

/** The same application graph runs in Bark Rune and the engine tests. */
const browserRuntime = ({
	feedback = Feedback.layer,
	arc = Arc.layer,
	chromium = Chromium.layer,
	commandLineTool = CommandLineTool.layer,
	gitHub = GitHub.layer,
	haptics = Haptics.layer,
} = {}) =>
	Browser.layer.pipe(
		Layer.provide(ArchiveStore.layer),
		Layer.provideMerge(
			Layer.mergeAll(
				arc,
				chromium.pipe(Layer.provide(arc)),
				commandLineTool,
				feedback,
				gitHub,
				haptics,
			),
		),
		Layer.provide(TelemetryExport),
		Layer.provideMerge(Telemetry.layer),
		Layer.provideMerge(Storage.layer),
		Layer.provideMerge(NodeServices.layer),
	)

/**
 * A host under test supplies only Engine, WindowHost, UiHost and Desktop. Bark Rune supplies its updater
 * (`MacUpdater`), which needs the Desktop too; a test's never updates.
 */
export const developmentBrowser = (
	url = "about:blank",
	services?: Parameters<typeof browserRuntime>[0],
	links: LinkInbox = { take: () => {} },
	updater: Layer.Layer<Updater, never, Desktop> = Updater.development,
) =>
	browserRuntime(services).pipe(
		Layer.provide(Layer.mergeAll(Layer.succeed(StartUrl, url), updater, IncomingLinks.layer(links))),
	)
