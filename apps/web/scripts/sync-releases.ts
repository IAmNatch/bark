/** Keep an offline copy for local builds. Only published releases have pages, including betas. */
import { Schema } from "effect"
import { RELEASES_REPO } from "../src/release.ts"
import archive from "../src/releases.json" with { type: "json" }

const decode = Schema.decodeUnknownSync(
	Schema.Array(
		Schema.Struct({
			tag_name: Schema.String,
			draft: Schema.Boolean,
			prerelease: Schema.Boolean,
			published_at: Schema.NullOr(Schema.String),
			body: Schema.NullOr(Schema.String),
		}),
	),
)

const titles = new Map(archive.releases.map(({ version, title }) => [version, title]))
const releases = []
for (let page = 1; ; page++) {
	const url = `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=100&page=${page}`
	const response = await fetch(url)
	if (!response.ok) throw new Error(`Could not read ${url} (${response.status})`)
	const batch = decode(await response.json())
	for (const item of batch) {
		const version = /^v(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/.exec(item.tag_name)?.[1]
		if (!version || item.draft || !item.published_at) continue
		// The workflow prepends installation instructions (twice on some early releases).
		const notes = (item.body ?? "")
			.replaceAll("\r\n", "\n")
			.replace(
				/^(?:(?:\*\*Beta release\.\*\* Enable Beta updates .*|Bark \d+\.\d+\.\d+(?: for Mac \(Apple Silicon|\. Apple Silicon Macs only).*)\n*)+/,
				"",
			)
			.trim()
		const first = notes.split("\n").find((line) => line.trim() && !/^#+ /.test(line))
		const summary = first
			?.replace(/^[-*] /, "")
			.replace(/[*`]/g, "")
			.split(/(?<=[.!?]) /)[0]
		const title =
			titles.get(version) ||
			(summary && summary.length > 85 ? summary.slice(0, 82).replace(/\s+\S*$/, "") + "…" : summary) ||
			"Release notes"
		releases.push({ version, title, published: item.published_at, beta: item.prerelease, notes })
	}
	if (batch.length < 100) break
}
releases.sort((a, b) => b.published.localeCompare(a.published))
const stable = releases.find((release) => !release.beta)?.version
if (!stable) throw new Error("No stable release found")
await Bun.write(
	new URL("../src/releases.json", import.meta.url),
	JSON.stringify({ stable, releases }, null, "\t") + "\n",
)
console.log(`Synced ${releases.length} Bark releases`)
