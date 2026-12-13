/**
 * The engines the browser can open pages in. The host's `Engine` is the primary one, which every profile's
 * session, extensions and agents start in; a platform registers the others (`EngineSetup`), each an
 * `EngineAdapter` with an id and the capabilities it declares. `resolve` picks one for a page by the engine
 * preferred and what the page requires, and `openProfile` opens a profile's session in every engine, with
 * the state they share (`profile-state.ts`).
 */
import {
	Engine,
	type EngineAdapter,
	type EngineCapability,
	type EngineDefinition,
	EngineUnavailable,
	type Session,
	type SessionHandlers,
	type SessionOptions,
	ViewCreationFailed,
} from "@bark/engine"
import { EngineId } from "@bark/protocol"
import { Context, Effect, Layer, Result, type Scope, Stream } from "effect"
import { makeProfileState, type ProfileState } from "./profile-state.ts"

/** How the primary engine names itself, and what it declares beyond what `Engine` says. */
interface PrimaryIdentity {
	readonly id: EngineId
	readonly name: string
	/** Its capabilities, when the platform knows them better than `capabilitiesOf` does. */
	readonly capabilities?: ReadonlyArray<EngineCapability>
}

/** The engines a platform registers: the primary's identity, and the adapters beside it. */
export const EngineSetup = Context.Reference<{
	readonly primary: PrimaryIdentity
	readonly others: ReadonlyArray<EngineAdapter>
}>("bark/EngineSetup", {
	defaultValue: () => ({ primary: { id: EngineId.make("Chromium"), name: "Chromium" }, others: [] }),
})

/** What a host engine can do, from what it says of itself: Electron's Chromium, or a portable host. */
export const capabilitiesOf = (engine: EngineDefinition): ReadonlySet<EngineCapability> => {
	const { capabilities } = engine
	return new Set<EngineCapability>([
		"Find",
		"Zoom",
		"Mute",
		"CookieRead",
		"CookieWrite",
		"CookieDelete",
		"ClearOrigin",
		"ClearAll",
		"ClearCache",
		...(capabilities.extensions ? (["Extensions"] as const) : []),
		...(capabilities.askBeforeUnload ? (["BeforeUnload"] as const) : []),
		...(capabilities.devTools ? (["DevTools"] as const) : []),
		...(capabilities.downloads ? (["Downloads"] as const) : []),
		...(capabilities.isolatedWorlds ? (["IsolatedWorlds"] as const) : []),
		...(capabilities.pictureInPicture ? (["PictureInPicture"] as const) : []),
		...(capabilities.widevine === "Unsupported" ? [] : (["Widevine"] as const)),
		...(engine.automation === undefined ? [] : (["Offscreen"] as const)),
	])
}

/**
 * An `Engine` as an adapter. Its pages are in its own sessions only: one of another engine's is refused.
 * `isAvailable` and `availability` say when its host goes, for a host that can.
 */
export const adapterOf = (
	engine: EngineDefinition,
	identity: {
		readonly id: EngineId
		readonly name: string
		readonly capabilities: ReadonlySet<EngineCapability>
		readonly isAvailable?: () => boolean
		readonly availability?: Stream.Stream<boolean>
	},
): EngineAdapter => {
	const sessions = new WeakSet<Session>()
	const isAvailable = identity.isAvailable ?? (() => true)
	return {
		id: identity.id,
		name: identity.name,
		capabilities: identity.capabilities,
		isAvailable,
		availability: identity.availability ?? Stream.empty,
		openSession: (options, handlers) =>
			engine.createSession(options, handlers).pipe(
				Effect.tap((session) => Effect.sync(() => sessions.add(session))),
				Effect.withSpan("EngineAdapter.openSession", { attributes: { engine: identity.id } }),
			),
		createPage: (session) => {
			if (!isAvailable())
				return Result.fail(new ViewCreationFailed({ engine: identity.id, cause: "Unavailable" }))
			if (!sessions.has(session))
				return Result.fail(new ViewCreationFailed({ engine: identity.id, cause: "Not its session" }))
			return Result.succeed({
				view: engine.createPageView(session),
				engine: identity.id,
				capabilities: identity.capabilities,
			})
		},
	}
}

const satisfies = (adapter: EngineAdapter, requirements: ReadonlyArray<EngineCapability>) =>
	adapter.isAvailable() && requirements.every((each) => adapter.capabilities.has(each))

export class EngineRegistry extends Context.Service<
	EngineRegistry,
	{
		/** The host's own engine, first among `adapters`. */
		readonly primary: EngineAdapter
		/** Every engine registered, the primary first, then in the order they were registered. */
		readonly adapters: () => ReadonlyArray<EngineAdapter>
		readonly get: (id: EngineId) => EngineAdapter | undefined
		/**
		 * The engine for a page: `preferred` when it is available and has every capability required, else the
		 * first that does, the primary first. A preference that cannot be met is not changed: the person's
		 * choice stays, and the page opens where it can.
		 */
		readonly resolve: (
			preferred: EngineId | undefined,
			requirements?: ReadonlyArray<EngineCapability>,
		) => Result.Result<EngineAdapter, EngineUnavailable>
		/** An engine became available or unavailable. */
		readonly changes: Stream.Stream<void>
		/** Opens the profile's session in every engine available, with the state they share. */
		readonly openProfile: (
			options: SessionOptions,
			handlers: SessionHandlers,
		) => Effect.Effect<ProfileState, never, Scope.Scope>
	}
>()("bark/EngineRegistry") {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const engine = yield* Engine
			const setup = yield* EngineSetup
			const primary = adapterOf(engine, {
				id: setup.primary.id,
				name: setup.primary.name,
				capabilities:
					setup.primary.capabilities === undefined
						? capabilitiesOf(engine)
						: new Set(setup.primary.capabilities),
			})
			const adapters = [primary, ...setup.others.filter((other) => other.id !== primary.id)]
			yield* Effect.annotateCurrentSpan({ engines: adapters.map(({ id }) => id).join(",") })
			return EngineRegistry.of({
				primary,
				adapters: () => adapters,
				get: (id) => adapters.find((adapter) => adapter.id === id),
				resolve: (preferred, requirements = []) => {
					const wanted = adapters.find((adapter) => adapter.id === preferred)
					if (wanted !== undefined && satisfies(wanted, requirements)) return Result.succeed(wanted)
					const found = adapters.find((adapter) => satisfies(adapter, requirements))
					return found === undefined
						? Result.fail(new EngineUnavailable({ preferred, requirements }))
						: Result.succeed(found)
				},
				changes: Stream.mergeAll(
					adapters.map((adapter) => Stream.map(adapter.availability, () => undefined)),
					{ concurrency: "unbounded" },
				),
				openProfile: (options, handlers) => makeProfileState(adapters, options, handlers),
			})
		}).pipe(Effect.withSpan("EngineRegistry.make")),
	)
}
