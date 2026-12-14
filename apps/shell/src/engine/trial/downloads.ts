import { Effect, Schedule } from "effect"
import type { Page } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Browser } from "../../browser.ts"
import { CHECK_FILE } from "./check.ts"

/**
 * Downloads the check site's file twice from `page`, which shows the check site: by a link in the page,
 * and as the shell itself asks for one (Retry). Each must be whole in Downloads under its own name, with
 * nothing left of its arriving, marked as from the internet, and Completed in the bucket; and the page
 * must still show what it showed, with no failure of its own.
 */
export const checkDownloads = Effect.fn("Trial.checkDownloads")(function* (page: Page) {
	const browser = yield* Browser
	const desktop = yield* Desktop
	const folder = desktop.path("downloads")
	const address = page.url()
	const file = new URL(CHECK_FILE.path, address).href
	const landed = Effect.fnUntraced(function* (name: string) {
		const listed = () => browser.state().downloads.find((each) => each.name === name)
		yield* Effect.sync(() => listed()?.state === "Completed").pipe(
			Effect.repeat({ schedule: Schedule.spaced(30), until: Boolean }),
			Effect.timeout("10 seconds"),
			Effect.tapError(() =>
				Effect.sync(() =>
					console.error(
						"Download did not complete",
						name,
						JSON.stringify(browser.state().downloads),
					),
				),
			),
		)
		const path = join(folder, name)
		if (!existsSync(path) || readFileSync(path, "utf8") !== CHECK_FILE.content)
			return yield* Effect.die("Downloaded file is missing or not whole: " + path)
		if (existsSync(path + ".part")) return yield* Effect.die("Download left its partial file: " + path)
		const download = listed()
		if (download?.url !== file || download.receivedBytes !== Buffer.byteLength(CHECK_FILE.content))
			return yield* Effect.die("Downloads state is wrong for " + name + ": " + JSON.stringify(download))
		if (process.platform === "darwin") {
			const mark = yield* Effect.try(() =>
				execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", path], { encoding: "utf8" }),
			).pipe(Effect.orElseSucceed(() => ""))
			if (!/^0081;[0-9a-f]+;Bark;/.test(mark))
				return yield* Effect.die("Download is not marked as from the internet: " + path)
		}
	})
	yield* page.run(
		`(()=>{const a=document.createElement("a");a.href=${JSON.stringify(file)};document.body.appendChild(a);a.click();return true})()`,
	)
	yield* landed(CHECK_FILE.name)
	const tab = browser.state().tabs.find((each) => browser.contentsOf(each.id) === page)
	if (page.url() !== address || page.isLoading() || !tab || tab.problem !== null)
		return yield* Effect.die("The page did not stay as it was for its download: " + page.url())
	console.log("Page download landed in Downloads, marked, and shows Completed in the bucket")
	browser.session().download(file)
	// The first copy has the name: this one is numbered, as the Finder numbers copies.
	yield* landed(CHECK_FILE.name.replace(".txt", " (1).txt"))
	console.log("Shell download landed beside it under a free name")
})
