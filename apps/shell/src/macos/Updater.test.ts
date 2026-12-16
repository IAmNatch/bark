import { describe, expect, it } from "vitest"
import { spawn, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { INSTALL_SCRIPT } from "./Updater.ts"

/** Runs the installer as Bark's quit does, and gives how long it took, in milliseconds. */
const install = (bark: number, update: string, app: string) => {
	const started = performance.now()
	const ran = spawnSync("/bin/sh", ["-c", INSTALL_SCRIPT, "bark-update", String(bark), update, app, "0"])
	return { status: ran.status, ms: performance.now() - started }
}

// Exercise the real ditto copy and app swap in the macOS CI job.
describe.runIf(process.platform === "darwin")("the update's installer", () => {
	it("swaps the app only once Bark and what it started have gone", () => {
		const root = mkdtempSync(join(tmpdir(), "bark-update-"))
		try {
			const app = join(root, "Applications", "Bark.app")
			const update = join(root, "Updates", "1", "Bark.app")
			mkdirSync(app, { recursive: true })
			mkdirSync(update, { recursive: true })
			writeFileSync(join(app, "version"), "old")
			writeFileSync(join(update, "version"), "new")
			// Bark goes first and leaves its window's process to go a moment after, as Rune's does. It is
			// started apart from this process, as the system starts Bark, so nothing here keeps it after it went.
			const started = spawnSync(
				"/bin/sh",
				["-c", "(sleep 1.2 & sleep 0.4) >/dev/null 2>&1 & echo $!"],
				{
					encoding: "utf8",
				},
			)
			const { status, ms } = install(Number(started.stdout.trim()), update, app)
			expect(status).toBe(0)
			expect(ms).toBeGreaterThan(900)
			expect(readFileSync(join(app, "version"), "utf8")).toBe("new")
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	it("leaves the app as it is when Bark was opened again from it", () => {
		const root = mkdtempSync(join(tmpdir(), "bark-update-"))
		const app = join(root, "Applications", "Bark.app")
		// A process of the reopened Bark: its arguments name an executable in the old app (a shell that stays,
		// with more than one command to run).
		const reopened = spawn("/bin/sh", ["-c", "sleep 5; true", join(app, "Contents", "MacOS", "Bark")], {
			stdio: "ignore",
		})
		try {
			const update = join(root, "Updates", "1", "Bark.app")
			mkdirSync(app, { recursive: true })
			mkdirSync(update, { recursive: true })
			writeFileSync(join(app, "version"), "old")
			writeFileSync(join(update, "version"), "new")
			// The Bark that quit is gone already.
			const gone = spawnSync("/bin/sh", ["-c", "true & echo $!"], { encoding: "utf8" })
			const { status } = install(Number(gone.stdout.trim()), update, app)
			expect(status).toBe(1)
			expect(readFileSync(join(app, "version"), "utf8")).toBe("old")
			expect(readFileSync(join(update, "version"), "utf8")).toBe("new")
		} finally {
			reopened.kill()
			rmSync(root, { recursive: true, force: true })
		}
	})
})
