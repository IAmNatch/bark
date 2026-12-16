import { appDirectory } from "../../app-directory.ts"
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { join, sep } from "node:path"

const helper = join(appDirectory, "bark-security-key").replace(`app.asar${sep}`, `app.asar.unpacked${sep}`)
export const securityKeysAvailable = process.platform === "darwin" && existsSync(helper)

const prompt = (origin: string, request: string, signal: AbortSignal) =>
	new Promise<string>((resolve) => {
		const child = execFile(helper, { signal, timeout: 120000, encoding: "utf8" }, (error, stdout) =>
			resolve(error ? "null" : stdout.trim()),
		)
		child.stdin?.on("error", () => resolve("null"))
		child.stdin?.end(JSON.stringify({ origin, request }))
	})

/**
 * The security key, which one native key reader may claim at a time. One is made for the app and shared by
 * every page's reader, whichever engine's page it is.
 */
export interface SecurityKeyDevice {
	active: AbortController | undefined
}

export const securityKeyDevice = (): SecurityKeyDevice => ({ active: undefined })

/** One per page. Adapters supply a verified top-level origin and cancel on document teardown. */
export const securityKeys = (device: SecurityKeyDevice, run = prompt) => {
	let current: AbortController | undefined
	const cancel = () => {
		current?.abort()
		if (device.active === current) device.active = undefined
		current = undefined
	}
	return {
		cancel,
		// BOUNDARY: The native helper's serde decoder validates the page request and RP before prompting.
		request: async (origin: string, request: unknown) => {
			if (request === "") {
				cancel()
				return "null"
			}
			if (
				device.active ||
				typeof request !== "string" ||
				request.length > 256 * 1024 ||
				!origin.startsWith("https://") ||
				!URL.canParse(origin) ||
				new URL(origin).origin !== origin
			)
				return "null"
			const controller = new AbortController()
			current = device.active = controller
			try {
				const result = await run(origin, request, controller.signal)
				return controller.signal.aborted ? "null" : result
			} catch {
				return "null"
			} finally {
				if (current === controller) cancel()
			}
		},
	}
}
