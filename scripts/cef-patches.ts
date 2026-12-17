/**
 * Shared helpers for Bark's CEF/Chromium patch series and build provenance (`scripts/build-cef.sh`,
 * `scripts/package-cef.sh`, `scripts/check-cef-versions.sh`).
 *
 *   bun scripts/cef-patches.ts list <patches-dir> <series-name>
 *   bun scripts/cef-patches.ts hash <patches-dir>
 *   bun scripts/cef-patches.ts write-provenance <cef-branch> <cef-commit> <patches-sha256> <framework-binary> <provenance-out>
 *   bun scripts/cef-patches.ts verify-provenance <patches-dir> <manifest> <framework-binary> <provenance-file>
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const SHA256_RE = /^[0-9a-f]{64}$/
const COMMIT_RE = /^[0-9a-f]{40}$/
const BRANCH_RE = /^\d+$/

export interface BuildProvenance {
	readonly cefBranch: string
	readonly cefCommit: string
	readonly patchesSha256: string
	readonly frameworkSha256: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)

const decodeManifest = (
	value: unknown,
): { readonly cefBranch: string; readonly cefCommit: string } | undefined => {
	if (!isRecord(value)) return undefined
	const { cefBranch, cefCommit } = value
	if (typeof cefBranch !== "string" || !BRANCH_RE.test(cefBranch)) return undefined
	if (typeof cefCommit !== "string" || !COMMIT_RE.test(cefCommit)) return undefined
	return { cefBranch, cefCommit }
}

const decodeProvenance = (value: unknown): BuildProvenance | undefined => {
	if (!isRecord(value)) return undefined
	const manifest = decodeManifest(value)
	if (manifest === undefined) return undefined
	const { patchesSha256, frameworkSha256 } = value
	if (typeof patchesSha256 !== "string" || !SHA256_RE.test(patchesSha256)) return undefined
	if (typeof frameworkSha256 !== "string" || !SHA256_RE.test(frameworkSha256)) return undefined
	return { ...manifest, patchesSha256, frameworkSha256 }
}

/**
 * Parses one series file (`cef-series` or `series`). Leading and trailing whitespace are ignored; blank lines
 * and `#` comments are skipped. Any entry with internal whitespace, path separators, `..`, duplicates, or a
 * missing patch file throws an error.
 */
export const parseSeries = (
	seriesText: string,
	seriesName: string,
	seen: Set<string> = new Set<string>(),
): ReadonlyArray<string> => {
	const entries: Array<string> = []
	const lines = seriesText.split(/\r?\n/)
	for (let i = 0; i < lines.length; i++) {
		const trimmed = (lines[i] ?? "").trim()
		if (trimmed === "" || trimmed.startsWith("#")) continue
		if (/\s/.test(trimmed))
			throw new Error(`${seriesName}:${i + 1}: patch name contains whitespace: "${trimmed}"`)
		if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes(".."))
			throw new Error(`${seriesName}:${i + 1}: patch name must be a plain filename: "${trimmed}"`)
		if (seen.has(trimmed)) throw new Error(`${seriesName}:${i + 1}: duplicate patch entry: "${trimmed}"`)
		seen.add(trimmed)
		entries.push(trimmed)
	}
	return entries
}

/** Reads and validates every entry in `<patchesDir>/<seriesName>`, failing if any patch file is missing. */
export const readValidatedSeries = (
	patchesDir: string,
	seriesName: string,
	seen: Set<string> = new Set<string>(),
): ReadonlyArray<string> => {
	const seriesPath = join(patchesDir, seriesName)
	if (!existsSync(seriesPath)) throw new Error(`Missing series file: ${seriesPath}`)
	const entries = parseSeries(readFileSync(seriesPath, "utf8"), seriesName, seen)
	for (const patch of entries) {
		const full = join(patchesDir, patch)
		if (!existsSync(full)) throw new Error(`${seriesName} names ${patch}, which does not exist`)
	}
	return entries
}

/** Canonical SHA-256 of `cef-series`, `series`, and every listed patch file in order. */
export const computePatchesSha256 = (patchesDir: string): string => {
	const hash = createHash("sha256")
	const seen = new Set<string>()
	for (const list of ["cef-series", "series"] as const) {
		const listPath = join(patchesDir, list)
		if (!existsSync(listPath)) throw new Error(`Missing series file: ${listPath}`)
		const listText = readFileSync(listPath, "utf8")
		const entries = parseSeries(listText, list, seen)
		hash.update(`--- ${list}\n${listText}\n`)
		for (const patch of entries) {
			const patchPath = join(patchesDir, patch)
			if (!existsSync(patchPath)) throw new Error(`${list} names ${patch}, which does not exist`)
			hash.update(`--- ${patch}\n${readFileSync(patchPath, "utf8")}\n`)
		}
	}
	return hash.digest("hex")
}

/** SHA-256 of a file on disk (used for the built CEF framework binary). */
export const fileSha256 = (path: string): string => {
	if (!existsSync(path)) throw new Error(`Missing file: ${path}`)
	return createHash("sha256").update(readFileSync(path)).digest("hex")
}

