import { Engine, PageEngine, SessionFailed, type SessionHandlers, type CookieDetails } from "@bark/engine"
import { ProfileId } from "@bark/protocol"
import { Effect, Layer, Option, Stream } from "effect"
import { expect, it } from "vitest"
import { composeEngines } from "./compose.ts"
import { CookieKey, ProfileStore } from "./profile-store.ts"

// A non-native provider can supply a session without Rune, CDP, an extension
// implementation or even a cookie API. No native transport is constructed here.
const provider = (name: string, clear: Effect.Effect<void, SessionFailed>) => ({
	name,
	layer: Layer.succeed(PageEngine, {
		name,
		version: name,
		runtimeVersions: {},
		processesGone: Stream.empty,
		automation: undefined,
		capabilities: {
			extensions: false,
			isolatedWorlds: false,
			asksToLeave: false,
			downloadsWithoutPage: false,
			pictureInPicture: false,
			widevine: "Unsupported",
			countsBlocked: false,
			unsupported: [],
		},
		handleCertificates: () => Effect.void,
		setContentRules: () => {},
		createPageView: () => {
			throw new Error("No page requested in a session test")
		},
		createSession: ({ profile }) =>
			Effect.succeed({
				profile,
				ready: Effect.void,
				clearCache: clear,
				clearSiteData: clear,
				clearData: () => clear,
				download: () => {},
				setPageMenu: Option.none(),
			}),
	}),
})

it("owns profile data without a native jar and clears all providers even when one fails", () => {
	const cleared: string[] = []
	const adapters = ["Text", "Reader", "Canvas"].map((name) =>
		provider(
			name,
			Effect.sync(() => {
				cleared.push(name)
			}).pipe(
				Effect.andThen(
					name === "Text" ? Effect.fail(new SessionFailed({ cause: "offline" })) : Effect.void,
				),
			),
		),
	)
	const layer = composeEngines(adapters, Effect.succeed(false)).pipe(
		Layer.provide(ProfileStore.layer),
		Layer.provide(CookieKey.fixed(new Uint8Array(32))),
	)
	return Effect.gen(function* () {
		const engine = yield* Engine
		const open = (id: string) =>
			engine.createSession(
				{
					profile: ProfileId.make(id),
					profilePath: "",
					storage: "Memory",
					extensionsPath: undefined,
					borrowedExtensionsPath: undefined,
					preinstall: [],
					// SAFETY: These providers issue no browser requests.
				},
				{} as SessionHandlers,
			)
		const work = yield* open("work")
		const other = yield* open("other")
		const cookie: CookieDetails = {
			url: "https://site.test/",
			name: "SID",
			value: "1",
			path: "/",
			secure: true,
			httpOnly: true,
			sameSite: "lax",
		}
		yield* work.setCookie(cookie)
		expect(yield* work.cookiesFor(cookie.url)).toEqual([cookie])
		expect(yield* other.cookies).toEqual([])
		yield* work.setCookie({ ...cookie, expirationDate: 1 })
		expect(yield* work.cookies).toEqual([])
		yield* work.setCookie(cookie)
		expect(yield* Effect.isFailure(work.clearSiteData)).toBe(true)
		expect(cleared).toEqual(["Text", "Reader", "Canvas"])
		expect(yield* work.cookies).toEqual([])
	}).pipe(Effect.scoped, Effect.provide(layer), Effect.runPromise)
})
