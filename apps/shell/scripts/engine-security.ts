/**
 * Does Bark's Chromium engine have every security fix Chrome stable has shipped (`src/engine-security.ts`)?
 *
 *   bun apps/shell/scripts/engine-security.ts           prints the engine, Chrome stable and each recent fix
 *   bun apps/shell/scripts/engine-security.ts --check   exits 1 when the engine lacks a Critical or High fix
 *                                                        Chrome stable has shipped, or cannot be shown to have
 *                                                        one, and 3 when it could not check at all; a missing
 *                                                        Medium or Low fix, or an engine only older than stable,
 *                                                        exits 0 (scripts/release.sh, .github/workflows/release.yaml)
 *   bun apps/shell/scripts/engine-security.ts --issue   when it does, opens or updates one "Chromium engine
 *                                                        update available" issue naming the CVEs and the build to
 *                                                        move to (hourly, .github/workflows/engine-updates.yaml)
 *
 * The engine is the Chromium version in `chromium/cef-build.json`, or at git revision `BARK_ENGINE_REF`
 * (which reads both the manifest and `chromium/patches/` from that revision together so verified backports
 * remain credited), or `BARK_ENGINE_CHROMIUM` for a conservative version-only override (no working-tree
 * patch credit). Chromium's commit messages are fetched without trees or files into BARK_CHROMIUM_LOG_CACHE
 * (default ~/.cache/bark/chromium-log.git): a few MB a branch.
 *
 * BARK_ENGINE_SECURITY_DATA names a directory to read instead of Google and Chromium's git: `stable-releases.json`,
 * `feed.json`, `tags.txt` (`git ls-remote --tags` output) and `log-<tag>.txt` (`git log` output), as in
 * `src/fixtures/engine-security`, which the script's own test reads.
 */
import { Match, Option, Schema } from "effect"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import {
	assess,
	ISSUE_TITLE,
	blocksRelease,
	builtPatchedBugs,
	issueAction,
	issueBody,
	issueNews,
	issueTitle,
	parseFeed,
	parseLog,
	parseServing,
	parseTags,
	parseVersion,
	patchesSha256,
	showVersion,
	summary,
	Unreadable,
	type Version,
} from "../src/engine-security.ts"

const ROOT = process.env["BARK_ENGINE_ROOT"] || join(import.meta.dir, "../../..")
const CHROMIUM = "https://chromium.googlesource.com/chromium/src.git"
const RELEASES =
	"https://versionhistory.googleapis.com/v1/chrome/platforms/mac/channels/stable/versions/all/releases?pageSize=50"
const FEED = "https://chromereleases.googleblog.com/feeds/posts/default?alt=json&max-results=50"
/** Commits fetched per tag: a branch's whole life. */
const DEPTH = 4000
const CACHE = process.env["BARK_CHROMIUM_LOG_CACHE"] ?? join(homedir(), ".cache/bark/chromium-log.git")
const DATA = process.env["BARK_ENGINE_SECURITY_DATA"]
/** How long a fetch of a branch's log, and any other command, may take. */
const FETCH_MS = 10 * 60_000
const COMMAND_MS = 2 * 60_000
/** The exit status of a check that did not finish, which says nothing of the engine. */
const UNREADABLE = 3

const mode = process.argv[2] ?? ""
if (!["", "--check", "--issue"].includes(mode)) {
	console.error("usage: engine-security.ts [--check | --issue]")
	process.exit(2)
}

const run = (command: ReadonlyArray<string>, what: string, timeout = COMMAND_MS) => {
	const done = Bun.spawnSync([...command], { stdout: "pipe", stderr: "pipe", timeout })
	if (done.exitCode !== 0)
		throw new Unreadable(
			`Could not read ${what}: ${done.exitedDueToTimeout ? `no answer in ${timeout / 1000} s` : done.stderr.toString().trim()}`,
		)
	return done.stdout.toString()
}

