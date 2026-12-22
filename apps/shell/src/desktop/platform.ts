import { appDirectory } from "../app-directory.ts"
import { join, resolve } from "node:path"
import { existsSync } from "node:fs"
import { webAddress } from "../web-address.ts"
import { Effect, Layer, Option, Schema } from "effect"
import { sealedCookieKey } from "../engine/cookie-key.ts"
import { homedir } from "node:os"
import { linkInbox } from "../links.ts"
import { revealLabel } from "../download-files.ts"
import { alertOf, nativeDesktop, nativeSync, pictureReply } from "../rune/Desktop.ts"
import { receiveLinks } from "./activation.ts"
import { RunePlatform } from "../rune/Platform.ts"
import { desktopHost } from "./host.ts"
import { desktopMemorySampler } from "./memory.ts"
import { desktopProfile } from "./profile.ts"
import { System } from "./System.ts"
import { pictureBytes } from "./Pictures.ts"

const decodeText = Schema.decodeUnknownEffect(Schema.String)

export interface DesktopPlatformOptions {
	readonly platform: "linux" | "win32"
	readonly binary: string
	readonly profileDirectory: string
	readonly packaged?: { readonly version: string; readonly resourcesPath: string }
}

/**
 * Builds `RunePlatform` for Windows and Linux over `System` (OS helper) and the native Rune binary.
 * Exported as a factory so tests can exercise both platforms and smoke/packaged modes headlessly.
 */
export const makeDesktopPlatform = ({
	platform,
	binary,
	profileDirectory,
	packaged,
}: DesktopPlatformOptions) =>
	Layer.effect(
		RunePlatform,
		Effect.gen(function* () {
			const system = yield* System
			const isDefaultBrowser = system.request({ op: "isDefaultBrowser" }).pipe(
				Effect.map((value) => value === true),
				Effect.orElseSucceed(() => false),
				Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.succeed(false) }),
			)
			const incoming = linkInbox()
			return RunePlatform.of({
				...(packaged && { packaged }),
				binary,
				incoming,
				capabilities: {
					holdsQuit: true,
					sidebarClock: false,
					nativeChrome: false,
					translucency: "Unsupported",
					supportsSight: false,
				},
				profile: {
					directory: profileDirectory,
					receiveLinks: (root) =>
						receiveLinks(root, (text) => {
							const url = webAddress(text)
							if (!url) return false
							incoming.deliver(url.href)
							return true
						}),
				},
				alert: (box) => system.alert(JSON.stringify(alertOf(box, null))),
				security: {
					sync: () => nativeSync(system.request),
					// Sealed for this user by DPAPI on Windows and the Secret Service on Linux, as Bark Sync's secrets are.
					cookieKey: (root) =>
						sealedCookieKey(join(root, "cookie-store.key"), {
							protect: (value) =>
								system.request({ op: "syncProtect", value }).pipe(Effect.flatMap(decodeText)),
							unlock: (value) =>
								system.request({ op: "syncUnlock", value }).pipe(Effect.flatMap(decodeText)),
						}),
				},
				picture: (ask, url, side) =>
					pictureReply(
						pictureBytes(url).pipe(
							Effect.flatMap((value) => ask({ op: "picture", id: 0, value, size: side })),
						),
					),
				desktop: ({ ask }, _attached, smoke) => ({
					// A smoke or headless run asks no one anything: it keeps the stand-ins.
					...(!smoke && nativeDesktop(system.send, system.request, system.alert, ask)),
					// Sample memory in-process instead of spawning PowerShell/Python every 10 seconds.
					...(!smoke && desktopMemorySampler(platform)),
					...(!smoke && {
						readText: system.request({ op: "readClipboard" }).pipe(
							Effect.map((text) =>
								typeof text === "string" ? Option.some(text) : Option.none(),
							),
							Effect.orElseSucceed(() => Option.none<string>()),
						),
					}),
					platform,
					revealLabel: revealLabel(platform),
					drawsWindowButtons: false,
					drawsCaption: platform === "win32",
					nativeToasts: false,
					// Nothing cuts the native pages here yet, so the hidden sidebar stays hidden (`floatsSidebar`).
					floatsSidebar: false,
					isDefaultBrowser: smoke ? Effect.succeed(false) : isDefaultBrowser,
					makeDefaultBrowser: smoke
						? Effect.void
						: system.request({ op: "makeDefaultBrowser" }).pipe(
								Effect.andThen(isDefaultBrowser),
								Effect.asVoid,
								Effect.orElseSucceed(() => undefined),
							),
					defaultBrowserRoute: platform === "win32" ? "Settings" : "Direct",
				}),
			})
		}),
	)

export const desktopApplication = () => {
	const { binary, platform } = desktopHost()
	const installed = existsSync(resolve(appDirectory, "installed"))
	const profileDirectory = desktopProfile(platform, homedir(), process.env, installed)
	const packaged = installed
		? { version: process.env.BARK_VERSION ?? "dev", resourcesPath: appDirectory }
		: undefined
	return {
		profile: profileDirectory,
		platform: makeDesktopPlatform({
			platform,
			binary,
			profileDirectory,
			...(packaged && { packaged }),
		}).pipe(Layer.provide(System.layer(platform, appDirectory))),
	}
}
