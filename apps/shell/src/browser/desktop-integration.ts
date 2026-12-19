/** OS integration actions initiated by the main browser window. */
import type { HostWindow } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import { Effect, type Fiber } from "effect"
import { CommandLineTool, MCP_ADD_COMMAND } from "../cli-install.ts"

export const makeDesktopIntegration = Effect.fn("Browser.makeDesktopIntegration")(function* (
	window: HostWindow,
	notify: (message: string, detail: string) => Effect.Effect<number>,
	runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>,
	publish: () => void,
) {
	const desktop = yield* Desktop
	const commandLineTool = yield* CommandLineTool
	let defaultBrowser = yield* desktop.isDefaultBrowser

	const refreshDefaultBrowser = () =>
		void runFork(
			desktop.isDefaultBrowser.pipe(
				Effect.map((now) => {
					if (now === defaultBrowser) return
					defaultBrowser = now
					publish()
				}),
			),
		)

	const makeDefaultBrowser = () =>
		void runFork(desktop.makeDefaultBrowser.pipe(Effect.andThen(Effect.sync(refreshDefaultBrowser))))

	const installCommandLineTool = () =>
		void runFork(
			Effect.gen(function* () {
				if (!desktop.isPackaged)
					return yield* notify(
						"The bark command comes with the installed app",
						"In this workspace, run it with “bun apps/cli/src/main.ts” or build it with “bun run build” in apps/cli.",
					)
				const cli = yield* commandLineTool.install(desktop.resourcesPath, desktop.platform)
				if (!cli.linked)
					return yield* notify(
						"The bark command comes with Bark",
						`It is at ${cli.path}. Add its folder to your PATH, then “bark --help” lists what it does. To give Claude Code Bark's tools, run:\n\n${MCP_ADD_COMMAND}`,
					)
				const response = yield* desktop.ask(window, {
					kind: "Info",
					message: "The bark command line tool is installed",
					detail: `It is at ${cli.path}. “bark --help” lists what it does. To give Claude Code Bark's tools, run:\n\n${MCP_ADD_COMMAND}`,
					buttons: ["Copy MCP Command", "Done"],
					defaultButton: 0,
					cancelButton: 1,
				})
				if (response === 0) desktop.writeText(MCP_ADD_COMMAND)
			}).pipe(
				Effect.catchTags({
					CliInstallCancelled: () => Effect.void,
					CliInstallFailed: ({ message }) =>
						desktop.ask(window, {
							kind: "Warning",
							message: "The bark command line tool was not installed",
							detail: message,
						}),
				}),
			),
		)

	return {
		isDefaultBrowser: () => defaultBrowser,
		makeDefaultBrowser,
		refreshDefaultBrowser,
		installCommandLineTool,
	}
})
