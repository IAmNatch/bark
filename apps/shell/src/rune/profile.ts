import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Context, Data, Effect, Layer } from "effect"
import { RunePlatform } from "./Platform.ts"

function openProfile(smoke: boolean, platform: typeof RunePlatform.Service) {
	const supplied = process.env.BARK_PROFILE_DIR
	if (smoke && (!process.send || !supplied)) throw new Error("Smoke runs need a throwaway launcher profile")
	const root = supplied ? resolve(supplied) : platform.profile.directory
	mkdirSync(root, { recursive: true, mode: 0o700 })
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
	return { directory: root, lock }
}

/** The profile could not be opened: another Bark has it, or its folder cannot be written. */
export class ProfileFailed extends Data.TaggedError("ProfileFailed")<{ readonly message: string }> {}

/**
 * The profile this Bark has to itself for as long as it runs (`openProfile`): its folder, locked, which
 * every run of the browser on a native process keeps, through a restart too.
 */
export class ProfileLock extends Context.Service<ProfileLock, { readonly directory: string }>()(
	"bark/rune/ProfileLock",
) {
	static readonly layer = (smoke: boolean) =>
		Layer.effect(
			ProfileLock,
			Effect.gen(function* () {
				const platform = yield* RunePlatform
				const { directory } = yield* Effect.acquireRelease(
					Effect.try({
						try: () => openProfile(smoke, platform),
						catch: (error) =>
							new ProfileFailed({
								message: error instanceof Error ? error.message : String(error),
							}),
					}),
					({ lock }) => Effect.sync(() => lock.close()),
				)
				if (platform.profile.receiveLinks) yield* platform.profile.receiveLinks(directory)
				return ProfileLock.of({ directory })
			}),
		)
}
