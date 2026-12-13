import { mkdirSync, statSync } from "node:fs"

if (process.platform !== "darwin") throw new Error("The WebKit trial requires macOS and Swift")
mkdirSync("dist", { recursive: true })
const time = (file: string) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
const run = (cmd: string[]) => {
	const result = Bun.spawnSync(cmd, { stdout: "inherit", stderr: "inherit", stdin: "inherit" })
	if (!result.success) process.exit(result.exitCode || 1)
}
const packaged = process.argv[2] === "--package"
// The embedded addon is built with the shell (`scripts/build.ts`), for both architectures.
if (packaged || process.argv[2] === "--hybrid") {
	if (!statSync("dist/embedded-webkit.node", { throwIfNoEntry: false }))
		throw new Error("Run `bun run build:electron` first: it builds the WebKit addon")
} else if (Math.max(time("native/webkit.swift"), time("native/main.swift")) > time("dist/bark-webkit"))
	run(["swiftc", "native/webkit.swift", "native/main.swift", "-o", "dist/bark-webkit"])
const mark = await Bun.file("../../assets/brand/mark.svg").text()
const check = await Bun.file("src/engine/trial/check.html").text()
await Bun.write(
	"dist/check.html",
	check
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
