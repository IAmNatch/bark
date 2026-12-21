import { defineConfig } from "vite"

export default defineConfig({
	// Relative asset paths let the build be served from any folder.
	base: "./",
	server: { port: 5198, strictPort: true },
})
