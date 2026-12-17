import { describe, expect, it } from "vitest"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { INSTALL_SCRIPT } from "./Updater.ts"

/**
 * Runs the installer as Bark's quit does, and gives how long it took, in milliseconds. `held` is a restart's
 * kept frame: its folder and the executable that shows it.
 */
const install = (bark: number, update: string, app: string, held?: { dir: string; binary: string }) => {
	const started = performance.now()
	const ran = spawnSync("/bin/sh", [
		"-c",
		INSTALL_SCRIPT,
		"bark-update",
		String(bark),
		update,
		app,
		"0",
		...(held ? [held.dir, held.binary] : []),
	])
	return { status: ran.status, ms: performance.now() - started }
}

/**
 * An old app whose native executable stands in as `--hold` does: it writes `held` in the folder and stays
 * until that goes, saying its process and what it was asked beside the folder, which outlives it. Its
 * arguments name the old app, as the real one's do.
 */
const appWithStandIn = (root: string) => {
	const app = join(root, "Applications", "Bark.app")
	const binary = join(app, "Contents", "MacOS", "bark-rune")
	const dir = join(root, "Handoff")
	mkdirSync(join(app, "Contents", "MacOS"), { recursive: true })
	mkdirSync(dir)
	writeFileSync(
		binary,
		'#!/bin/sh\necho "$$ $1" > "$2.said"\ntouch "$2/held"\nwhile [ -e "$2/held" ]; do sleep 0.05; done\n',
		{
			mode: 0o755,
		},
	)
	writeFileSync(join(app, "version"), "old")
	return { app, binary, dir }
}

/** The stand-in's process, once it has said it. */
const standIn = (dir: string) => {
	const [pid, asked] = readFileSync(`${dir}.said`, "utf8").trim().split(" ")
	return { pid: Number(pid), asked }
}

const running = (pid: number) => spawnSync("/bin/kill", ["-0", String(pid)]).status === 0

/** Whether `pid` has gone within a few of the stand-in's looks at its folder. */
const goneSoon = (pid: number) => {
	for (let tries = 0; tries < 20 && running(pid); tries++) spawnSync("/bin/sleep", ["0.05"])
	return !running(pid)
}

/** A Bark that takes half a second to quit, started apart from this process as the system starts Bark. */
const quitting = () =>
	Number(
		spawnSync("/bin/sh", ["-c", "sleep 0.5 >/dev/null 2>&1 & echo $!"], {
			encoding: "utf8",
		}).stdout.trim(),
	)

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

	it("swaps the app while the stand-in shows the old window, and ends it after", () => {
		const root = mkdtempSync(join(tmpdir(), "bark-update-"))
		try {
			const { app, binary, dir } = appWithStandIn(root)
			const update = join(root, "Updates", "1", "Bark.app")
			mkdirSync(update, { recursive: true })
			writeFileSync(join(update, "version"), "new")
			const { status } = install(quitting(), update, app, { dir, binary })
			expect(status).toBe(0)
			expect(readFileSync(join(app, "version"), "utf8")).toBe("new")
			const { pid, asked } = standIn(dir)
			expect(asked).toBe("--hold")
			// Nothing was to open: the folder goes, and the stand-in, with nothing to stand in for, with it.
			expect(existsSync(dir)).toBe(false)
			expect(goneSoon(pid)).toBe(true)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	it("ends the stand-in when the update cannot install", () => {
		const root = mkdtempSync(join(tmpdir(), "bark-update-"))
		const { app, binary, dir } = appWithStandIn(root)
		const reopened = spawn("/bin/sh", ["-c", "sleep 5; true", join(app, "Contents", "MacOS", "Bark")], {
			stdio: "ignore",
		})
		try {
			const update = join(root, "Updates", "1", "Bark.app")
			mkdirSync(update, { recursive: true })
			writeFileSync(join(update, "version"), "new")
			const { status } = install(quitting(), update, app, { dir, binary })
			expect(status).toBe(1)
			expect(readFileSync(join(app, "version"), "utf8")).toBe("old")
			expect(existsSync(dir)).toBe(false)
			expect(goneSoon(standIn(dir).pid)).toBe(true)
		} finally {
			reopened.kill()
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
