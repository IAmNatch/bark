import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Effect, Exit, Fiber, Layer } from "effect"
import { expect, it, onTestFinished, vi } from "vitest"
import { linkInbox } from "../links.ts"
import { RuneHandoff } from "./Handoff.ts"
import { RunePlatform } from "./Platform.ts"
import { ProfileLock } from "./profile.ts"

/** A profile another Bark has until `quit`, a restart's folder, and the lock a Bark opened now takes. */
const profileInUse = (opened: boolean) => {
	const root = mkdtempSync(join(tmpdir(), "bark-lock-"))
	onTestFinished(() => rmSync(root, { recursive: true, force: true }))
	const handoff = mkdtempSync(join(tmpdir(), "bark-handoff-"))
	onTestFinished(() => rmSync(handoff, { recursive: true, force: true }))
	if (opened) writeFileSync(join(handoff, "opening"), "")
	vi.stubEnv("BARK_PROFILE_DIR", undefined)
	onTestFinished(() => void vi.unstubAllEnvs())
	const other = new DatabaseSync(join(root, "rune-lock.sqlite"))
	other.exec("BEGIN EXCLUSIVE")
	const platform = Layer.succeed(RunePlatform, {
		binary: "",
		incoming: linkInbox(),
		capabilities: {
			holdsQuit: true,
			sidebarClock: true,
			nativeChrome: true,
			translucency: "Live",
			supportsSight: true,
		},
		profile: { directory: root },
		handoff,
		desktop: () => {
			throw new Error("No desktop needed")
		},
	})
	return {
		root,
		handoff,
		quit: () => other.close(),
		layer: ProfileLock.layer(false).pipe(Layer.provideMerge(RuneHandoff.layer), Layer.provide(platform)),
	}
}

it("fails at once on a profile another Bark has", async () => {
	const { layer, quit } = profileInUse(false)
	const exit = await Effect.runPromiseExit(ProfileLock.pipe(Effect.provide(layer)))
	quit()
	expect(Exit.isFailure(exit)).toBe(true)
})

it("starts an update's new Bark while the old one still has the profile, and takes it over", async () => {
	const { layer, quit, root } = profileInUse(true)
	await Effect.runPromise(
		Effect.gen(function* () {
			const { directory, ready } = yield* ProfileLock
			expect(directory).toBe(root)
			const taken = yield* Effect.forkChild(ready)
			yield* Effect.sleep("50 millis")
			expect(taken.pollUnsafe()).toBeUndefined()
			quit()
			expect(yield* Fiber.join(taken)).toBe(true)
			const third = new DatabaseSync(join(root, "rune-lock.sqlite"))
			expect(() => third.exec("BEGIN EXCLUSIVE")).toThrow()
			third.close()
		}).pipe(Effect.provide(layer)),
	)
})

it("leaves the profile to the old Bark when the restart is called off", async () => {
	const { layer, quit, handoff } = profileInUse(true)
	const ours = await Effect.runPromise(
		Effect.gen(function* () {
			const { ready } = yield* ProfileLock
			rmSync(handoff, { recursive: true })
			return yield* ready
		}).pipe(Effect.provide(layer)),
	)
	quit()
	expect(ours).toBe(false)
	expect(existsSync(handoff)).toBe(false)
})