/** A file of BARK_ENGINE_SECURITY_DATA. */
const data = (dir: string, name: string, what: string) => {
	try {
		return readFileSync(join(dir, name), "utf8")
	} catch {
		throw new Unreadable(`Could not read ${what}: no ${name} in ${dir}`)
	}
}

/** BOUNDARY: Google's JSON, decoded by `parseServing` and `parseFeed`. */
const json = async (url: string, name: string, what: string): Promise<unknown> => {
	if (DATA !== undefined) return JSON.parse(data(DATA, name, what))
	try {
		const reply = await fetch(url, {
			headers: { "User-Agent": "bark-engine-security" },
			signal: AbortSignal.timeout(60_000),
		})
		if (!reply.ok) throw new Error(`HTTP ${reply.status}`)
		return await reply.json()
	} catch (error) {
		throw new Unreadable(`Could not read ${what}: ${String(error)}`)
	}
}

const log = (of: Version) => {
	const tag = showVersion(of)
	if (DATA !== undefined) return parseLog(data(DATA, `log-${tag}.txt`, `Chromium's log for ${tag}`))
	const git = ["git", "-C", CACHE]
	if (!existsSync(join(CACHE, "HEAD"))) {
		mkdirSync(CACHE, { recursive: true })
		run(["git", "init", "-q", "--bare", CACHE], "a cache for Chromium's log")
		run([...git, "remote", "add", "origin", CHROMIUM], "a cache for Chromium's log")
	}
	const have =
		Bun.spawnSync([...git, "rev-parse", "-q", "--verify", `refs/tags/${tag}`], { timeout: COMMAND_MS })
			.exitCode === 0
	// Commits only (no trees or files).
	if (!have)
		run(
			[
				...git,
				"fetch",
				"-q",
				"--filter=tree:0",
				`--depth=${DEPTH}`,
				"--no-tags",
				"origin",
				`+refs/tags/${tag}:refs/tags/${tag}`,
			],
			`Chromium's log for ${tag}`,
			FETCH_MS,
		)
	return parseLog(
		run([...git, "log", "--format=%H%x00%cI%x00%B%x1e", `refs/tags/${tag}`], `Chromium's log for ${tag}`),
	)
}

const ChromiumVersion = Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+\.\d+$/))
const SHA256_RE = /^[0-9a-f]{64}$/
const Sha256Hex = Schema.String.check(Schema.isPattern(SHA256_RE))
/** BOUNDARY: the manifest scripts/package-cef.sh writes: Chromium version, patchesSha256 and packaged arm64 digest. */
const decodeManifest = Schema.decodeUnknownOption(
	Schema.Struct({
		chromium: ChromiumVersion,
		patchesSha256: Schema.optional(Sha256Hex),
		arm64: Schema.optional(
			Schema.Struct({
				sha256: Schema.optional(Schema.String),
			}),
		),
	}),
)
const decodeVersion = Schema.decodeUnknownOption(ChromiumVersion)

/** BOUNDARY: the open issues as `gh issue list --json` prints them. */
const decodeIssues = Schema.decodeUnknownOption(
	Schema.fromJsonString(
		Schema.Array(Schema.Struct({ number: Schema.Finite, body: Schema.String, title: Schema.String })),
	),
)

const readSourceFile = async (relPath: string, ref: string | undefined): Promise<string> => {
	if (ref !== undefined)
		return run(["git", "-C", ROOT, "show", `${ref}:${relPath}`], `${relPath} at ${ref}`)
	try {
		return await Bun.file(join(ROOT, relPath)).text()
	} catch {
		throw new Unreadable(`Could not read ${relPath}`)
	}
}

const listPatches = (text: string, seriesName: string, seen: Set<string>) => {
	const entries: Array<string> = []
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim()
		if (line === "" || line.startsWith("#")) continue
		if (/\s/.test(line) || line.includes("/") || line.includes("\\") || line.includes(".."))
			throw new Unreadable(`${seriesName} has an invalid patch entry: "${line}"`)
		if (seen.has(line)) throw new Unreadable(`${seriesName} lists duplicate patch entry: "${line}"`)
		seen.add(line)
		entries.push(line)
	}
	return entries
}

