import { describe, expect, it } from "vitest"
import { execFileSync, spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { INSTALL_SCRIPT, supportsPreflight } from "./Updater.ts"

it("preflights both known update formats and falls back for unknown builds", () => {
	expect(supportsPreflight("2\n")).toBe(true)
	expect(supportsPreflight("1\n")).toBe(true)
	expect(supportsPreflight("")).toBe(false)
	expect(supportsPreflight("3")).toBe(false)
})

/**
 * Runs the installer as Bark's quit does, and gives how long it took, in milliseconds. `held` is a restart's
 * kept frame: its folder and the stand-in's process.
 */
const install = (bark: number, update: string, app: string, held?: { dir: string; pid: number }) => {
	const started = performance.now()
	const ran = spawnSync("/bin/sh", [
		"-c",
		INSTALL_SCRIPT,
		"bark-update",
		String(bark),
		update,
		app,
		"0",
		...(held ? [held.dir, String(held.pid)] : []),
	])
	return { status: ran.status, ms: performance.now() - started }
}

/**
 * An old app with a stand-in on screen, as Restart to Update starts it (`--hold`): a process of the old
 * app's native executable that writes `held` in the folder and stays until that goes. Its arguments name
 * the old app, as the real one's do.
 */
const appWithStandIn = (root: string) => {
	const app = join(root, "Applications", "Bark.app")
	const binary = join(app, "Contents", "MacOS", "Bark")
	const dir = join(root, "Handoff")
	mkdirSync(join(app, "Contents", "MacOS"), { recursive: true })
	mkdirSync(dir)
	writeFileSync(binary, '#!/bin/sh\ntouch "$2/held"\nwhile [ -e "$2/held" ]; do sleep 0.05; done\n', {
		mode: 0o755,
	})
	writeFileSync(join(app, "version"), "old")
	const standIn = spawn(binary, ["--hold", dir], { detached: true, stdio: "ignore" })
	standIn.unref()
	for (let tries = 0; tries < 40 && !existsSync(join(dir, "held")); tries++)
		spawnSync("/bin/sleep", ["0.05"])
	return { app, dir, pid: standIn.pid ?? 0 }
}

/**
 * The installer looks for the old executable in process arguments. Keep it there until the test closes
 * stdin, however long the installer takes to finish checking for exiting helpers.
 */
const reopen = (app: string) =>
	spawn("/bin/sh", ["-c", "read -r line", join(app, "Contents", "MacOS", "Bark")], {
		stdio: ["pipe", "ignore", "ignore"],
	})

// A reopened app forces all 20 process scans, which can take longer than Vitest's default five seconds.
const reopenOptions = { timeout: 15_000 }

/** Whether `pid` runs: a stand-in this test started, once it exits, is a zombie until the test reaps it. */
const running = (pid: number) => {
	const state = spawnSync("/bin/ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim()
	return state !== "" && !state.startsWith("Z")
}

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

// Exercise the real app swap in the macOS CI job.
describe.runIf(process.platform === "darwin")("the update's installer", () => {
	it("asks macOS for a fresh Bark on fast restart and rolls back a refused launch", () => {
		const root = mkdtempSync(join(tmpdir(), "Bark restart-"))
		try {
			const mac = join(import.meta.dirname, "../../native/macos")
			const check = join(root, "restart")
			execFileSync("swiftc", [
				"-parse-as-library",
				"-module-name",
				"BarkHost",
				...["Host", "Headless", "Handoff", "tests/RestartCheck"].map((file) =>
					join(mac, file + ".swift"),
				),
				"-o",
				check,
			])
			const opener = join(root, "open")
			writeFileSync(
				opener,
				'#!/bin/sh\nprintf "%s\\n" "$@" "$(cat "$2/version")" >> "$2/../launches"\n[ ! -f "$2/refuse" ]\n',
				{ mode: 0o755 },
			)
			for (const refuse of [false, true]) {
				const folder = join(root, refuse ? "failure" : "success")
				const app = join(folder, "Bark.app")
				const update = join(folder, "Updates", "Bark.app")
				const dir = join(folder, "Handoff")
				mkdirSync(app, { recursive: true })
				mkdirSync(dir)
				writeFileSync(join(dir, "held"), "1")
				writeFileSync(join(app, "version"), "old")
				const resources = join(update, "Contents", "Resources", "app")
				mkdirSync(resources, { recursive: true })
				writeFileSync(join(resources, "bark-shell"), "#!/bin/sh\nexit 1\n", { mode: 0o755 })
				writeFileSync(join(update, "version"), "new")
				if (refuse) writeFileSync(join(update, "refuse"), "")
				execFileSync(check, [app, update, dir, opener])
				expect(readFileSync(join(folder, "launches"), "utf8")).toBe(
					`-n\n${app}\nnew\n` + (refuse ? `-n\n${app}\nold\n` : ""),
				)
				expect(readFileSync(join(app, "version"), "utf8")).toBe(refuse ? "old" : "new")
				expect(existsSync(join(dir, "held"))).toBe(!refuse)
				expect(existsSync(join(dir, "opening"))).toBe(!refuse)
				expect(existsSync(update)).toBe(refuse)
			}
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	}, 30_000)

	it("restarts from the verified bundle in place while an unrelated child is still running", () => {
		const root = mkdtempSync(join(tmpdir(), "bark-update-"))
		const { app, dir, pid } = appWithStandIn(root)
		try {
			const update = join(root, "Updates", "1", "Bark.app")
			mkdirSync(update, { recursive: true })
			writeFileSync(join(update, "version"), "new")
			const verified = statSync(update).ino
			// Substitute open so this exercises the actual relaunch branch without opening a window.
			writeFileSync(join(root, "open"), '#!/bin/sh\nprintf "%s\\n" "$@" > "$2/opened"\n', {
				mode: 0o755,
			})
			const parent = spawnSync("/bin/sh", ["-c", "(sleep 6 & sleep 0.6) >/dev/null 2>&1 & echo $!"], {
				encoding: "utf8",
			})
			const ran = spawnSync(
				"/bin/sh",
				[
					"-c",
					INSTALL_SCRIPT,
					"bark-update",
					parent.stdout.trim(),
					update,
					app,
					"1",
					dir,
					String(pid),
				],
				{ env: { ...process.env, PATH: `${root}:/usr/bin:/bin` }, timeout: 4000 },
			)
			expect(ran.status).toBe(0)
			expect(statSync(app).ino).toBe(verified)
			expect(readFileSync(join(app, "opened"), "utf8")).toBe(`-n\n${app}\n`)
			expect(existsSync(join(dir, "held"))).toBe(true)
			expect(existsSync(join(dir, "opening"))).toBe(true)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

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
			const { app, dir, pid } = appWithStandIn(root)
			const update = join(root, "Updates", "1", "Bark.app")
			mkdirSync(update, { recursive: true })
			writeFileSync(join(update, "version"), "new")
			expect(running(pid)).toBe(true)
			const { status } = install(quitting(), update, app, { dir, pid })
			expect(status).toBe(0)
			expect(readFileSync(join(app, "version"), "utf8")).toBe("new")
			// Nothing was to open: the folder goes, and the stand-in, with nothing to stand in for, with it.
			expect(existsSync(dir)).toBe(false)
			expect(goneSoon(pid)).toBe(true)
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})

	it("waits briefly for exiting Chromium helpers before swapping with a stand-in", () => {
		const root = mkdtempSync(join(tmpdir(), "bark-update-"))
		const { app, dir, pid } = appWithStandIn(root)
		// A grandchild helper (not a direct child of bark-shell) finishing shutdown just after Bark quits.
		const helper = spawn(
			"/bin/sh",
			[
				"-c",
				"sleep 0.9",
				join(app, "Contents", "Frameworks", "Bark Helper.app", "Contents", "MacOS", "Bark Helper"),
			],
			{ stdio: "ignore" },
		)
		try {
			const update = join(root, "Updates", "1", "Bark.app")
			mkdirSync(update, { recursive: true })
			writeFileSync(join(update, "version"), "new")
			const { status } = install(quitting(), update, app, { dir, pid })
			expect(status).toBe(0)
			expect(readFileSync(join(app, "version"), "utf8")).toBe("new")
		} finally {
			helper.kill()
			rmSync(root, { recursive: true, force: true })
		}
	})

	it("ends the stand-in when the update cannot install", reopenOptions, () => {
		const root = mkdtempSync(join(tmpdir(), "Bark (Beta) [1]-"))
		const { app, dir, pid } = appWithStandIn(root)
		const reopened = reopen(app)
		try {
			const update = join(root, "Updates", "1", "Bark.app")
			mkdirSync(update, { recursive: true })
			writeFileSync(join(update, "version"), "new")
			const { status } = install(quitting(), update, app, { dir, pid })
			expect(status).toBe(1)
			expect(readFileSync(join(app, "version"), "utf8")).toBe("old")
			expect(existsSync(dir)).toBe(false)
			expect(goneSoon(pid)).toBe(true)
		} finally {
			reopened.stdin.end()
			rmSync(root, { recursive: true, force: true })
		}
	})

	it("leaves the app as it is when Bark was opened again from it", reopenOptions, () => {
		const root = mkdtempSync(join(tmpdir(), "bark-update-"))
		const app = join(root, "Applications", "Bark.app")
		const reopened = reopen(app)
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
			reopened.stdin.end()
			rmSync(root, { recursive: true, force: true })
		}
	})
})
