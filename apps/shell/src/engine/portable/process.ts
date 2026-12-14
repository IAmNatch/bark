import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { Deferred, Effect } from "effect"
import type { ProcessExit } from "../process.ts"
import { nativeTransport, type NativeEngine, type TaggedEngine } from "./native.ts"
/** How many of the child's last lines on stderr are kept, to say what it was doing when it went. */
const KEPT_STDERR = 20

/**
 * One local child, one ordered command pipe. Request ids are separate from page identities. The child is
 * the scope's: as the scope closes its stdin ends, which the native run loop exits on, the scope waits
 * for it to go, and its readers close.
 */
export const nativeProcess = (
	engine: NativeEngine,
	executable: string,
	assets: string,
	handleLine?: (line: string) => boolean,
	/** Another engine's pages on the same process, told apart by their tag (`nativeTransport`). */
	beside?: TaggedEngine,
) =>
	Effect.gen(function* () {
		const gone = yield* Deferred.make<ProcessExit>()
		// Let the parent handle terminal signals and close stdin. The native run loop exits on EOF.
		const child = yield* Effect.acquireRelease(
			Effect.sync(() =>
				spawn(executable, [assets], { detached: true, stdio: ["pipe", "pipe", "pipe"] }),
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
		const {
			transport,
			receive,
			chromeEvents,
			ask,
			beside: besideLine,
		} = nativeTransport(engine, write, () => child.stdin.end(), beside)
		child.stdin.on("error", transport.quit)
		;(yield* lines(child.stdout)).on("line", (line) => {
			if (!handleLine?.(line)) receive(line)
		})
		const went = (exit: ProcessExit) => {
			transport.quit()
			Deferred.doneUnsafe(gone, Effect.succeed(exit))
		}
		child.once("exit", (code, signal) => went({ code, signal, stderr: [...said] }))
		child.once("error", (error) => {
			console.error(error)
			went({ code: 1, signal: null, stderr: [...said, String(error)] })
		})
		return { transport, exit: Deferred.await(gone), write, chromeEvents, ask, beside: besideLine }
	})
