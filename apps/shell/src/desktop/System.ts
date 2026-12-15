import { Context, Effect, FiberSet, Layer, Option, Schema } from "effect"
import { execFile, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { RequestFailed } from "../engine/portable/transport.ts"

type Command = Readonly<Record<string, unknown>>
type Request = (command: Command) => Effect.Effect<unknown, RequestFailed>
const decode = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown))

/** The helpers read one JSON value on stdin. Paths, dialog text and secrets never enter the command line. */
export const helper = (platform: "linux" | "win32", directory: string) => {
	const [file, ...args] =
		platform === "linux"
			? (["/usr/bin/python3", "-I", join(directory, "desktop.py")] as const)
			: ([
					join(
						process.env.SystemRoot ?? "C:\\Windows",
						"System32",
						"WindowsPowerShell",
						"v1.0",
						"powershell.exe",
					),
					"-NoLogo",
					"-NoProfile",
					"-NonInteractive",
					"-STA",
					"-Command",
					readFileSync(join(directory, "desktop.ps1"), "utf8"),
				] as const)
	const request: Request = (command) =>
		Effect.callback((resume) => {
			const fail = () =>
				resume(Effect.fail(new RequestFailed({ cause: "Desktop helper failed for " + command.op })))
			const child = execFile(
				file,
				args,
				{ windowsHide: true, encoding: "utf8", maxBuffer: 2 * 1024 * 1024 },
				(error, stdout) => {
					if (error) return fail()
					try {
						resume(Effect.succeed(decode(stdout)))
					} catch {
						fail()
					}
				},
			)
			child.stdin?.on("error", fail)
			child.stdin?.end(JSON.stringify(command))
			return Effect.sync(() => {
				child.kill()
			})
		})
	const alert = (text: string) => {
		const result = spawnSync(file, args, { input: text, encoding: "utf8", windowsHide: true })
		if (result.status !== 0) return undefined
		return Schema.decodeOption(Schema.fromJsonString(Schema.Struct({ button: Schema.Int })))(
			result.stdout,
		).pipe(
			Option.map(({ button }) => String(button)),
			Option.getOrUndefined,
		)
	}
	return { request, alert }
}

export class System extends Context.Service<
	System,
	ReturnType<typeof helper> & { readonly send: (command: Command) => void }
>()("bark/desktop/System") {
	static layer = (platform: "linux" | "win32", directory: string) =>
		Layer.effect(
			System,
			Effect.gen(function* () {
				const tools = helper(platform, directory)
				const fork = yield* FiberSet.makeRuntime()
				return System.of({
					...tools,
					send: (command) => {
						// Interrupting the pending request already terminates its dialog process.
						if (command.op === "dismiss") return
						fork(
							tools
								.request(command)
								.pipe(
									Effect.catch(() =>
										Effect.logWarning("Desktop operation failed", command.op),
									),
								),
						)
					},
				})
			}),
		)
}
