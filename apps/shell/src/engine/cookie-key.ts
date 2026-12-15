/**
 * The key Bark's cookie stores are encrypted with (`CookieKey`), from the login keychain: an item of
 * Bark's own, "Bark Cookie Store", that Bark makes the first time with 32 random bytes.
 *
 * Not Chromium's "Bark Chromium Safe Storage": that item is made by Bark's Chromium, so only Chromium
 * reads it without macOS asking, and the shell reads the keychain through `security`, which macOS would
 * ask about at every launch (and again after each update of an unsigned build). An item `security` made
 * is read by `security` without a question, and the store does not depend on CEF's keychain. The key
 * keeps cookies unreadable in the profile's folder (a backup, a copied folder); like Chromium's own, it
 * does not keep them from other programs the person runs.
 *
 * The key is written through `security`'s interactive mode, on its standard input, so it is never on a
 * command line another process could read.
 */
import { Effect, Layer, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { randomBytes } from "node:crypto"
import { CookieKey, CookieKeyFailed } from "./cookie-store.ts"

const ITEM = ["-s", "Bark Cookie Store", "-a", "Bark"] as const

/** The key as the item keeps it: 64 hexadecimal digits. */
const keyOf = (text: string) => (/^[0-9a-f]{64}$/.test(text) ? Buffer.from(text, "hex") : undefined)

export const keychainCookieKey = Layer.effect(
	CookieKey,
	Effect.gen(function* () {
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		/** `security` with `args`, and what it is given on its standard input: what it printed, and whether it succeeded. */
		const security = (args: ReadonlyArray<string>, input?: string) =>
			Effect.gen(function* () {
				const run = yield* spawner.spawn(
					ChildProcess.make("/usr/bin/security", [...args], {
						...(input !== undefined && { stdin: Stream.make(new TextEncoder().encode(input)) }),
					}),
				)
				const [output, exitCode] = yield* Effect.all(
					[Stream.mkString(Stream.decodeText(run.stdout)), run.exitCode],
					{ concurrency: "unbounded" },
				)
				return { output: output.trim(), ok: Number(exitCode) === 0 }
			}).pipe(Effect.scoped)
		const read = Effect.gen(function* () {
			const found = yield* security(["find-generic-password", "-w", ...ITEM])
			const key = found.ok ? keyOf(found.output) : undefined
			if (key !== undefined) return key
			if (found.ok) return yield* new CookieKeyFailed({ cause: "The keychain item holds no key" })
			// None yet: Bark makes it.
			const made = randomBytes(32)
			const added = yield* security(
				["-i"],
				`add-generic-password ${ITEM.map((each) => `"${each}"`).join(" ")} -w ${made.toString("hex")}\n`,
			)
			if (!added.ok) return yield* new CookieKeyFailed({ cause: "The keychain did not keep the key" })
			// Read back, so a key the keychain did not keep is never used.
			const back = yield* security(["find-generic-password", "-w", ...ITEM])
			const kept = back.ok ? keyOf(back.output) : undefined
			if (kept === undefined)
				return yield* new CookieKeyFailed({ cause: "The keychain did not keep the key" })
			return kept
		}).pipe(
			Effect.catchTag("PlatformError", (cause) => Effect.fail(new CookieKeyFailed({ cause }))),
			Effect.withSpan("CookieKey.keychain"),
		)
		return CookieKey.of({ key: yield* Effect.cached(read) })
	}),
).pipe(Layer.provide(NodeServices.layer))
