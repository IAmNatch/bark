/**
 * Builds Ladybird with Bark's host for its pages (`native/ladybird/`), for `BARK_LADYBIRD=1`.
 *
 * Ladybird has no embedding API, so Bark builds it from source at a pinned release, with one more target in its
 * tree: `BarkLadybird`, which stands in for Ladybird's own UI and talks to its Hub. The checkout lives outside the
 * repository (`BARK_LADYBIRD_DIR`, by default `~/.cache/bark/ladybird`). The first build takes an hour or more,
 * most of it Ladybird's dependencies; later ones rebuild only what changed. Needs macOS, Xcode 26, Rust, and
 * `brew install autoconf autoconf-archive automake ccache cmake libtool make nasm ninja pkg-config`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

/** The Ladybird release the host is written against: its Hub protocol changes between releases. */
const LADYBIRD_TAG = "2026.47.7"
const HOOK = "# Bark's host for Ladybird pages"

if (process.platform !== "darwin") throw new Error("Bark's Ladybird pages need macOS")
const dir = process.env.BARK_LADYBIRD_DIR || join(homedir(), ".cache/bark/ladybird")
const host = resolve(import.meta.dirname, "../native/ladybird")
const run = (cmd: string[], cwd = dir) => {
	console.log(`$ ${cmd.join(" ")}`)
	const env = { ...process.env, PATH: `/opt/homebrew/opt/make/libexec/gnubin:${process.env.PATH}` }
	const result = Bun.spawnSync(cmd, { cwd, env, stdout: "inherit", stderr: "inherit", stdin: "inherit" })
	if (!result.success) process.exit(result.exitCode || 1)
}

if (!existsSync(join(dir, ".git")))
	run(
		["git", "clone", "--filter=blob:none", "https://github.com/LadybirdBrowser/ladybird.git", dir],
		homedir(),
	)
const head = Bun.spawnSync(["git", "describe", "--tags", "--exact-match"], { cwd: dir })
	.stdout.toString()
	.trim()
if (head !== LADYBIRD_TAG) {
	run(["git", "fetch", "--tags", "origin"])
	run(["git", "checkout", "--quiet", LADYBIRD_TAG])
}

// The host builds as part of Ladybird's UI, after its `ladybird` target, from Bark's own directory.
const ui = join(dir, "UI/CMakeLists.txt")
const cmake = readFileSync(ui, "utf8")
if (!cmake.includes(HOOK))
	writeFileSync(
		ui,
		`${cmake}\n${HOOK}\nif (DEFINED BARK_LADYBIRD_HOST_DIR)\n    add_subdirectory(\${BARK_LADYBIRD_HOST_DIR} BarkLadybird)\nendif()\n`,
	)

const build = join(dir, "Build/release")
// Ladybird's script configures the build and its dependencies the first time.
if (!existsSync(join(build, "build.ninja"))) run(["./Meta/ladybird.py", "build"])
run(["cmake", "-S", ".", "-B", build, `-DBARK_LADYBIRD_HOST_DIR=${host}`])
run(["ninja", "-C", build, "BarkLadybird"])
console.log(`\nBuilt ${join(build, "bin/Ladybird.app/Contents/MacOS/BarkLadybird")}`)
console.log("Start Bark with BARK_LADYBIRD=1 to open sites in Ladybird.")
