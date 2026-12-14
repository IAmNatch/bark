/**
 * One run's native process (`bark-rune`) and its line: WebKit's pages on it (`webKit`), what the shell
 * writes to it, what it asks of it, and what it says that is the shell's, decoded (`Lines.ts`). The
 * process is the run's: it goes as the run's scope closes.
 */
import { Context, Effect, Exit, Layer, Option, type Scope } from "effect"
import type { ProcessExit } from "../../../shell/src/engine/process.ts"
import type {
	Event,
	PageTransportDefinition,
	RequestFailed,
} from "../../../shell/src/engine/portable/transport.ts"
import { webKit } from "../../../shell/src/engine/webkit/bridge.ts"
import { linkFromOtherApp } from "../../../shell/src/links.ts"
import { parseLine, type RuneLine } from "./Lines.ts"
import { CrashReports } from "./Supervisor.ts"

export interface NativeBridgeDefinition {
	/** WebKit's pages, on the native process's line (`PageTransport`). */
	readonly web: PageTransportDefinition
	/** Sends the native process a line. */
	readonly write: (line: string) => void
	/** BOUNDARY: sends a request, and waits for the native side's answer, which whoever asked decodes. */
	readonly ask: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, RequestFailed>
	/** An event, as if the native process had said it (a UI view's `Ready`, its `Message`). */
	readonly dispatch: (event: Event) => void
	/** How the native process went, once it has. */
	readonly exit: Effect.Effect<ProcessExit>
	/** Hands `listener` each of the shell's lines until the scope closes. */
	readonly hear: (listener: (line: RuneLine) => void) => Effect.Effect<void, never, Scope.Scope>
}

export class NativeBridge extends Context.Service<NativeBridge, NativeBridgeDefinition>()(
	"bark/rune/NativeBridge",
) {
	/** The native process at `binary`; a link another app opens goes to `link`. */
	static readonly layer = (binary: string, link: (url: string) => void) =>
		Layer.effect(
			NativeBridge,
			Effect.gen(function* () {
				const reports = yield* CrashReports
				let listener: ((line: RuneLine) => void) | undefined
				const { transport, exit, write, dispatch, ask } = yield* webKit(binary, "rune", (line) => {
					const opened = linkFromOtherApp(line)
					if (
						opened !== undefined ||
						line.startsWith("open-url ") ||
						line.startsWith("open-file ")
					) {
						if (opened !== undefined) link(opened)
						return true
					}
					return Option.match(parseLine(line), {
						onNone: () => false,
						onSome: Exit.match({
							onSuccess: (said) => {
								listener?.(said)
								return true
							},
							onFailure: (cause) => {
								reports.log("Unreadable line from Bark's native process: " + line, cause)
								return true
							},
						}),
					})
				})
				return NativeBridge.of({
					web: transport,
					write,
					ask,
					dispatch,
					exit,
					hear: (next) =>
						Effect.acquireRelease(
							Effect.sync(() => {
								listener = next
							}),
							() =>
								Effect.sync(() => {
									if (listener === next) listener = undefined
								}),
						),
				})
			}),
		)
}
