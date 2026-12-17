/**
 * Where a smoke run's checks meet one run of the browser on Rune (`launch` in `Rune.ts`): what the run lends
 * them, and what it tells them as it goes. The checks are a module of their own (`smoke/RuneSmoke.ts`),
 * provided by the smoke run's entry point alone (`macos/smoke.ts`); the shipped shell has no `SmokeSeam`,
 * and so none of them, and keeps no state of theirs.
 */
import type { Input, Patch } from "@bark/ui/rune/Host"
import type { RuneLine } from "@bark/ui/rune/Lines"
import type { runeDocument } from "@bark/ui/rune/Document"
import { Context, type Effect, type Layer, type Scope } from "effect"
import type { nativeLayers } from "../engine/portable/platform.ts"
import type { ChromeTransportDefinition } from "../engine/portable/transport.ts"
import type { developmentBrowser } from "../runtime.ts"
import type { NativeBridgeDefinition } from "./NativeBridge.ts"

/** What the browser's run provides: what the checks may ask of it. */
type BrowserServices =
	| Layer.Success<ReturnType<typeof developmentBrowser>>
	| Layer.Success<ReturnType<typeof nativeLayers>>

/** An engine's pages on the native line: its name, and the tag what is sent to its pages carries. */
export interface SmokeEngine {
	readonly name: string
	readonly stamp: Readonly<Record<string, unknown>>
}

/** What a run lends its smoke checks. Ids are read as they are now: the run sets them as windows come. */
export interface SmokeLaunch {
	readonly binary: string
	readonly write: NativeBridgeDefinition["write"]
	readonly ask: NativeBridgeDefinition["ask"]
	/** Sends the browser's command as the browser sends it (a Little Arc's zoom). */
	readonly send: ChromeTransportDefinition["send"]
	readonly document: (id: number) => ReturnType<typeof runeDocument> | undefined
	readonly documents: () => Iterable<readonly [number, ReturnType<typeof runeDocument>]>
	readonly windowId: () => number | undefined
	readonly overlayId: () => number | undefined
	readonly toolbarId: () => number | undefined
	/** The shell's own input, as the native side's events reach it. */
	readonly input: (event: typeof Input.Type) => boolean
	/** Whether the sidebar is sliding now, on the window's clock. */
	readonly sliding: () => boolean
	readonly browserEngine: SmokeEngine
	readonly otherEngines: ReadonlyArray<SmokeEngine>
}

/** What a run tells its smoke checks, and the checks themselves. */
export interface SmokeProbe {
	/** A patch of the shell's own tree, as it is written. */
	readonly shellPatch: (patch: Patch) => void
	/** A patch of the shell's tree with its pictures in, as it is written. */
	readonly picturePatch: (patch: Patch) => void
	/** What the native process said, once the run has done what it does for it. */
	readonly heard: (line: RuneLine) => void
	/** A command the browser sent the native side, before it goes. */
	readonly sent: (cmd: Parameters<ChromeTransportDefinition["send"]>[0]) => void
	/** What watches the patches of the document `id` as it is made (`observe` in `runeDocument`). */
	readonly observeDocument: (id: number) => ((patch: Patch) => void) | undefined
	/** The checks, in place of the browser's own start: they end the run once they have passed. */
	readonly run: Effect.Effect<void, unknown, BrowserServices | Scope.Scope>
}

export class SmokeSeam extends Context.Service<
	SmokeSeam,
	{
		/** A probe for one run of the browser (a restart has its own). */
		readonly attach: (launch: SmokeLaunch) => SmokeProbe
	}
>()("bark/rune/SmokeSeam") {}
