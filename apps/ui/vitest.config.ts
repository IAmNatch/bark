import { defineConfig } from "vitest/config"

// Keep positional filters inside the Play suite. A positional ".play.test.ts"
// would be combined with the user's file filter as a union.
export default defineConfig(({ mode }) => ({
	test:
		mode === "play"
			? { include: ["src/**/*.play.test.ts"], pool: "threads", sequence: { concurrent: true } }
			: {},
}))
