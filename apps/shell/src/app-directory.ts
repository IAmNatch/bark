import { dirname } from "node:path"

/**
 * Bun's own file system inside a compiled executable: `/$bunfs/root` on macOS and Linux and `B:\~BUN\root`
 * on Windows, where the executable's code says it is.
 */
const COMPILED = /^(\/\$bunfs[\\/]|[A-Za-z]:[\\/]~BUN[\\/])/

/** Where `import.meta.dirname` says code is: in Bun's file system, inside the executable named `exe`. */
export const appDirectoryOf = (here: string, exe: string) => (COMPILED.test(here) ? dirname(exe) : here)

/**
 * The folder the shell runs from, which holds what the build puts beside it: the widget, the system helper,
 * `release/` with the native process, the intro's sound. The shell is a Bun executable compiled ahead of time
 * (`scripts/rune.ts`), whose `import.meta.dirname` is inside it, so this is the executable's own folder. A
 * bundle run by Bun (the smoke launcher) is in that folder too.
 */
export const appDirectory = appDirectoryOf(import.meta.dirname, process.execPath)
