import { tablerLicense } from "@bark/mod-ui/icons"
import { mkdirSync, rmSync, statSync, symlinkSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { renderDockIcons } from "./dock-icons.ts"

if (process.platform !== "darwin") throw new Error("Rune requires macOS and Swift")
mkdirSync("dist/rune", { recursive: true })
const time = (file: string) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
const run = (cmd: string[]) => {
	const result = Bun.spawnSync(cmd, { stdout: "inherit", stderr: "inherit", stdin: "inherit" })
	if (!result.success) process.exit(result.exitCode || 1)
}

// Rune has no DOM: keep stylesheets and Effect UI's DOM host out of its bundles.
const nativeOnly: Bun.BunPlugin = {
	name: "native-ui-only",
	setup(build) {
		build.onLoad({ filter: /\.css$|\/BrowserHost\./ }, ({ path }) => {
			throw new Error("Browser dependency in Rune: " + path)
		})
	},
}
await Bun.write("dist/rune/intro.mp3", Bun.file("../ui/public/intro.mp3"))
for (const n of [1, 2, 3]) {
	const file = "intro-specks-" + n + ".png"
	await Bun.write("dist/rune/" + file, Bun.file("../ui/src/grain/" + file))
}
const helper = "../ui/native/rune/Widget.swift"
if (time(helper) > time("dist/rune/widget")) run(["swiftc", "-O", helper, "-o", "dist/rune/widget"])
// JavaScriptCore evaluates a self-contained script with no Node built-ins.
const runtime = await Bun.build({
	plugins: [nativeOnly],
	entrypoints: ["../../packages/mod-ui/src/rune.ts"],
	outdir: "dist/rune",
	naming: "widget.js",
	target: "browser",
	format: "iife",
	minify: true,
	define: { "process.env.NODE_ENV": '"production"' },
})
if (!runtime.success) throw new AggregateError(runtime.logs)

// The Dock's pictures of the app icons, beside the bundle that shows them (`dockIconsIn` in `browser.ts`).
if (!renderDockIcons("dist/rune"))
	console.warn("Could not render the app icons (they need Xcode 26): the Dock keeps Rune's own")
if (time("native/haptics.swift") > time("dist/rune/haptics"))
	run(["swiftc", "native/haptics.swift", "-o", "dist/rune/haptics"])
// Bark builds Chromium pages beside WebKit's (`src/chromium.rs`): Cargo downloads the Chromium Embedded
// Framework into `dist/rune/cef`, and the framework goes in `Frameworks/` beside the executable's folder, as
// in an app bundle, where the native process and the browser look for it. `BARK_CHROMIUM=0` builds WebKit
// alone, as a smoke run does: its checks are of WebKit's pages.
const smoke = process.argv.includes("--smoke")
const chromium = process.env.BARK_CHROMIUM !== "0" && !smoke
const frameworks = "dist/rune/Frameworks"
const framework = "Chromium Embedded Framework.framework"
if (chromium) process.env.CEF_PATH = resolve("dist/rune/cef")
run([
	"cargo",
	"build",
	"--release",
	"--locked",
	"--manifest-path",
	"../ui/native/rune/Cargo.toml",
	"--target-dir",
	"dist/rune",
	...(chromium ? ["--features", "chromium"] : []),
])
rmSync(frameworks, { recursive: true, force: true })
if (chromium) {
	const [found] = [
		...new Bun.Glob(`*/cef_macos_*/${framework}/Resources/Info.plist`).scanSync("dist/rune/cef"),
	]
	if (found === undefined) throw new Error("Cargo left no Chromium Embedded Framework in dist/rune/cef")
	mkdirSync(frameworks, { recursive: true })
	symlinkSync(resolve("dist/rune/cef", dirname(dirname(found))), join(frameworks, framework))
}

const app = await Bun.build({
	plugins: [nativeOnly],
	entrypoints: ["../ui/src/rune/main.ts", ...(smoke ? ["src/engine/trial/launcher.ts"] : [])],
	outdir: "dist/rune",
	naming: smoke ? "smoke-[name].js" : "[name].js",
	target: "node",
	format: "esm",
	minify: { syntax: true },
	// The icons a mod's widget names are drawn from Tabler's artwork, which the bundle carries.
	banner: `/*! Tabler Icons\n${tablerLicense}*/`,
	define: { "process.env.BARK_EXTENSIONS": '""', "process.env.BARK_TRIAL_SMOKE": smoke ? '"1"' : '"0"' },
})
if (!app.success) throw new AggregateError(app.logs)
if (smoke) {
	const mark = await Bun.file("../../assets/brand/mark.svg").text()
	const check = await Bun.file("src/engine/trial/check.html").text()
	await Bun.write(
		"dist/rune/check.html",
		check
			.replace('document.querySelector("footer").hidden = false', "")
			.replace("<!-- bark-mark -->", mark),
	)
	run(["node", "dist/rune/smoke-launcher.js"])
} else if (!process.argv.includes("--build-only"))
	run(["node", "dist/rune/main.js", ...process.argv.slice(2)])