type CreditSuppression = "version-only" | "stock-env" | "no-artifact"

const loadEngineAndPatches = async (): Promise<{
	readonly version: Version
	readonly manifestPatchesSha: string | undefined
	readonly creditSuppression: CreditSuppression | undefined
	readonly chromiumPatches: ReadonlyArray<{ readonly name: string; readonly text: string }>
	readonly treeSha: string
}> => {
	const refEnv = process.env["BARK_ENGINE_REF"]
	// Resolve any tag/branch/symbolic ref once to an immutable commit SHA before reading files from it.
	const ref =
		refEnv !== undefined && refEnv !== ""
			? run(
					["git", "-C", ROOT, "rev-parse", "--verify", "--end-of-options", `${refEnv}^{commit}`],
					`git revision ${refEnv}`,
				).trim()
			: undefined
	const given = process.env["BARK_ENGINE_CHROMIUM"]
	// Empty, as scripts/release.sh leaves it for the working tree's, it is not given.
	if (ref === undefined && given !== undefined && given !== "") {
		const version = decodeVersion(given)
		if (Option.isNone(version))
			throw new Unreadable(`BARK_ENGINE_CHROMIUM is no Chromium version (158.0.8127.108): "${given}"`)
		return {
			version: parseVersion(version.value),
			manifestPatchesSha: undefined,
			creditSuppression: "version-only",
			chromiumPatches: [],
			treeSha: "",
		}
	}
	let manifestJson: unknown
	try {
		manifestJson = JSON.parse(await readSourceFile("chromium/cef-build.json", ref))
	} catch (error) {
		if (error instanceof Unreadable) throw error
		throw new Unreadable(
			`Could not parse chromium/cef-build.json${ref ? ` at ${ref}` : ""}: ${String(error)}`,
		)
	}
	const manifest = decodeManifest(manifestJson)
	if (Option.isNone(manifest))
		throw new Unreadable(
			`chromium/cef-build.json${ref ? ` at ${ref}` : ""} names no Chromium version ("chromium": "158.0.8127.108")`,
		)
	const version = parseVersion(manifest.value.chromium)
	if (process.env["BARK_CEF"] === "stock")
		return {
			version,
			manifestPatchesSha: undefined,
			creditSuppression: "stock-env",
			chromiumPatches: [],
			treeSha: "",
		}
	const packagedSha = manifest.value.arm64?.sha256
	if (packagedSha === undefined || !SHA256_RE.test(packagedSha))
		return {
			version,
			manifestPatchesSha: undefined,
			creditSuppression: "no-artifact",
			chromiumPatches: [],
			treeSha: "",
		}
	if (manifest.value.patchesSha256 === undefined)
		return {
			version,
			manifestPatchesSha: undefined,
			creditSuppression: undefined,
			chromiumPatches: [],
			treeSha: "",
		}
	const [cefSeriesText, seriesText] = await Promise.all([
		readSourceFile("chromium/patches/cef-series", ref),
		readSourceFile("chromium/patches/series", ref),
	])
	const seen = new Set<string>()
	const cefNames = listPatches(cefSeriesText, "cef-series", seen)
	const chromiumNames = listPatches(seriesText, "series", seen)
	const [cefPatches, chromiumPatches] = await Promise.all([
		Promise.all(
			cefNames.map(async (name) => ({
				name,
				text: await readSourceFile(`chromium/patches/${name}`, ref),
			})),
		),
		Promise.all(
			chromiumNames.map(async (name) => ({
				name,
				text: await readSourceFile(`chromium/patches/${name}`, ref),
			})),
		),
	])
	const treeSha = patchesSha256([
		{ name: "cef-series", text: cefSeriesText },
		...cefPatches,
		{ name: "series", text: seriesText },
		...chromiumPatches,
	])
	return {
		version,
		manifestPatchesSha: manifest.value.patchesSha256,
		creditSuppression: undefined,
		chromiumPatches,
		treeSha,
	}
}

