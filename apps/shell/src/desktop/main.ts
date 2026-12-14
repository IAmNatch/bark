import { resolve } from "node:path"
import { existsSync } from "node:fs"
import { forwardLink, receiveLinks } from "./activation.ts"
import { webAddress } from "../web-address.ts"
import { Effect, Layer } from "effect"
import { homedir } from "node:os"
import { linkInbox } from "../links.ts"
import { chromium } from "../engine/chromium/engine.ts"
import { revealLabel } from "../download-files.ts"
import { nativeDesktop, nativeSync, webPicture } from "../rune/Desktop.ts"
import { RunePlatform } from "../rune/Platform.ts"
import { runRune } from "../rune/Rune.ts"
import { binary, platform } from "./host.ts"
import { desktopProfile } from "./profile.ts"
import { System } from "./System.ts"
import { pictureBytes } from "./Pictures.ts"

const packaged = existsSync(resolve(import.meta.dirname, "installed"))
const profile = desktopProfile(platform, homedir(), process.env, packaged)
const desktopLayer = Layer.effect(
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
			...(packaged && {
				packaged: { version: process.env.BARK_VERSION ?? "dev", resourcesPath: import.meta.dirname },
			}),
			receiveLinks: (root) =>
				receiveLinks(root, (text) => {
					const url = webAddress(text)
					if (!url) return false
					incoming.deliver(url.href)
					return true
				}),
			binary,
			incoming,
			engines: [chromium],
			profile,
			holdsQuit: true,
			alert: system.alert,
			sync: () => nativeSync(system.request),
			picture: (ask, url, side) =>
				webPicture(
					() =>
						pictureBytes(url).pipe(
							Effect.flatMap((value) => ask({ op: "picture", id: 0, value, size: side })),
						),
					url,
					side,
				),
			desktop: ({ ask }) => ({
				...nativeDesktop(
					system.send,
					(command) => {
						switch (command.op) {
							case "pixels":
							case "thumbnail":
							case "clipboardPng":
								return ask(command)
							default:
								return system.request(command)
						}
					},
					system.alert,
				),
				platform,
				revealLabel: revealLabel(platform),
				drawsWindowButtons: false,
				nativeToasts: false,
				isDefaultBrowser,
				makeDefaultBrowser: system.request({ op: "makeDefaultBrowser" }).pipe(
					Effect.andThen(isDefaultBrowser),
					Effect.orElseSucceed(() => false),
				),
				defaultBrowserRoute: platform === "win32" ? "Settings" : "Direct",
			}),
		})
	}),
)
const address = process.argv[2] && webAddress(process.argv[2])
if (!address || !(await forwardLink(resolve(process.env.BARK_PROFILE_DIR || profile), address.href)))
	await runRune(desktopLayer.pipe(Layer.provide(System.layer(platform, import.meta.dirname))))
