import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { Deferred, Effect } from "effect"
import type { ProcessExit } from "../process.ts"
import { nativeLine } from "./native.ts"
/** How many of the child's last lines on stderr are kept, to say what it was doing when it went. */
const KEPT_STDERR = 20

/**
 * One local child, one ordered command pipe (`nativeLine`), with the pages of every engine the platform
 * has on it. Request ids are separate from page identities. The child is the scope's: as the scope closes
 * its stdin ends, which the native run loop exits on, the scope waits for it to go, and its readers close.
 * `env` is what it has besides this process's environment.
 */
export const nativeProcess = (
	executable: string,
	assets: string,
	handleLine?: (line: string) => boolean,
	env?: Readonly<Record<string, string>>,
) =>
	Effect.gen(function* () {
		const gone = yield* Deferred.make<ProcessExit>()
		// Let the parent handle terminal signals and close stdin. The native run loop exits on EOF.
		const child = yield* Effect.acquireRelease(
			Effect.sync(() =>
				spawn(executable, [assets], {
					detached: process.platform !== "win32",
					windowsHide: true,
					stdio: ["pipe", "pipe", "pipe"],
					...(env && { env: { ...process.env, ...env } }),
				}),
			),
			(child) =>
				Effect.andThen(
					Effect.sync(() => child.stdin.end()),
					Deferred.await(gone),
				),
		)
		const lines = (input: NodeJS.ReadableStream) =>
			Effect.acquireRelease(
				Effect.sync(() => createInterface({ input })),
				(reader) => Effect.sync(() => reader.close()),
			)
		// What the child says on stderr still reaches the terminal, and its last lines are kept.
		const said: string[] = []
		child.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk))
		;(yield* lines(child.stderr)).on("line", (line) => {
			said.push(line)
			if (said.length > KEPT_STDERR) said.shift()
		})
		const write = (line: string) => {
			if (child.stdin.writable) child.stdin.write(line + "\n")
		}
		const line = nativeLine(write, () => child.stdin.end())
		child.stdin.on("error", line.quit)
		;(yield* lines(child.stdout)).on("line", (text) => {
			if (!handleLine?.(text)) line.receive(text)
		})
		const went = (exit: ProcessExit) => {
			line.quit()
			Deferred.doneUnsafe(gone, Effect.succeed(exit))
		}
		child.once("exit", (code, signal) => went({ code, signal, stderr: [...said] }))
		child.once("error", (error) => {
			console.error(error)
			went({ code: 1, signal: null, stderr: [...said, String(error)] })
		})
		return { ...line, exit: Deferred.await(gone), write }
	})