const gh = (...args: ReadonlyArray<string>) => run(["gh", ...args], `gh ${args[0] ?? ""} ${args[1] ?? ""}`)

try {
	const [pinned, serving, feed] = await Promise.all([
		loadEngineAndPatches(),
		json(RELEASES, "stable-releases.json", "Chrome's version history"),
		json(FEED, "feed.json", "the Chrome Releases feed"),
	])
	const { bugs: creditedBugs, stale } =
		pinned.creditSuppression !== undefined
			? { bugs: new Map<string, string>(), stale: false }
			: builtPatchedBugs(pinned.chromiumPatches, pinned.manifestPatchesSha, pinned.treeSha)
	if (pinned.creditSuppression === "stock-env")
		console.error(
			"Note: BARK_CEF=stock is set; Bark's chromium/patches Bug: headers are not counted as in the engine.",
		)
	else if (pinned.creditSuppression === "no-artifact")
		console.error(
			"Note: chromium/cef-build.json has no packaged arm64 CEF artifact (arm64.sha256); " +
				"Bark's chromium/patches Bug: headers are not counted as in the engine.",
		)
	else if (stale)
		console.error(
			"Note: chromium/patches differs from chromium/cef-build.json (patchesSha256); " +
				"unbuilt patch Bug: headers are not counted as in the engine.",
		)
	const report = assess(
		{
			serving: () => parseServing(serving),
			posts: () => parseFeed(feed),
			branchTags: (of) =>
				parseTags(
					DATA !== undefined
						? data(DATA, "tags.txt", "Chromium's tags")
						: run(
								[
									"git",
									"ls-remote",
									"--tags",
									CHROMIUM,
									`refs/tags/${showVersion(of.slice(0, 3))}.*`,
								],
								"Chromium's tags",
							),
					of,
				),
			log,
		},
		pinned.version,
		creditedBugs,
	)
	console.log(summary(report))
	if (mode === "--check" && blocksRelease(report)) process.exit(1)
	if (mode === "--issue") {
		const found = decodeIssues(
			gh(
				"issue",
				"list",
				"--state",
				"open",
				"--search",
				`"${ISSUE_TITLE}" in:title`,
				"--json",
				"number,body,title",
			),
		)
		// Unread, an open issue would be opened again.
		if (Option.isNone(found)) throw new Unreadable("Could not read the open issues from gh")
		const existing = found.value.find((issue) => issue.title.startsWith(ISSUE_TITLE))
		Match.value(
			existing === undefined ? issueAction(undefined, report) : issueAction(existing.body, report),
		).pipe(
			Match.when("create", () =>
				console.log(
					gh(
						"issue",
						"create",
						"--title",
						issueTitle(report),
						"--body",
						issueBody(report),
						"--assignee",
						process.env["GITHUB_REPOSITORY_OWNER"] ?? "@me",
					).trim(),
				),
			),
			Match.when("update", () => {
				if (existing === undefined) return
				gh(
					"issue",
					"edit",
					String(existing.number),
					"--title",
					issueTitle(report),
					"--body",
					issueBody(report),
				)
				gh("issue", "comment", String(existing.number), "--body", issueNews(existing.body, report))
				console.log(`Updated issue #${existing.number}`)
			}),
			Match.when("none", () =>
				console.log(existing ? "Issue already up to date." : "No issue needed."),
			),
			Match.exhaustive,
		)
	}
} catch (error) {
	// Whatever stopped the check (a source, a missing `git` or file, a bug), it says nothing of the engine: only
	// a check that ran exits 1.
	console.error(error instanceof Unreadable ? error.message : error)
	process.exit(UNREADABLE)
}
