import { describe, expect, it } from "vitest"
import {
	type EngineAdapter,
	type EngineCapability,
	type Session,
	SessionFailed,
	type SessionHandlers,
	type SessionOptions,
	ViewCreationFailed,
} from "@bark/engine"
import { EngineId, ProfileId } from "@bark/protocol"
import { Effect, Result, Stream } from "effect"
import { ClearFailed, ClearRequest, makeProfileState } from "./profile-state.ts"

/** An engine whose session records what it was asked to clear, and can fail at it. */
const engine = (
	id: string,
	capabilities: ReadonlyArray<EngineCapability>,
	options: { readonly failing?: boolean; readonly available?: boolean } = {},
) => {
	const cleared: Array<string> = []
	const clear = (what: string) =>
		options.failing === true
			? Effect.fail(new SessionFailed({ cause: "Disk full" }))
			: Effect.sync(() => void cleared.push(what))
	// SAFETY: only what the profile's state calls of a session is given; the rest is never reached here.
	const session = {
		profile: ProfileId.make("default"),
		clearData: (origin?: string) => clear(origin ?? "Everything"),
		clearSiteData: clear("AllSites"),
		clearCache: clear("Cache"),
	} as unknown as Session
	const adapter: EngineAdapter = {
		id: EngineId.make(id),
		name: id,
		capabilities: new Set(capabilities),
		isAvailable: () => options.available ?? true,
		availability: Stream.empty,
		openSession: () => Effect.succeed(session),
		createPage: () =>
			Result.fail(new ViewCreationFailed({ engine: EngineId.make(id), cause: "None here" })),
	}
	return { adapter, cleared }
}

const ALL: ReadonlyArray<EngineCapability> = ["ClearOrigin", "ClearAll", "ClearCache"]
// SAFETY: the engines above never read the options.
const options = { profile: ProfileId.make("default") } as unknown as SessionOptions
// SAFETY: the engines above never call the handlers.
const handlers = {} as unknown as SessionHandlers

const open = (adapters: ReadonlyArray<EngineAdapter>) =>
	makeProfileState(adapters, options, handlers).pipe(Effect.scoped)

describe("A profile's state across engines", () => {
	it("clears every store, and says which failed while the rest are cleared", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const chromium = engine("Chromium", ALL)
				const webKit = engine("WebKit", ALL, { failing: true })
				const third = engine("Third", ALL)
				const state = yield* open([chromium.adapter, webKit.adapter, third.adapter])
				const error = yield* Effect.flip(state.clear(ClearRequest.Cache()))
				expect(error).toBeInstanceOf(ClearFailed)
				expect(error.failures.map(({ engine: id }) => id)).toEqual(["WebKit"])
				expect(chromium.cleared).toEqual(["Cache"])
				expect(third.cleared).toEqual(["Cache"])
			}),
		))

	it("fails a clear an engine does not declare rather than reporting it done", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const chromium = engine("Chromium", ALL)
				const partial = engine("Partial", ["ClearCache"])
				const state = yield* open([chromium.adapter, partial.adapter])
				const error = yield* Effect.flip(
					state.clear(ClearRequest.Origin({ origin: "https://a.example" })),
				)
				expect(error.failures).toMatchObject([
					{ engine: "Partial", error: { _tag: "UnsupportedOperation", operation: "ClearOrigin" } },
				])
				expect(chromium.cleared).toEqual(["https://a.example"])
				expect(partial.cleared).toEqual([])
			}),
		))

	it("opens a session only in the engines available, the primary always", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const chromium = engine("Chromium", ALL)
				const gone = engine("Gone", ALL, { available: false })
				const state = yield* open([chromium.adapter, gone.adapter])
				expect(state.engines).toEqual(["Chromium"])
				const made = state.createPage(gone.adapter)
				expect(Result.isFailure(made) && made.failure._tag).toBe("ViewCreationFailed")
			}),
		))
})
