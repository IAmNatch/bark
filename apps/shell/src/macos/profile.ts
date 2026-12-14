import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readlinkSync } from "node:fs"
import { homedir, hostname } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Context, Data, Effect, Layer } from "effect"

/**
 * The profile's folder in Application Support when `BARK_PROFILE_DIR` names none. The installed app keeps
 * the one the Electron Bark kept, `Bark`, whose files the same shell writes, so its sidebar, profiles,
 * themes and history carry over; what Chromium kept there (cookies, caches) is left as it was, its cookies
 * read once into the Rune app's Chromium (`electron-sign-ins.ts`). A run from the
 * workspace keeps its own, so it never takes the installed app's.
 */
const profileFolderName = (packaged: boolean) => (packaged ? "Bark" : "Bark Rune")

/**
 * The Electron Bark's process when one is running on `root` now: Chromium's `SingletonLock` names its
 * host and process (`<host>-<pid>`), and the process must still be an Electron Bark, since a lock left by
 * one that quit may name a process number something else has since taken.
 */
export const electronHolding = (
	root: string,
	commandOf: (pid: number) => string | undefined = (pid) => {
		const ps = spawnSync("/bin/ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8" })
		return ps.status === 0 ? ps.stdout.trim() : undefined
	},
): number | undefined => {
	let target: string
	try {
		target = readlinkSync(join(root, "SingletonLock"))
	} catch {
		return undefined
	}
	const at = target.lastIndexOf("-")
	const pid = Number(target.slice(at + 1))
	if (at < 0 || target.slice(0, at) !== hostname() || !Number.isInteger(pid) || pid <= 0) return undefined
	const command = commandOf(pid)
	const app = command && /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(command)?.[1]
	return app && existsSync(join(app, "Contents", "Frameworks", "Electron Framework.framework"))
		? pid
		: undefined
}

function openProfile(smoke: boolean, packaged: boolean) {
	const supplied = process.env.BARK_PROFILE_DIR
	if (smoke && (!process.send || !supplied)) throw new Error("Smoke runs need a throwaway launcher profile")
	const root = supplied
		? resolve(supplied)
		: join(homedir(), "Library", "Application Support", profileFolderName(packaged))
	mkdirSync(root, { recursive: true, mode: 0o700 })
	// The Electron Bark writes the same files and knows nothing of the lock below: both at once would
	// overwrite each other's sidebar.
	const electron = electronHolding(root)
	if (electron !== undefined)
		throw new Error(
			`The previous Bark (process ${electron}) is using ${root}. Quit it, then open Bark again.`,
		)
	// The kernel releases this lock even after a crash. Never delete or
	// overwrite another instance's files to take ownership of its profile.
	const lock = new DatabaseSync(join(root, "rune-lock.sqlite"))
	try {
		lock.exec("BEGIN EXCLUSIVE")
	} catch (cause) {
		lock.close()
		throw new Error("Cannot lock the Rune profile at " + root, { cause })
	}
	process.once("exit", () => lock.close())
	return root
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
	static readonly layer = (smoke: boolean, packaged: boolean) =>
		Layer.effect(
			ProfileLock,
			Effect.try({
				try: () => ProfileLock.of({ directory: openProfile(smoke, packaged) }),
				catch: (error) =>
					new ProfileFailed({ message: error instanceof Error ? error.message : String(error) }),
			}),
		)
}
