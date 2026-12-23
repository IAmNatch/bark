import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Context, Data, Effect, Fiber, Layer, Schedule, Scope } from "effect"
import { RuneHandoff } from "./Handoff.ts"
import { RunePlatform } from "./Platform.ts"

/** How long an update's new Bark waits for the one it replaces to give the profile up. */
const HANDOVER_WAIT = "15 seconds"

/** The profile's folder, made if there is none. */
function profileFolder(smoke: boolean, platform: typeof RunePlatform.Service) {
	const supplied = process.env.BARK_PROFILE_DIR
	if (smoke && (!process.send || !supplied)) throw new Error("Smoke runs need a throwaway launcher profile")
	const root = supplied ? resolve(supplied) : platform.profile.directory
	mkdirSync(root, { recursive: true, mode: 0o700 })
	return root
}

function lockProfile(root: string, platform: typeof RunePlatform.Service) {
	platform.profile.check?.(root)
	// The kernel releases this lock even after a crash. Never delete or
	// overwrite another instance's files to take ownership of its profile.
	const lock = new DatabaseSync(join(root, "rune-lock.sqlite"))
	try {
		lock.exec("BEGIN EXCLUSIVE")
	} catch (cause) {
		lock.close()
		throw new Error("Cannot lock the Rune profile at " + root, { cause })
	}
	return lock
}

/** The profile could not be opened: another Bark has it, or its folder cannot be written. */
export class ProfileFailed extends Data.TaggedError("ProfileFailed")<{ readonly message: string }> {}

const profileFailed = (error: unknown) =>
	new ProfileFailed({ message: error instanceof Error ? error.message : String(error) })

/**
 * The profile this Bark has to itself for as long as it runs (`lockProfile`): its folder, locked, which
 * every run of the browser on a native process keeps, through a restart too.
 *
 * Another Bark that has it is a failure at once, but for the one an update's restart replaces, which is on
 * its way out: `ready` waits for it, so the window can open meanwhile. Nothing in the folder is read or
 * written before `ready` is done with `true`. It is `false` when the restart was called off: this Bark goes.
 */
export class ProfileLock extends Context.Service<
	ProfileLock,
	{ readonly directory: string; readonly ready: Effect.Effect<boolean, ProfileFailed> }
>()("bark/rune/ProfileLock") {
	static readonly layer = (smoke: boolean) =>
		Layer.effect(
			ProfileLock,
			Effect.gen(function* () {
				const platform = yield* RunePlatform
				const handoff = yield* RuneHandoff
				const scope = yield* Scope.Scope
				const directory = yield* Effect.try({
					try: () => profileFolder(smoke, platform),
					catch: profileFailed,
				})
				const lock = Effect.acquireRelease(
					Effect.try({ try: () => lockProfile(directory, platform), catch: profileFailed }),
					(held) => Effect.sync(() => held.close()),
				).pipe(
					Effect.andThen(platform.profile.receiveLinks?.(directory) ?? Effect.void),
					Effect.as(true),
					Scope.provide(scope),
				)
				if (!handoff.opened) {
					yield* lock
					return ProfileLock.of({ directory, ready: Effect.succeed(true) })
				}
				const waited = yield* lock.pipe(
					Effect.catch((failed) =>
						handoff.calledOff() ? Effect.succeed(false) : Effect.fail(failed),
					),
					Effect.retry(
						Schedule.spaced("5 millis").pipe(Schedule.upTo({ duration: HANDOVER_WAIT })),
					),
					Effect.tapError(() => Effect.sync(handoff.giveUp)),
					Effect.exit,
					Effect.forkScoped,
				)
				return ProfileLock.of({
					directory,
					ready: Effect.flatten(Fiber.join(waited)),
				})
			}),
		)
}
