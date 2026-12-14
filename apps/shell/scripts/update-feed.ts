/**
 * The Mac's update feed for a release (`src/updates.ts`), for `scripts/pack-rune.sh` and the Release workflow:
 *
 *   bun apps/shell/scripts/update-feed.ts write <version> <repo> <out.json> [notes.md] [arm64|x64]
 *     writes the feed naming the release's zip for that arch (arm64 by default) on <repo>.
 *   bun apps/shell/scripts/update-feed.ts check <version> <repo>
 *     fails unless <version> is newer than every published stable and beta release.
 */
import { compareVersions, newestReleaseTag, releasesFeed, zipUrlOf } from "../src/updates.ts"

const [command, version, target, out, notesFile, arch = "arm64"] = process.argv.slice(2)

function fail(message: string): never {
	console.error(message)
	process.exit(1)
}

if (version === undefined || target === undefined) fail("usage: update-feed.ts write|check <version> …")

if (command === "write") {
	if (out === undefined)
		fail("usage: update-feed.ts write <version> <repo> <out.json> [notes.md] [arm64|x64]")
	if (arch !== "arm64" && arch !== "x64") fail(`no Mac feed for ${arch}: arm64 or x64`)
	const notes = notesFile === undefined || notesFile === "" ? "" : await Bun.file(notesFile).text()
	const feed = releasesFeed(version, zipUrlOf(target, version, arch), new Date(), notes.trim())
	await Bun.write(out, `${JSON.stringify(feed, null, 2)}\n`)
} else if (command === "check") {
	const releases = Bun.spawnSync([
		"gh",
		"api",
		"--paginate",
		`repos/${target}/releases?per_page=100`,
		"--jq",
		".[] | select(.draft == false) | .tag_name",
	])
	if (releases.exitCode !== 0) fail(`could not list releases on ${target}: ${releases.stderr.toString()}`)
	const current = newestReleaseTag(releases.stdout.toString().split(/\r?\n/))
	if (current !== undefined && compareVersions(version, current) <= 0)
		fail(`${version} must be newer than ${current}, including beta releases`)
} else {
	fail(`unknown command ${command ?? ""}: write or check`)
}