/**
 * Writes the provenance record produced by `scripts/build-cef.sh` beside the built framework using the
 * exact `cefBranch`, `cefCommit` and `patchesSha256` captured BEFORE compilation started.
 */
export const writeProvenance = (
	inputs: {
		readonly cefBranch: string
		readonly cefCommit: string
		readonly patchesSha256: string
	},
	frameworkBinaryPath: string,
	provenancePath: string,
): BuildProvenance => {
	if (!BRANCH_RE.test(inputs.cefBranch))
		throw new Error(`Invalid cefBranch for provenance: "${inputs.cefBranch}"`)
	if (!COMMIT_RE.test(inputs.cefCommit))
		throw new Error(`Invalid cefCommit for provenance: "${inputs.cefCommit}"`)
	if (!SHA256_RE.test(inputs.patchesSha256))
		throw new Error(`Invalid patchesSha256 for provenance: "${inputs.patchesSha256}"`)
	const record: BuildProvenance = {
		cefBranch: inputs.cefBranch,
		cefCommit: inputs.cefCommit,
		patchesSha256: inputs.patchesSha256,
		frameworkSha256: fileSha256(frameworkBinaryPath),
	}
	writeFileSync(provenancePath, `${JSON.stringify(record, null, "\t")}\n`)
	return record
}

/**
 * Verifies that `provenancePath` was produced by `scripts/build-cef.sh` for this exact framework binary,
 * manifest `cefBranch`/`cefCommit`, and current working-tree `chromium/patches/`.
 */
export const verifyProvenance = (
	patchesDir: string,
	manifestPath: string,
	frameworkBinaryPath: string,
	provenancePath: string,
): BuildProvenance => {
	if (!existsSync(provenancePath))
		throw new Error(
			`Missing CEF build provenance at ${provenancePath}: rebuild with scripts/build-cef.sh before packaging`,
		)
	let raw: unknown
	try {
		raw = JSON.parse(readFileSync(provenancePath, "utf8"))
	} catch {
		throw new Error(`Invalid JSON in CEF build provenance at ${provenancePath}`)
	}
	const record = decodeProvenance(raw)
	if (record === undefined)
		throw new Error(
			`Malformed CEF build provenance at ${provenancePath}: rebuild with scripts/build-cef.sh`,
		)

	const manifest = decodeManifest(JSON.parse(readFileSync(manifestPath, "utf8")))
	if (manifest === undefined) throw new Error(`${manifestPath}: missing valid cefBranch and cefCommit`)
	if (record.cefBranch !== manifest.cefBranch || record.cefCommit !== manifest.cefCommit)
		throw new Error(
			`Built CEF provenance is for branch ${record.cefBranch} (${record.cefCommit.slice(0, 7)}), ` +
				`not chromium/cef-build.json's ${manifest.cefBranch} (${manifest.cefCommit.slice(0, 7)})`,
		)

	const actualBinarySha = fileSha256(frameworkBinaryPath)
	if (record.frameworkSha256 !== actualBinarySha)
		throw new Error(
			`Framework binary SHA-256 (${actualBinarySha.slice(0, 12)}…) does not match provenance ` +
				`(${record.frameworkSha256.slice(0, 12)}…): rebuild with scripts/build-cef.sh`,
		)

	const treePatchesSha = computePatchesSha256(patchesDir)
	if (record.patchesSha256 !== treePatchesSha)
		throw new Error(
			`Working tree chromium/patches/ (${treePatchesSha.slice(0, 12)}…) differs from the patches compiled into this CEF ` +
				`(${record.patchesSha256.slice(0, 12)}…): rebuild with scripts/build-cef.sh before packaging`,
		)

	return record
}

if (import.meta.main) {
	const [cmd, ...args] = process.argv.slice(2)
	try {
		if (cmd === "list") {
			const [patchesDir = "", seriesName = ""] = args
			for (const patch of readValidatedSeries(patchesDir, seriesName)) console.log(patch)
		} else if (cmd === "hash") {
			const [patchesDir = ""] = args
			console.log(computePatchesSha256(patchesDir))
		} else if (cmd === "write-provenance") {
			const [cefBranch = "", cefCommit = "", patchesSha256 = "", frameworkBinary = "", outPath = ""] =
				args
			const record = writeProvenance({ cefBranch, cefCommit, patchesSha256 }, frameworkBinary, outPath)
			console.log(record.patchesSha256)
		} else if (cmd === "verify-provenance") {
			const [patchesDir = "", manifestPath = "", frameworkBinary = "", provenancePath = ""] = args
			const record = verifyProvenance(patchesDir, manifestPath, frameworkBinary, provenancePath)
			console.log(record.patchesSha256)
		} else {
			console.error("usage: cef-patches.ts <list|hash|write-provenance|verify-provenance> ...")
			process.exit(2)
		}
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error))
		process.exit(1)
	}
}
