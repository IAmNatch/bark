/**
 * One run's native process (`bark-rune`) and its line: the selected engine's pages on it, what the shell
 * writes to it, what it asks of it, and what it says that is the shell's, decoded (`Lines.ts`). The
 * process is the run's: it goes as the run's scope closes.
 */
import { Context, Effect, Exit, Layer, Option, type Scope } from "effect"
import type { ProcessExit } from "../engine/process.ts"
import type {
	ChromeTransportDefinition,
	Event,
	PageTransportDefinition,
	RequestFailed,
} from "../engine/portable/transport.ts"
import { nativeProcess } from "../engine/portable/process.ts"
import type { NativeEngine, TaggedEngine } from "../engine/portable/native.ts"
import { linkFromOtherApp } from "../links.ts"
import { parseLine, type RuneLine } from "@bark/ui/rune/Lines"
import { CrashReports } from "./Supervisor.ts"

export interface NativeBridgeDefinition {
	/** The engine's pages, on the native process's line (`PageTransport`). */
	readonly web: PageTransportDefinition
	/**
	 * The pages of the engine beside it on the same line, each command to them carrying `fields`; none
	 * without one (`nativeTransport`).
	 */
	readonly beside: (fields: Readonly<Record<string, string>>) => PageTransportDefinition | undefined
	/** Sends the native process a line. */
	readonly write: (line: string) => void
	/** BOUNDARY: sends a request, and waits for the native side's answer, which whoever asked decodes. */
	readonly ask: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, RequestFailed>
	/** An event, as if the native process had said it (a UI view's `Ready`, its `Message`). */
	readonly listen: ChromeTransportDefinition["listen"]
	readonly dispatch: (event: Event) => void
	/** How the native process went, once it has. */
	readonly exit: Effect.Effect<ProcessExit>
	/** Hands `listener` each of the shell's lines until the scope closes. */
	readonly hear: (listener: (line: RuneLine) => void) => Effect.Effect<void, never, Scope.Scope>
}

export class NativeBridge extends Context.Service<NativeBridge, NativeBridgeDefinition>()(
	"bark/rune/NativeBridge",
) {
	/**
	 * The native process at `binary`, with `engine`'s pages and those of the engine `beside` it; a link
	 * another app opens goes to `link`.
	 */
	static readonly layer = (
		engine: NativeEngine,
		binary: string,
		link: (url: string) => void,
		beside?: TaggedEngine,
	) =>
		Layer.effect(
			NativeBridge,
			Effect.gen(function* () {
				const reports = yield* CrashReports
				let listener: ((line: RuneLine) => void) | undefined
				const {
					transport,
					exit,
					write,
					chromeEvents,
					ask,
					beside: besideLine,
				} = yield* nativeProcess(
					engine,
					binary,
					"rune",
					(line) => {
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
					},
					beside,
				)
				return NativeBridge.of({
					web: transport,
					beside: besideLine,
					write,
					ask,
					...chromeEvents,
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
