import {
	type EngineName,
	type EngineSession,
	type CookieJar,
	type CookieDetails,
	SessionFailed,
} from "@bark/engine"
import { Effect, FiberSet } from "effect"
import { type CookieSync, type Jar, makeCookieSync } from "./cookie-sync.ts"
import { cookieKey, cookiesForUrl } from "./cookies.ts"
import { sessionFetch } from "./fetch.ts"
import { keeps, type ProfileCookies } from "./cookie-store.ts"

/** The host of an HTTP or HTTPS address: the only addresses whose cookies the engines share. */
const webHostOf = (url: string) => {
	if (!URL.canParse(url)) return undefined
	const { protocol, hostname } = new URL(url)
	return protocol === "https:" || protocol === "http:" ? hostname : undefined
}

/** How many cookies go to an engine in one request. */
const COOKIES_AT_ONCE = 500

/** Keep a per-session cursor, recovering with a complete snapshot when a change batch is lost. */
export const replicaReader = (jar: CookieJar): CookieJar["read"] => {
	const changes = jar.changes
	if (!changes) return jar.read
	let cursor: string | null = null
	const state = new Map<string, CookieDetails>()
	return Effect.suspend(() => changes(cursor)).pipe(
		Effect.flatMap((batch) => {
			if (batch.base !== null && batch.base !== cursor) {
				// No partial snapshot is safe to capture after a gap.
				cursor = null
				return jar.read
			}
			if (batch.base === null) state.clear()
			for (const cookie of batch.cookies) {
				if (cookie.partitioned) continue
				const key = cookieKey(cookie)
				if (cookie.expirationDate !== undefined && cookie.expirationDate <= Date.now() / 1000)
					state.delete(key)
				else state.set(key, cookie)
			}
			cursor = batch.cursor
			return Effect.succeed([...state.values()])
		}),
		Effect.catch(() => {
			cursor = null
			return jar.read
		}),
	)
}

const jarOf = (jar: CookieJar): Jar => ({
	read: replicaReader(jar),
	write: (cookies) =>
		Effect.forEach(
			Array.from({ length: Math.ceil(cookies.length / COOKIES_AT_ONCE) }, (_, index) =>
				cookies.slice(index * COOKIES_AT_ONCE, (index + 1) * COOKIES_AT_ONCE),
			),
			(some) =>
				jar
					.write(some)
					.pipe(
						Effect.catch(() =>
							Effect.forEach(
								some,
								(cookie) =>
									jar
										.write([cookie])
										.pipe(
											Effect.catch((error) =>
												Effect.logDebug(
													"An engine refused a cookie",
													cookie.name,
													error,
												),
											),
										),
								{ concurrency: 8, discard: true },
							),
						),
					),
			{ discard: true },
		),
})

/** How long after a change in either engine's cookies the store takes it, gathering what follows. */
const SETTLE = "1 second"
/** How often the store is synced with all engines anyway: Chromium says nothing of its changes. */
const EVERY = "1 minute"
/** How long a site synced with no change heard since needs no other sync, in milliseconds. */
const RECENTLY = 2000
/** How long the last sync may take as the profile closes. */
const CLOSING = "3 seconds"

/**
 * When a profile's store and jars sync (`CookieSync`), in the session's scope: once as it opens (seeding the
 * store on the first run), a moment after a change, every minute, and as it closes; and for one site before
 * a page goes to it, unless nothing changed since it last did.
 */
