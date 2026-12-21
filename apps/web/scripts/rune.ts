/** Build the same Rust tree as the desktop shell, with Rune's web entry point. */
import { copyFileSync, mkdirSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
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
rmSync(out, { force: true, recursive: true })
mkdirSync(out, { recursive: true })
await cargo`${cli} --target web --no-typescript --remove-name-section --out-dir ${out} --out-name bark ${wasm}`
for (const weight of ["Regular", "Medium", "SemiBold"]) {
	const face = `Inter-${weight}.ttf`
	copyFileSync(join(dirname(rune.manifest_path), "assets/web", face), join(out, face))
}
