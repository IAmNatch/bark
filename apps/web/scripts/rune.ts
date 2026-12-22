/** Build the same Rust tree as the desktop shell, with Rune's web entry point. */
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { brotliCompressSync, constants } from "node:zlib"
import { $ } from "bun"

const root = resolve(import.meta.dir, "../../ui/native/rune")
const out = resolve(import.meta.dir, "../public/rune")
const target = "wasm32-unknown-unknown"
const cargo = $.cwd(root)
const home = homedir()
const cargoHome = process.env.CARGO_HOME ?? join(home, ".cargo")
const flags = [
	process.env.RUSTFLAGS,
	`--remap-path-prefix=${home}=/home`,
	`--remap-path-prefix=${cargoHome}=/cargo`,
]
	.filter(Boolean)
	.join(" ")
await cargo`cargo build --locked --target ${target} --release --no-default-features --features web --example bark_web`.env(
	{
		...process.env,
		RUSTFLAGS: flags,
		CARGO_PROFILE_RELEASE_OPT_LEVEL: "s",
		// A smaller download for a few more minutes of linking, which the dev server goes without.
		...(!process.argv.includes("--dev") && {
			CARGO_PROFILE_RELEASE_LTO: "fat",
			CARGO_PROFILE_RELEASE_CODEGEN_UNITS: "1",
		}),
		CARGO_PROFILE_RELEASE_DEBUG: "0",
	},
)

// Use Cargo's resolved paths and versions, including when its cache is outside ~/.cargo.
const meta: {
	target_directory: string
	packages: { name: string; manifest_path: string; version: string }[]
} = await cargo`cargo metadata --locked --format-version 1 --filter-platform ${target}`.json()
const rune = meta.packages.find((pkg) => pkg.name === "rune")
const version = meta.packages.find((pkg) => pkg.name === "wasm-bindgen")?.version
if (!rune || !version) throw new Error("Missing Rune web dependencies")
const tools = join(meta.target_directory, "web-tools")
const local = join(tools, "bin", "wasm-bindgen")
let cli = Bun.which("wasm-bindgen") ?? local
if (!Bun.which(cli) || (await cargo`${cli} --version`.text()).trim() !== `wasm-bindgen ${version}`) {
	await cargo`cargo install --locked --root ${tools} --version ${version} wasm-bindgen-cli`
	cli = local
}
const wasm = join(meta.target_directory, target, "release/examples/bark_web.wasm")
const bound = join(meta.target_directory, "web-bindgen")
rmSync(bound, { force: true, recursive: true })
await cargo`${cli} --target web --no-typescript --remove-name-section --out-dir ${bound} --out-name bark ${wasm}`
// One script in place of wasm-bindgen's dozen, so nothing waits on a second round of requests.
const bundle = await Bun.build({
	entrypoints: [join(bound, "bark.js")],
	format: "esm",
	minify: true,
	target: "browser",
})
const script = bundle.outputs[0]
if (!script) throw new Error("Rune's script did not bundle")
const code = await script.text()

// Named by its contents, so browsers can keep it for good (`public/_headers`). `vite.config.ts` finds it.
const hash = new Bun.CryptoHasher("sha256")
	.update(readFileSync(join(bound, "bark_bg.wasm")))
	.update(code)
	.digest("hex")
	.slice(0, 12)
rmSync(out, { force: true, recursive: true })
const versioned = join(out, hash)
mkdirSync(versioned, { recursive: true })
await Bun.write(join(versioned, "bark.js"), code)
copyFileSync(join(bound, "bark_bg.wasm"), join(versioned, "bark_bg.wasm"))
// What the site's Worker sends (`worker/index.ts`). The dev server has no use for it.
if (!process.argv.includes("--dev")) {
	const plain = readFileSync(join(bound, "bark_bg.wasm"))
	const packed = brotliCompressSync(plain, {
		params: {
			[constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
			[constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
			[constants.BROTLI_PARAM_SIZE_HINT]: plain.length,
		},
	})
	await Bun.write(join(versioned, "bark_bg.wasm.br"), packed)
}
for (const weight of ["Regular", "Medium", "SemiBold"]) {
	const face = `Inter-${weight}.ttf`
	copyFileSync(join(dirname(rune.manifest_path), "assets/web", face), join(versioned, face))
}
