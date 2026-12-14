/**
 * The native process's one line over memory engines, as the Rune host has it (`nativeTransport`): the host
 * engine's pages speak on its untagged lines, and the pages of the engine beside it on lines that name it.
 * Every command and request crosses as the JSON line the native process reads, and every event and answer
 * comes back as the line it writes, so a test meets the routing, the tags and the one table of serials
 * that the Rune host does, with both engines' ids, serials and downloads counting from the same numbers.
 */
import { Effect } from "effect"
import type { memoryEngine } from "./memory.ts"
import { type NativeEngine, nativeTransport, type TaggedEngine } from "./native.ts"
import type { Command, Transport } from "./transport.ts"

type MemoryEngine = ReturnType<typeof memoryEngine>

/** What crosses the line as a request, answered under its serial; everything else is a command. */
const REQUESTS = new Set(["script", "clear", "cookies", "setCookies", "capture", "captureTop", "agent"])

/**
 * `host`'s pages on the line's untagged lines, as `engine`, and `besidePages` on the lines of `beside`.
 * `close` stops listening to both, for a test that checks nothing listens after it.
 */
export const memoryNative = (
	engine: NativeEngine,
	host: MemoryEngine,
	beside: TaggedEngine,
	besidePages: MemoryEngine,
) => {
	let receive: (line: string) => void = () => {}
	const write = (line: string) => {
		// SAFETY: the shell writes every command and request as a JSON object (`nativeTransport`).
		const written = JSON.parse(line) as Record<string, unknown>
		const { engine: tag, root: _root, ...command } = written
		const besides = tag === beside.tag
		const target = besides ? besidePages : host
		const named = besides ? { engine: beside.tag } : {}
		if (!REQUESTS.has(String(command.op))) {
			// SAFETY: a command the shell wrote, less the tag and folder the native side reads first.
			return target.transport.send(command as unknown as Command)
		}
		const { serial, ...request } = command
		// SAFETY: a request the shell wrote, less its serial, which the answer names.
		const asked = request as unknown as Parameters<Transport["request"]>[0]
		Effect.runFork(
			target.transport.request(asked).pipe(
				Effect.match({
					onSuccess: (value) =>
						receive(JSON.stringify({ _tag: "Result", id: serial, value, ...named })),
					onFailure: (failed) =>
						receive(
							JSON.stringify({
								_tag: "Result",
								id: serial,
								value: null,
								error: String(failed.cause),
								...named,
							}),
						),
				}),
			),
		)
	}
	const connection = nativeTransport(engine, write, () => {}, beside)
	receive = connection.receive
	const stops = [
		host.transport.listen((event) => receive(JSON.stringify(event))),
		besidePages.transport.listen((event) => receive(JSON.stringify({ ...event, engine: beside.tag }))),
	]
	return {
		...connection,
		close: () => {
			for (const stop of stops) stop()
		},
	}
}
