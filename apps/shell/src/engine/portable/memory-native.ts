/**
 * The native process's one line over memory engines, as the Rune host has it (`nativeLine`): the host's
 * windows and UI speak on its untagged lines, and each engine's pages on lines that carry the engine's
 * tag. Every command and request crosses as the JSON line the native process reads, and every event and
 * answer comes back as the line it writes, so a test meets the routing, the tags and the one table of
 * serials that the Rune host does, with every engine's serials and downloads counting from the same numbers.
 */
import { engineTag } from "@bark/engine"
import { Effect } from "effect"
import type { memoryEngine } from "./memory.ts"
import { type NativeEngine, nativeLine } from "./native.ts"
import type { Command, Event, Transport } from "./transport.ts"

type MemoryEngine = ReturnType<typeof memoryEngine>

/**
 * What crosses the line as a request, answered under the serial it carries; everything else is a command,
 * as is any of these sent without a serial.
 */
const REQUESTS = new Set(["script", "clear", "cookies", "setCookies", "capture", "captureTop", "agent"])

/**
 * What an engine says that is about no page of its, though it may carry a number: its downloads, questions
 * and cookie changes (WebKit's `engineLine` tags `CookiesChanged` as its own, `Pages.swift`).
 */
const ENGINE_EVENTS: ReadonlySet<Event["_tag"]> = new Set([
	"CookiesChanged",
	"Download",
	"DownloadProgress",
	"DownloadDone",
	"SignIn",
	"Certificate",
	"External",
	"Permission",
	"MenuItem",
])

/**
 * The line over `host`, which draws the windows and the UI, and each of `engines`, which draws that
 * engine's pages. An engine's memory may be the host's too, as one native process draws both: what it
 * says of its pages and its downloads is then the engine's, and the rest the host's. `close` stops
 * listening to them all, for a test that checks nothing listens after it.
 */
export const memoryNative = (
	host: MemoryEngine,
	engines: ReadonlyArray<{ readonly engine: NativeEngine; readonly pages: MemoryEngine }>,
) => {
	const byTag = new Map<string, MemoryEngine>(
		engines.map((each) => [engineTag(each.engine.name), each.pages]),
	)
	/** The pages each engine was asked to make, by the memory that drew them. */
	const pagesOf = new Map(engines.map(({ pages }) => [pages, new Set<number>()] as const))
	let receive: (line: string) => void = () => {}
	const write = (line: string) => {
		// SAFETY: the shell writes every command and request as a JSON object (`nativeLine`).
		const written = JSON.parse(line) as Record<string, unknown>
		const { engine: tag, root: _root, ...command } = written
		const pages = typeof tag === "string" ? byTag.get(tag) : undefined
		if (tag !== undefined && pages === undefined) throw new Error("No engine is tagged " + String(tag))
		const target = pages ?? host
		const named = pages === undefined ? {} : { engine: tag }
		// Letting go of a driven page is an agent's command, with no answer (`watch` in `transport.ts`).
		if (!REQUESTS.has(String(command.op)) || command.serial === undefined) {
			if (pages !== undefined && command.op === "create" && typeof command.id === "number")
				pagesOf.get(pages)?.add(command.id)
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
	const line = nativeLine(write, () => {})
	receive = line.receive
	/** Whether what `memory` says is its engine's (`tag`), or the host's that shares the memory. */
	const say = (memory: MemoryEngine, tag: string | undefined) => (event: Event) => {
		const engineSays =
			memory !== host || pagesOf.get(memory)?.has(event.id) || ENGINE_EVENTS.has(event._tag)
		receive(JSON.stringify(tag !== undefined && engineSays ? { ...event, engine: tag } : event))
	}
	const shared = engines.find(({ pages }) => pages === host)
	const stops = [
		host.transport.listen(say(host, shared && engineTag(shared.engine.name))),
		...engines
			.filter(({ pages }) => pages !== host)
			.map(({ engine, pages }) => pages.transport.listen(say(pages, engineTag(engine.name)))),
	]
	return {
		...line,
		close: () => {
			for (const stop of stops) stop()
		},
	}
}
