import { existsSync, readdirSync } from "node:fs"
import { defineConfig } from "vite"

const rune = new URL("public/rune", import.meta.url).pathname

export default defineConfig({
	// Relative asset paths let the build be served from any folder.
	base: "./",
	server: { port: 5198, strictPort: true },
	// The folder `scripts/rune.ts` named by the renderer's contents.
	define: { RUNE_BUILD: JSON.stringify(existsSync(rune) ? readdirSync(rune)[0] : undefined) },
})
