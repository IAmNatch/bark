import { Desktop } from "@bark/engine/desktop"
import { WindowHost } from "@bark/engine"
import { Effect, Layer, Option } from "effect"
import { describe, expect, it } from "vitest"
import { nativeLayers } from "../engine/portable/platform.ts"
import { nativeLine } from "../engine/portable/native.ts"
import { RunePlatform } from "../rune/Platform.ts"
import type { NativeBridgeDefinition } from "../rune/NativeBridge.ts"
import { makeDesktopPlatform } from "./platform.ts"
import { System } from "./System.ts"

const mockBridge = (
	onAsk: (req: Readonly<Record<string, unknown>>) => string | null,
): NativeBridgeDefinition =>
	// SAFETY: only `ask` is exercised by desktopPlatform.desktop() and desktopPlatform.picture().
	({
		ask: (req: Readonly<Record<string, unknown>>) => Effect.succeed(onAsk(req)),
	}) as unknown as NativeBridgeDefinition

describe("makeDesktopPlatform", () => {
	it("exposes accurate desktop capabilities, routes media ops to native bridge, and skips System in smoke mode", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const systemCalls: Array<string> = []
				const bridgeCalls: Array<string> = []
				const alerts: Array<string> = []
				const systemLayer = Layer.succeed(System, {
					request: (command) =>
						Effect.sync(() => {
							systemCalls.push(String(command.op))
							if (command.op === "readClipboard") return "https://bark.example"
							if (command.op === "isDefaultBrowser") return true
							return null
						}),
					send: (command) => {
						systemCalls.push("send:" + String(command.op))
					},
					alert: (text) => {
						alerts.push(text)
						return "0"
					},
				})
				const platformLayer = makeDesktopPlatform({
					platform: "linux",
					binary: "/opt/bark/bark-rune",
					profileDirectory: "/tmp/bark-profile",
					packaged: { version: "1.2.3", resourcesPath: "/opt/bark" },
				}).pipe(Layer.provide(systemLayer))

				const platform = yield* RunePlatform.pipe(Effect.provide(platformLayer))
				expect(platform.capabilities).toEqual({
					holdsQuit: true,
					sidebarClock: false,
					nativeChrome: false,
					translucency: "Unsupported",
					supportsSight: false,
				})
				expect(platform.profile.directory).toBe("/tmp/bark-profile")

				// Alert serializes typed MessageBox cleanly.
				expect(
					platform.alert?.({
						kind: "Warning",
						message: "Failed",
						detail: "Boom",
						buttons: ["Quit"],
					}),
				).toBe("0")
				expect(JSON.parse(alerts[0]!)).toMatchObject({
					kind: "Warning",
					message: "Failed",
					detail: "Boom",
					buttons: ["Quit"],
				})

				const bridge = mockBridge((req) => {
					bridgeCalls.push(String(req.op))
					if (req.op === "pixels") return Buffer.alloc(16, 5).toString("base64")
					return null
				})

				// Non-smoke mode: packaged metadata, readText, in-process memory, and split media/system routing.
				const line = nativeLine(
					() => {},
					() => {},
				)
				const layers = nativeLayers({
					chrome: {
						...line.chromeEvents,
						translucency: platform.capabilities.translucency,
						supportsSight: platform.capabilities.supportsSight,
						send: () => {},
						quit: line.quit,
					},
					host: { root: "/tmp/bark-profile", persistent: false, idStep: 1 },
					engines: [
						{
							name: "Chromium",
							transport: line.pages(
								{ name: "Chromium", isolatedWorlds: false },
								"/tmp/bark-profile",
							).transport,
						},
					],
					desktop: {
						...(platform.packaged && { packaged: platform.packaged }),
						...platform.desktop(bridge, () => true, false),
					},
				})
				yield* Effect.gen(function* () {
					const desktop = yield* Desktop
					const windows = yield* WindowHost
					expect(desktop.isPackaged).toBe(true)
					expect(desktop.version).toBe("1.2.3")
					expect(desktop.resourcesPath).toBe("/opt/bark")
					expect(desktop.unsupported).not.toContain("ReadClipboard")
					expect(yield* desktop.readText).toEqual(Option.some("https://bark.example"))
					expect(Option.isSome(yield* desktop.pixels(new Uint8Array([1, 2, 3]), 2))).toBe(true)
					expect(desktop.memory?.()?.total).toBeGreaterThan(0)
					expect(bridgeCalls).toEqual(["pixels"])
					// Neither pixels nor memory touched the Python/PowerShell System helper.
					expect(systemCalls).toEqual(["readClipboard"])

					const win = windows.createWindow({
						role: "main",
						size: { width: 800, height: 600 },
						minimumSize: { width: 400, height: 300 },
						buttons: { x: 0, y: 0 },
					})
					expect(win.translucency()).toBe("Unsupported")
					expect(Option.isNone(win.sight)).toBe(true)
				}).pipe(Effect.scoped, Effect.provide(layers))

				// Smoke / headless mode keeps stand-ins and never invokes System.
				systemCalls.length = 0
				const smokeDesktop = platform.desktop(bridge, () => true, true)
				expect(smokeDesktop.ask).toBeUndefined()
				expect(smokeDesktop.readText).toBeUndefined()
				expect(yield* smokeDesktop.isDefaultBrowser!).toBe(false)
				yield* smokeDesktop.makeDefaultBrowser!
				expect(systemCalls).toEqual([])
			}),
		))
})
