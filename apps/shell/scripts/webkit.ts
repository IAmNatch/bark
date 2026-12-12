import { resolve } from "node:path"
import { mkdirSync, statSync } from "node:fs"

if (process.platform !== "darwin") throw new Error("The WebKit trial requires macOS and Swift")
mkdirSync("dist", { recursive: true })
const time = (file: string) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
const run = (cmd: string[]) => {
	const result = Bun.spawnSync(cmd, { stdout: "inherit", stderr: "inherit", stdin: "inherit" })
	if (!result.success) process.exit(result.exitCode || 1)
}
const packaged = process.argv[2] === "--package"
if (packaged || process.argv[2] === "--hybrid") {
	const node = Bun.spawnSync(["node", "-p", "process.execPath"]).stdout.toString().trim()
	const include = resolve(node, "../../include/node")
	if (
		Math.max(time("native/webkit.swift"), time("native/embedded-webkit.c")) >
		time("dist/embedded-webkit.node")
	) {
		run(["clang", "-I", include, "-c", "native/embedded-webkit.c", "-o", "dist/embedded-webkit.o"])
		run([
			"swiftc",
			"-emit-library",
			"-D",
			"EMBEDDED",
			"native/webkit.swift",
			"dist/embedded-webkit.o",
			"-Xlinker",
			"-undefined",
			"-Xlinker",
			"dynamic_lookup",
			"-o",
			"dist/embedded-webkit.node",
		])
	}
} else if (Math.max(time("native/webkit.swift"), time("native/main.swift")) > time("dist/bark-webkit"))
	run(["swiftc", "native/webkit.swift", "native/main.swift", "-o", "dist/bark-webkit"])
const mark = await Bun.file("../../assets/brand/mark.svg").text()
const page = await Bun.file("src/engine/trial/check.html").text()
await Bun.write(
	"dist/check.html",
	page
		.replace("<!-- bark-mark -->", mark)
		.replace(
			"</head>",
			'<link rel="icon" href="data:image/svg+xml;base64,' +
				Buffer.from(mark).toString("base64") +
				'"></head>',
		),
)
const build = await Bun.build({
	entrypoints: [
		"src/engine/trial/launcher.ts",
		"src/engine/trial/webkit.ts",
		"src/engine/electron/chromium.ts",
	],
	outdir: "dist",
	naming: "[name].js",
	target: "node",
	define: { "process.env.BARK_EXTENSIONS": '""' },
	format: "esm",
	external: ["electron", "electron-chrome-extensions", "electron-chrome-web-store"],
})
if (!build.success) throw new AggregateError(build.logs)
if (!packaged) run(["node", "dist/launcher.js", ...process.argv.slice(2)])
