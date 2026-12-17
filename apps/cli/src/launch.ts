/**
 * `bark launch`: starts Bark and waits until its control socket is up. The `bark` an installed Bark carries
 * (`Bark.app/Contents/Resources/bark`) starts that app.
 */
import { ControlError } from "@bark/control"
import { AGENT_CHOICE_FILE, agentControlOn, discoveryFile } from "@bark/control/paths"
import { Effect, FileSystem, Option, Schedule } from "effect"
import { spawn } from "node:child_process"
import { basename, join } from "node:path"
import { discover, TURN_ON_HINT, withBark } from "./client.ts"

const STARTUP_TIMEOUT_MS = 30_000
const STARTUP_CHECK_MS = 250

export type WindowMode = "normal" | "background" | "hidden"

const unavailable = (message: string) => new ControlError({ reason: "NotAvailable", message })

/** Whether a Bark already answers in `profile`. */
const running = (profile: string) =>
	withBark(profile, (client) => client("state", {})).pipe(
		Effect.as(true),
		Effect.orElseSucceed(() => false),
	)

/** How to start Bark: a program and its arguments. */
interface Starter {
	readonly program: string
	readonly args: ReadonlyArray<string>
}

const starterOf = (program: string, args: ReadonlyArray<string> = []): Starter => ({ program, args })

/** Bark in an app bundle, an install directory, or an executable path directly. */
const fromApp = (app: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const exists = (path: string) => fs.exists(path).pipe(Effect.orElseSucceed(() => false))
		const info = yield* fs.stat(app).pipe(Effect.option)
		if (Option.isSome(info) && info.value.type === "File") return starterOf(app)
		// macOS .app bundle: a renamed copy (`Bark 2.app`) keeps the executable it was built with.
		const candidates = [
			join(app, "Contents", "MacOS", basename(app, ".app")),
			join(app, "Contents", "MacOS", "Bark"),
			// Windows and Linux packaged install directories.
			join(app, "Bark.exe"),
			join(app, "bark"),
			join(app, "Bark"),
		]
		for (const program of candidates) if (yield* exists(program)) return starterOf(program)
		return null
	})

/**
 * The app bundle or install directory `executable` is inside, when it is the `bark` a packaged Bark
 * carries (`Contents/Resources/bark` on macOS, `resources/bark(.exe)` on Windows/Linux), or `null`.
 */
export const bundleOf = (executable: string): string | null =>
	/^(.+\.app)\/Contents\/Resources\/bark$/.exec(executable)?.[1] ??
	/^(.+)[/\\]resources[/\\]bark(?:\.exe)?$/i.exec(executable)?.[1] ??
	null

/** The Bark this `bark` came with: `/usr/local/bin/bark` is a link to it, so the link is followed. */
const fromOwnBundle = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const executable = yield* fs.realPath(process.execPath).pipe(Effect.option)
	const app = Option.isSome(executable) ? bundleOf(executable.value) : null
	return app === null ? null : yield* fromApp(app)
})

/**
 * Where Bark is: the app `--app` or `BARK_APP` names, else the app this `bark` came with, else the app in
 * /Applications.
 */
const findBark = (app: Option.Option<string>) =>
	Effect.gen(function* () {
		const named = Option.getOrUndefined(app) ?? process.env.BARK_APP
		if (named !== undefined) return yield* fromApp(named)
		const defaultPaths =
			process.platform === "darwin"
				? ["/Applications/Bark.app"]
				: process.platform === "win32"
					? [
							...(process.env.LOCALAPPDATA
								? [join(process.env.LOCALAPPDATA, "Programs", "Bark")]
								: []),
							...(process.env.ProgramFiles ? [join(process.env.ProgramFiles, "Bark")] : []),
						]
					: ["/opt/Bark", "/usr/bin/bark"]
		const own = yield* fromOwnBundle
		if (own !== null) return own
		for (const path of defaultPaths) {
			const found = yield* fromApp(path)
			if (found !== null) return found
		}
		return null
	})

export const launch = (
	profile: Option.Option<string>,
	resolved: string,
	windowMode: WindowMode,
	app: Option.Option<string>,
) =>
	Effect.gen(function* () {
		if (yield* running(resolved)) return `Bark is already running in ${resolved}`
		const starter = yield* findBark(app)
		if (starter === null)
			return yield* unavailable("Pass --app /path/to/Bark.app to start a Bark with agent control.")
		const fs = yield* FileSystem.FileSystem
		yield* fs.remove(discoveryFile(resolved), { force: true }).pipe(Effect.ignore)
		// With agent control off Bark opens no socket to wait for. It opens in front, where the user can
		// turn agent control on, whatever window was asked for.
		const choice = yield* fs
			.readFileString(join(resolved, AGENT_CHOICE_FILE))
			.pipe(Effect.orElseSucceed(() => undefined))
		const controlOn = process.env.BARK_CONTROL === "1" || agentControlOn(choice)
		const env: NodeJS.ProcessEnv = {
			...process.env,
			BARK_WINDOW: windowMode === "normal" || !controlOn ? "" : windowMode,
		}
		if (Option.isSome(profile)) env.BARK_PROFILE_DIR = profile.value
		// Node's own spawn, not Effect's: Bark must outlive this command, and a scoped Effect child
		// process is killed when its scope closes.
		const child = spawn(starter.program, [...starter.args], {
			detached: true,
			stdio: "ignore",
			env,
		})
		child.unref()
		if (!controlOn)
			return yield* unavailable(
				`Bark started in ${resolved}, but agent control is off. ${TURN_ON_HINT}, then try again.`,
			)
		// Bark says nothing as it starts: its control socket is looked for every `STARTUP_CHECK_MS`.
		const up = discover(resolved).pipe(
			Effect.andThen(running(resolved)),
			Effect.orElseSucceed(() => false),
		)
		const started = yield* up.pipe(
			Effect.repeat({ schedule: Schedule.spaced(STARTUP_CHECK_MS), until: (ready) => ready }),
			Effect.timeoutOption(STARTUP_TIMEOUT_MS),
		)
		if (Option.isSome(started)) return `Bark is running in ${resolved} (pid ${child.pid ?? "?"})`
		return yield* unavailable(
			`Bark did not open its control socket within ${STARTUP_TIMEOUT_MS / 1000}s. ${TURN_ON_HINT} if it is off.`,
		)
	})
