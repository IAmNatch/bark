/** Bark's renderer, as `scripts/rune.ts` builds it for the web. */

/** The folder of this build's files in `public/rune` (`vite.config.ts`). */
declare const RUNE_BUILD: string

interface Rune {
	sidebar(docked?: number, floating?: number): void
	patch(json: string): void
	control(action: string, data: string): void
	free(): void
}
export interface RuneModule {
	default(options: { module_or_path: Response }): Promise<WebAssembly.Exports>
	Browser: new (canvas: string, height: number, orbs: boolean, output: (line: string) => void) => Rune
}

const file = (name: string) => new URL(`rune/${RUNE_BUILD}/${name}`, document.baseURI).href

/** Fetches the script and the Wasm side by side. The Wasm compiles as it arrives. */
export const loadRune = async (): Promise<RuneModule> => {
	const script: Promise<RuneModule> = import(/* @vite-ignore */ file("bark.js"))
	const [module, wasm] = await Promise.all([script, fetch(file("bark_bg.wasm"))])
	await module.default({ module_or_path: wasm })
	return module
}
