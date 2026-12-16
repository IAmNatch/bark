import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { hostname, tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { electronHolding } from "./profile.ts"

// The Electron Bark's lock is a symbolic link, which Windows lets a test make only in Developer Mode; the
// code it checks runs on macOS alone.
describe.skipIf(process.platform === "win32")("electronHolding", () => {
	const folders: string[] = []
	const folder = () => {
		const made = mkdtempSync(join(tmpdir(), "bark-profile-"))
		folders.push(made)
		return made
	}
	afterEach(() => {
		for (const each of folders.splice(0)) rmSync(each, { recursive: true, force: true })
	})
	/** An app in `root` whose executable is Bark, with Electron's framework when `electron`. */
	const appAt = (root: string, electron: boolean) => {
		const app = join(root, "Old Bark.app")
		mkdirSync(join(app, "Contents", "MacOS"), { recursive: true })
		if (electron)
			mkdirSync(join(app, "Contents", "Frameworks", "Electron Framework.framework"), {
				recursive: true,
			})
		return join(app, "Contents", "MacOS", "Bark")
	}

	it("finds the Electron Bark that holds the profile", () => {
		const root = folder()
		symlinkSync(`${hostname()}-4242`, join(root, "SingletonLock"))
		const command = appAt(root, true)
		expect(
			electronHolding(
				root,
				(pid) => (pid === 4242 ? command : undefined),
				() => "dev.bark.browser",
			),
		).toBe(4242)
	})

	it("lets a lock go whose process number another Electron app has since taken", () => {
		const root = folder()
		symlinkSync(`${hostname()}-4242`, join(root, "SingletonLock"))
		const command = appAt(root, true)
		expect(
			electronHolding(
				root,
				() => command,
				() => "com.example.chat",
			),
		).toBeUndefined()
	})

	it("lets a lock go that no running Electron Bark holds", () => {
		const root = folder()
		symlinkSync(`${hostname()}-4242`, join(root, "SingletonLock"))
		// The process is gone, or its number now belongs to something else, the Rune app's launcher among them.
		expect(electronHolding(root, () => undefined)).toBeUndefined()
		const rune = appAt(root, false)
		expect(electronHolding(root, () => rune)).toBeUndefined()
	})

	it("ignores a profile with no lock, or one taken on another Mac", () => {
		const root = folder()
		expect(electronHolding(root, () => appAt(root, true))).toBeUndefined()
		symlinkSync("elsewhere.local-4242", join(root, "SingletonLock"))
		expect(electronHolding(root, () => appAt(root, true))).toBeUndefined()
	})
})
