import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"

/**
 * The profile's folder in Application Support when `BARK_PROFILE_DIR` names none. The installed app keeps
 * the one the Electron Bark kept, `Bark`, whose files the same shell writes, so its sidebar, profiles,
 * themes and history carry over; what Chromium kept there (cookies, caches) is left alone. A run from the
 * workspace keeps its own, so it never takes the installed app's.
 */
const profileFolderName = (packaged: boolean) => (packaged ? "Bark" : "Bark Rune")

export function openProfile(smoke: boolean, packaged: boolean) {
	const supplied = process.env.BARK_PROFILE_DIR
	if (smoke && (!process.send || !supplied)) throw new Error("Smoke runs need a throwaway launcher profile")
	const root = supplied
		? resolve(supplied)
		: join(homedir(), "Library", "Application Support", profileFolderName(packaged))
	mkdirSync(root, { recursive: true, mode: 0o700 })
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