export const profileCookies = Effect.fnUntraced(function* (
	store: ProfileCookies,
	sessions: ReadonlyMap<EngineName, EngineSession>,
	canRead: (name: EngineName) => boolean,
	replicate = sessions.size > 1,
) {
	const jars = new Map<EngineName, Jar>()
	for (const [name, session] of sessions) {
		if (!session.cookieJar) continue
		const jar = jarOf(session.cookieJar)
		jars.set(name, {
			...jar,
			read: Effect.suspend(() =>
				canRead(name) ? jar.read : Effect.fail(new SessionFailed({ cause: "Site clear pending" })),
			),
		})
	}
	// Single-engine profiles with a native jar need no SQLite replication, periodic polling or shutdown sync.
	const single = !replicate && jars.size === 1 ? jars.values().next().value : undefined
	if (single !== undefined) {
		const raw = [...sessions.values()].find((session) => session.cookieJar)?.cookieJar
		const read = single.read.pipe(
			Effect.map((list) => {
				const now = Date.now() / 1000
				return list.filter((cookie) => keeps(cookie, now))
			}),
		)
		const cookiesFor = (url: string) => Effect.map(read, (list) => cookiesForUrl(list, url))
		const setCookies = (list: ReadonlyArray<CookieDetails>) =>
			raw ? raw.write(list) : single.write(list)
		return {
			session: {
				cookies: read,
				cookiesFor,
				setCookie: (cookie: CookieDetails) => setCookies([cookie]),
				setCookies,
				fetch: sessionFetch(cookiesFor),
			},
			clear: (_origin: string | undefined, clear: Effect.Effect<void, SessionFailed>) => clear,
			changed: () => {},
			forSite: (_url: string, _last: EngineName, _again: "Always" | "OnChange") => Effect.void,
		}
	}
	const cookies: CookieSync = yield* makeCookieSync(store, Object.fromEntries(jars))
	const run = yield* FiberSet.makeRuntime()
	const logged = <E>(effect: Effect.Effect<void, E>) =>
		effect.pipe(Effect.catchCause((cause) => Effect.logWarning("Could not sync cookies", cause)))
	/**
	 * Changes heard, and when each site last synced: a site synced a moment ago with no change heard since
	 * (a redirect, a page's next load) needs no other sync before a page goes to it. Only a moment: Chromium
	 * says nothing of a page's script changing its cookies.
	 */
	let changes = 0
	const synced = new Map<string, { readonly changes: number; readonly at: number }>()
	let settling = false
	const changed = () => {
		changes++
		if (settling) return
		settling = true
		run(
			Effect.sleep(SETTLE).pipe(
				Effect.andThen(
					Effect.sync(() => {
						settling = false
					}),
				),
				Effect.andThen(logged(cookies.sync())),
			),
		)
	}
	run(logged(cookies.sync()))
	run(Effect.forever(Effect.sleep(EVERY).pipe(Effect.andThen(logged(cookies.sync())))))
	yield* Effect.addFinalizer(() => logged(cookies.sync().pipe(Effect.timeout(CLOSING), Effect.asVoid)))
	// Imports are immediately visible to the first participating adapter. Other
	// replicas receive the committed events with their next site or full replay.
	const first = [...sessions.values()].find((session) => session.cookieJar)?.cookieJar
	const setCookies = (list: ReadonlyArray<CookieDetails>) =>
		cookies.put(list, first?.write(list)).pipe(Effect.ensuring(Effect.sync(changed)))
	const read = cookies.sync().pipe(Effect.andThen(cookies.cookies))
	const cookiesFor = (url: string) => Effect.map(read, (list) => cookiesForUrl(list, url))
	return {
		session: {
			cookies: read,
			cookiesFor,
			setCookie: (cookie: CookieDetails) => setCookies([cookie]),
			setCookies,
			fetch: sessionFetch(cookiesFor),
		},
		clear: (origin: string | undefined, clear: Effect.Effect<void, SessionFailed>) => {
			const host = origin === undefined ? undefined : webHostOf(origin)
			return origin !== undefined && !host ? clear : cookies.forget(host, clear)
		},
		changed,
		/**
		 * Syncs the URL's site before a page loads it, `last` winning a cookie all engines changed. With
		 * `again`, only when a change was heard since the site last synced: a page's every navigation
		 * asks, a redirect's too.
		 */
		forSite: (url: string, last: EngineName, again: "Always" | "OnChange") => {
			const host = webHostOf(url)
			if (host === undefined) return Effect.void
			const key = last + "/" + host
			const heard = changes
			const previous = synced.get(key)
			if (again === "OnChange" && previous?.changes === heard && Date.now() - previous.at < RECENTLY)
				return Effect.void
			const started = Date.now()
			return logged(
				cookies.sync({ url, last }).pipe(
					Effect.andThen(
						Effect.sync(() => {
							synced.set(key, { changes: heard, at: started })
						}),
					),
				),
			)
		},
	}
})
