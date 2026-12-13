/**
 * What an engine registers to run beside others in one browser: an adapter with an id and the
 * capabilities it declares, which opens a profile's session and makes pages in it. The shell's engine
 * registry (`apps/shell/src/engine/registry.ts`) keeps the adapters, picks one for a page by what the page
 * needs, and carries a profile's shared state between them; nothing outside an adapter asks which engine
 * it is by any other means.
 */
import type { EngineId } from "@bark/protocol"
import { Data, type Effect, type Result, type Scope, type Stream } from "effect"
import type { Session, SessionHandlers, SessionOptions, View } from "./Engine.ts"

/**
 * What an engine can do, as the registry matches it against what a page or an operation requires. An
 * engine declares only what it does: the registry never asks one for something it did not declare.
 */
export type EngineCapability =
	/** Chrome extensions act on its pages (`chrome.tabs`). */
	| "Extensions"
	/** A page's `beforeunload` is asked before it closes, and can keep it open. */
	| "BeforeUnload"
	/** Scripts run in a world of their own beside the page's (`Page.runIsolated`). */
	| "IsolatedWorlds"
	| "PictureInPicture"
	| "Widevine"
	| "FairPlay"
	| "Find"
	| "Zoom"
	| "Mute"
	| "DevTools"
	| "Downloads"
	/** Pages drawn off screen, for agents (`Automation`). */
	| "Offscreen"
	| "CookieRead"
	| "CookieWrite"
	| "CookieDelete"
	/** Clears one origin's cookies and storage. */
	| "ClearOrigin"
	/** Clears every site's cookies and storage. */
	| "ClearAll"
	| "ClearCache"

/** No engine registered and available has every capability asked for (or the one preferred is gone). */
export class EngineUnavailable extends Data.TaggedError("EngineUnavailable")<{
	readonly preferred: EngineId | undefined
	readonly requirements: ReadonlyArray<EngineCapability>
}> {}

/** An engine's host (a native addon, a process) could not start. */
export class HostStartFailed extends Data.TaggedError("HostStartFailed")<{
	readonly engine: EngineId
	readonly cause: unknown
}> {}

/** An engine's host went away while the browser ran. */
export class HostExited extends Data.TaggedError("HostExited")<{
	readonly engine: EngineId
	readonly code: number | undefined
}> {}

/** An engine's host said something its protocol does not allow, or answered too late. */
export class ProtocolError extends Data.TaggedError("ProtocolError")<{
	readonly engine: EngineId
	readonly message: string
}> {}

/** The operation needs a capability the engine does not declare. */
export class UnsupportedOperation extends Data.TaggedError("UnsupportedOperation")<{
	readonly engine: EngineId
	readonly operation: EngineCapability
}> {}

/** The engine could not make a page: it is unavailable, or the session is not one of its own. */
export class ViewCreationFailed extends Data.TaggedError("ViewCreationFailed")<{
	readonly engine: EngineId
	readonly cause: unknown
}> {}

/**
 * Moving a site's cookies from one engine to another failed in part. `failed` counts the cookies the
 * `operation` failed for; the cookies themselves are never part of the error, so it can be logged.
 */
export class MigrationFailed extends Data.TaggedError("MigrationFailed")<{
	readonly from: EngineId
	readonly to: EngineId
	readonly operation: "Read" | "Write" | "Delete"
	readonly failed: number
	readonly cause: unknown
}> {}

/** A page an adapter made: its view, owned by the adapter, with the engine it is in and what that can do. */
export interface EnginePage {
	readonly view: View
	readonly engine: EngineId
	readonly capabilities: ReadonlySet<EngineCapability>
}

/**
 * An engine, as it registers with the browser. `openSession` opens a profile's session in it, which closes
 * with its scope, and with it the pages made in it. `createPage` makes a page in one of its own sessions:
 * the view is a handle at once, its native peer ready later (`View.ready`), and it closes with
 * `Page.close` or its session. Its page ids come from `allocatePageId`; its native ids stay its own.
 */
export interface EngineAdapter {
	readonly id: EngineId
	/** The name to show for it. */
	readonly name: string
	readonly capabilities: ReadonlySet<EngineCapability>
	/** Whether it can make pages now: false once its host has exited. */
	readonly isAvailable: () => boolean
	/** Its availability each time it changes. */
	readonly availability: Stream.Stream<boolean>
	readonly openSession: (
		options: SessionOptions,
		handlers: SessionHandlers,
	) => Effect.Effect<Session, never, Scope.Scope>
	readonly createPage: (session: Session) => Result.Result<EnginePage, ViewCreationFailed>
}
