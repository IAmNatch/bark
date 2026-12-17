/**
 * Every private WebKit SPI Bark calls (`apps/shell/native/webkit/*.swift`) must go through `WebKitPrivate`
 * (or be a passive `@objc(_webView:...)` delegate method) and be documented in `docs/engines.md`.
 *
 * `bun run check:webkit-spi` fails when:
 *   - any code outside `enum WebKitPrivate` constructs a dynamic selector (`NSSelectorFromString`,
 *     `Selector(...)` / `Selector.init(...)` outside the public AppKit editing allowlist, or typed
 *     `: Selector = "..."` / `as Selector` string literals), resolves an IMP directly
 *     (`class_getInstanceMethod`, `class_getMethodImplementation`, `.method(for:)`), or uses raw KVC
 *     (`.value(forKey:)` / `.value(forKeyPath:)` / `.setValue(..., forKey:)` / `.setValue(..., forKeyPath:)`
 *     outside the public `sourceFrame` nullability workaround);
 *   - a private SPI used in code is missing from the table in `docs/engines.md`;
 *   - the table in `docs/engines.md` lists a stale private SPI that is not used in code.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

/** Public WebKit selectors invoked through `WebKitPrivate` only for an OS bug workaround. */
const PUBLIC_WORKAROUNDS: ReadonlySet<string> = new Set(["closeAllMediaPresentationsWithCompletionHandler:"])

/** Public AppKit responder selectors permitted in `Selector(("..."))` allowlists outside `WebKitPrivate`. */
const ALLOWED_PUBLIC_SELECTORS: ReadonlySet<string> = new Set(["undo:", "redo:"])

/**
 * Public Objective-C properties accessed via `.value(forKey:)` solely because WebKit's ObjC header marks a
 * sometimes-nil property nonnull (`WKNavigationAction.sourceFrame`).
 */
const ALLOWED_PUBLIC_KVC: ReadonlySet<string> = new Set(["sourceFrame"])

const WEBKIT_PRIVATE_HELPERS =
	"answers|method|setBool|setUInt|setCGFloat|bool|int32|uint|object|callVoid|callCompletion|callObjectCompletion|callBlock"

interface LexedSwift {
	/**
	 * Swift source with comments and multiline/raw string contents blanked to spaces (preserving newlines and
	 * character offsets). Single-line string literals without interpolation are kept intact, except `//` and
	 * `/*` inside them are never mistaken for comments.
	 */
	readonly code: string
	/** Exact character spans `[start, end)` of string literals in `source`, so scanners can ignore code inside strings. */
	readonly stringSpans: ReadonlyArray<readonly [number, number]>
}

/**
 * Recursive character-by-character Swift lexer that strips `//` line comments, nested block comments, and
 * non-code string literal text while preserving executable Swift expressions inside string interpolations
 * (`\(...)` and raw `\#*(...)`) and recording exact string literal spans (including `"https://..."` URLs).
 */
export const lexSwift = (source: string): LexedSwift => {
	const out: Array<string> = []
	const stringSpans: Array<readonly [number, number]> = []
	const n = source.length
	let i = 0

	const emitBlank = (from: number, to: number) => {
		for (let k = from; k < to; k++) out.push(source[k] === "\n" ? "\n" : " ")
	}

	const emitRaw = (from: number, to: number) => {
		for (let k = from; k < to; k++) out.push(source[k] ?? "")
	}

	const scanString = (hashes: number, multiline: boolean) => {
		const start = i
		const openLen = hashes + (multiline ? 3 : 1)
		const hashRun = "#".repeat(hashes)
		const closeDelim = (multiline ? '"""' : '"') + hashRun
		const escapePrefix = "\\" + hashRun
		const interpPrefix = escapePrefix + "("

		// Fast path: non-interpolated single-line normal string `"..."` is preserved verbatim so scanners can
		// read literal selector/key names while `stringSpans` marks it as non-code.
		if (hashes === 0 && !multiline) {
			let j = start + 1
			let hasInterp = false
			let closeEnd: number | undefined
			while (j < n && source[j] !== "\n") {
				if (source[j] === "\\") {
					if (source[j + 1] === "(") {
						hasInterp = true
						break
					}
					j += 2
					continue
				}
				if (source[j] === '"') {
					closeEnd = j + 1
					break
				}
				j++
			}
			if (!hasInterp) {
				const end = closeEnd ?? j
				stringSpans.push([start, end])
				emitRaw(start, end)
				i = end
				return
			}
		}

		// Interpolated, multiline, or raw string: blank literal text segments and recursively lex every
		// interpolation (`\(...)` / `\#*(...)`) as live Swift code at its original character offsets.
		let segStart = start
		let sawInterp = false
		i = start + openLen

		while (i < n) {
			if (!multiline && source[i] === "\n") break
			if (source.startsWith(closeDelim, i)) {
				i += closeDelim.length
				if (!sawInterp) {
					// Pure non-interpolated raw or multiline string: keep outer quotes with blanked interior so
					// typed-literal checks still see a string literal token without mistaking its body for code.
					stringSpans.push([start, i])
					out.push('"')
					emitBlank(start + 1, Math.max(start + 1, i - 1))
					if (i - 1 > start) out.push('"')
				} else {
					stringSpans.push([segStart, i])
					emitBlank(segStart, i)
				}
				return
			}
			if (source.startsWith(interpPrefix, i)) {
				sawInterp = true
				const interpParen = i + interpPrefix.length - 1
				stringSpans.push([segStart, interpParen])
				emitBlank(segStart, interpParen)
				out.push("(")
				i = interpParen + 1
				lexCode(true)
				segStart = i
				continue
			}
			if (source.startsWith(escapePrefix, i)) {
				i += Math.min(escapePrefix.length + 1, n - i)
				continue
			}
			i++
		}

		// Unterminated string literal.
		stringSpans.push([segStart, i])
		emitBlank(segStart, i)
	}

	const lexCode = (endOnCloseParen: boolean) => {
		let parenDepth = endOnCloseParen ? 1 : 0
		while (i < n) {
			const ch = source[i]
			const next = source[i + 1]

			// Line comment `// ...`
			if (ch === "/" && next === "/") {
				const start = i
				i += 2
				while (i < n && source[i] !== "\n") i++
				emitBlank(start, i)
				continue
			}

			// Nested block comment `/* ... */`
			if (ch === "/" && next === "*") {
				const start = i
				i += 2
				let depth = 1
				while (i < n && depth > 0) {
					if (source[i] === "/" && source[i + 1] === "*") {
						depth++
						i += 2
					} else if (source[i] === "*" && source[i + 1] === "/") {
						depth--
						i += 2
					} else {
						i++
					}
				}
				emitBlank(start, i)
				continue
			}

			// Raw string literal `#"..."#` or `#"""..."""#`
			if (ch === "#") {
				let hashes = 0
				while (i + hashes < n && source[i + hashes] === "#") hashes++
				if (source[i + hashes] === '"') {
					const multiline = source.slice(i + hashes, i + hashes + 3) === '"""'
					scanString(hashes, multiline)
					continue
				}
			}

			// Multiline string literal `"""..."""`
			if (ch === '"' && source[i + 1] === '"' && source[i + 2] === '"') {
				scanString(0, true)
				continue
			}

			// Single-line string literal `"..."`
			if (ch === '"') {
				scanString(0, false)
				continue
			}

			if (endOnCloseParen) {
				if (ch === "(") {
					parenDepth++
				} else if (ch === ")") {
					parenDepth--
					out.push(")")
					i++
					if (parenDepth === 0) return
					continue
				}
			}

			out.push(ch ?? "")
			i++
		}
	}

	lexCode(false)
	return { code: out.join(""), stringSpans }
}

const insideString = (pos: number, spans: ReadonlyArray<readonly [number, number]>): boolean => {
	let lo = 0
	let hi = spans.length - 1
	while (lo <= hi) {
		const mid = (lo + hi) >> 1
		const span = spans[mid]
		if (span === undefined) return false
		const [start, end] = span
		if (pos < start) hi = mid - 1
		else if (pos >= end) lo = mid + 1
		else return true
	}
	return false
}

/** Finds the closing bracket/paren matching `openPos` (respecting string literals and nesting). */
const matchingClose = (
	code: string,
	openPos: number,
	openChar: string,
	closeChar: string,
	spans: ReadonlyArray<readonly [number, number]>,
): number => {
	let depth = 1
	for (let i = openPos + 1; i < code.length; i++) {
		if (insideString(i, spans)) continue
		const c = code[i]
		if (c === openChar) depth++
		else if (c === closeChar) {
			depth--
			if (depth === 0) return i
		}
	}
	return -1
}

/** Finds the opening bracket/paren matching `closePos` (scanning backwards, respecting string literals). */
const matchingOpen = (
	code: string,
	closePos: number,
	openChar: string,
	closeChar: string,
	spans: ReadonlyArray<readonly [number, number]>,
): number => {
	let depth = 1
	for (let i = closePos - 1; i >= 0; i--) {
		if (insideString(i, spans)) continue
		const c = code[i]
		if (c === closeChar) depth++
		else if (c === openChar) {
			depth--
			if (depth === 0) return i
		}
	}
	return -1
}

/** Finds the closing `)` matching `openParen` (respecting string literals and nested parentheses). */
const matchingParen = (
	code: string,
	openParen: number,
	spans: ReadonlyArray<readonly [number, number]>,
): number => matchingClose(code, openParen, "(", ")", spans)

/** Strips balanced outer parentheses around a Swift expression: `(("_inspector"))` -> `"_inspector"`. */
const unwrapParens = (expr: string): string => {
	let s = expr.trim()
	while (s.startsWith("(") && s.endsWith(")")) {
		let depth = 0
		let closesAtEnd = true
		let inStr = false
		for (let i = 0; i < s.length; i++) {
			const c = s[i]
			if (inStr) {
				if (c === "\\") i++
				else if (c === '"') inStr = false
				continue
			}
			if (c === '"') inStr = true
			else if (c === "(") depth++
			else if (c === ")") {
				depth--
				if (depth === 0 && i < s.length - 1) {
					closesAtEnd = false
					break
				}
			}
		}
		if (!closesAtEnd || depth !== 0) break
		s = s.slice(1, -1).trim()
	}
	return s
}

/**
 * If `expr` in a `Selector`-typed context constructs a selector from a string literal or `.init(...)`
 * (with arbitrary outer parentheses), returns the offending expression label unless it is an allowlisted
 * public selector literal; returns `undefined` if `expr` is not such a form (e.g. `#selector(...)` or a var).
 */
const unguardedContextualSelector = (expr: string): string | undefined => {
	let inner = unwrapParens(expr)
	if (inner.startsWith(".init")) {
		const rest = inner.slice(".init".length).trim()
		if (!rest.startsWith("(") || !rest.endsWith(")")) return undefined
		inner = unwrapParens(rest.slice(1, -1))
		const lit = literalString(inner)
		if (lit !== undefined && ALLOWED_PUBLIC_SELECTORS.has(lit)) return undefined
		return inner
	}
	if (!/^"(?:[^"\\]|\\.)*"$/.test(inner)) return undefined
	const lit = literalString(inner)
	if (lit !== undefined && ALLOWED_PUBLIC_SELECTORS.has(lit)) return undefined
	return inner
}

/** Splits a call's argument list at top-level commas (outside nested parens/brackets/braces/strings). */
const splitTopLevelArgs = (
	code: string,
	start: number,
	end: number,
	spans: ReadonlyArray<readonly [number, number]>,
): ReadonlyArray<string> => {
	const args: Array<string> = []
	let depth = 0
	let argStart = start
	for (let i = start; i < end; i++) {
		if (insideString(i, spans)) continue
		const c = code[i]
		if (c === "(" || c === "[" || c === "{") depth++
		else if (c === ")" || c === "]" || c === "}") depth--
		else if (c === "," && depth === 0) {
			args.push(code.slice(argStart, i).trim())
			argStart = i + 1
		}
	}
	const tail = code.slice(argStart, end).trim()
	if (tail !== "") args.push(tail)
	return args
}

/** Blanks out the body of real `enum WebKitPrivate { ... }` declarations (ignoring matches inside strings). */
const blankWebKitPrivateBody = (code: string, spans: ReadonlyArray<readonly [number, number]>): string => {
	const chars = [...code]
	let changed = false
	for (const match of code.matchAll(/\benum\s+WebKitPrivate\s*\{/g)) {
		const pos = match.index ?? 0
		if (insideString(pos, spans)) continue
		const openBrace = pos + match[0].length - 1
		let depth = 1
		let i = openBrace + 1
		for (; i < code.length && depth > 0; i++) {
			if (insideString(i, spans)) continue
			if (code[i] === "{") depth++
			else if (code[i] === "}") depth--
		}
		for (let k = openBrace; k < i; k++) if (chars[k] !== "\n") chars[k] = " "
		changed = true
	}
	return changed ? chars.join("") : code
}

/** Extracts a non-blank plain string literal `"..."` value, or `undefined` if `expr` is not a plain literal. */
const literalString = (expr: string): string | undefined => {
	const match = /^"([^"\\\n]*)"$/.exec(expr.trim())
	const val = match?.[1]
	return val !== undefined && val.trim() !== "" ? val : undefined
}

export interface ScanResult {
	/** Private SPI names guarded by `WebKitPrivate` or declared via `@objc(_webView:...)`. */
	readonly used: ReadonlySet<string>
	/** Unguarded private selectors, raw IMP lookups, or raw KVC accesses found outside `WebKitPrivate`. */
	readonly unguarded: ReadonlyArray<string>
}

/** Scans one Swift source file for private WebKit SPI usage and unguarded accesses. */
export const scanSwift = (source: string): ScanResult => {
	const { code, stringSpans } = lexSwift(source)
	// Everything outside `enum WebKitPrivate { ... }` must go through `WebKitPrivate` helpers.
	const outside = blankWebKitPrivateBody(code, stringSpans)

	// Simple string constants (`let playingKey = "_isPlayingAudio"`) used with `WebKitPrivate`.
	const constants = new Map<string, string>()
	for (const match of outside.matchAll(/\blet\s+([A-Za-z_]\w*)\s*=\s*"([^"\\]+)"/g)) {
		if (insideString(match.index ?? 0, stringSpans)) continue
		if (match[1] && match[2]) constants.set(match[1], match[2])
	}

	const used = new Set<string>()
	const unguarded: Array<string> = []

	// 1. Guarded `WebKitPrivate.<helper>(target, "name" | constant, ...)` calls.
	const helperRe = new RegExp(`\\bWebKitPrivate\\.(${WEBKIT_PRIVATE_HELPERS})\\s*\\(`, "g")
	for (const match of outside.matchAll(helperRe)) {
		const pos = match.index ?? 0
		if (insideString(pos, stringSpans)) continue
		const openParen = pos + match[0].length - 1
		const closeParen = matchingParen(outside, openParen, stringSpans)
		if (closeParen < 0) continue
		const args = splitTopLevelArgs(outside, openParen + 1, closeParen, stringSpans)
		const second = args[1] ?? ""
		const resolved = literalString(second) ?? constants.get(second)
		if (resolved === undefined) {
			unguarded.push(`WebKitPrivate.${match[1]} called with dynamic selector expression \`${second}\``)
		} else if (!PUBLIC_WORKAROUNDS.has(resolved)) {
			used.add(resolved)
		}
	}

	// 2. Direct helper call `WebKitPrivate.removeUserScript(...)`.
	for (const match of outside.matchAll(/\bWebKitPrivate\.removeUserScript\s*\(/g)) {
		if (!insideString(match.index ?? 0, stringSpans)) used.add("_removeUserScript:")
	}

	// 3. Passive private delegate methods (`@objc(_webView:...)`).
	for (const match of outside.matchAll(/@objc\((_webView:[^)]+)\)/g)) {
		if (!insideString(match.index ?? 0, stringSpans) && match[1]) used.add(match[1])
	}

	// 4. Reject ALL `NSSelectorFromString(...)` outside `enum WebKitPrivate`.
	for (const match of outside.matchAll(/\bNSSelectorFromString\s*\(/g)) {
		const pos = match.index ?? 0
		if (insideString(pos, stringSpans)) continue
		const openParen = pos + match[0].length - 1
		const closeParen = matchingParen(outside, openParen, stringSpans)
		const arg = closeParen > openParen ? outside.slice(openParen + 1, closeParen).trim() : ""
		unguarded.push(
			`raw NSSelectorFromString(${arg}) outside WebKitPrivate (route through a WebKitPrivate helper)`,
		)
	}

	// 5. Reject `Selector(...)` and `Selector.init(...)` outside `enum WebKitPrivate` unless allowlisted.
	for (const match of outside.matchAll(/\bSelector(?:\s*\.\s*init)?\s*\(/g)) {
		const pos = match.index ?? 0
		if (insideString(pos, stringSpans)) continue
		const openParen = pos + match[0].length - 1
		const closeParen = matchingParen(outside, openParen, stringSpans)
		if (closeParen < 0) continue
		const inner = unwrapParens(outside.slice(openParen + 1, closeParen))
		const lit = literalString(inner)
		if (lit !== undefined && ALLOWED_PUBLIC_SELECTORS.has(lit)) continue
		unguarded.push(
			`unguarded Selector(${inner}) outside WebKitPrivate (route through a WebKitPrivate helper)`,
		)
	}

	// 5b. Reject contextual `Selector` literals and `.init(...)` (including parenthesized forms like
	//     `: Selector = ("_inspector")`, `: Selector = .init("_inspector")`, `("_inspector") as Selector`,
	//     `["_inspector"] as [Selector]`, `[Selector]`/`[K: Selector]` literals, and `.perform`/`.responds`).
	const scanSelectorArray = (openBracket: number, closeBracket: number, isDict: boolean) => {
		for (const item of splitTopLevelArgs(outside, openBracket + 1, closeBracket, stringSpans)) {
			const val = isDict ? item.slice(item.indexOf(":") + 1).trim() : item.trim()
			const bad = unguardedContextualSelector(val)
			if (bad !== undefined)
				unguarded.push(
					`unguarded typed Selector literal ${bad} outside WebKitPrivate (route through a WebKitPrivate helper)`,
				)
		}
	}

	for (const match of outside.matchAll(/:\s*Selector[?!]?\s*=\s*/g)) {
		const pos = match.index ?? 0
		if (insideString(pos, stringSpans)) continue
		const rhsStart = pos + match[0].length
		let rhs = ""
		if (outside[rhsStart] === '"') {
			let q = rhsStart + 1
			while (q < outside.length && outside[q] !== '"') q += outside[q] === "\\" ? 2 : 1
			if (q < outside.length) rhs = outside.slice(rhsStart, q + 1)
		} else if (outside[rhsStart] === "(") {
			const closeParen = matchingParen(outside, rhsStart, stringSpans)
			if (closeParen > rhsStart) rhs = outside.slice(rhsStart, closeParen + 1)
		} else if (/^\.init\s*\(/.test(outside.slice(rhsStart))) {
			const openParen = outside.indexOf("(", rhsStart)
			const closeParen = matchingParen(outside, openParen, stringSpans)
			if (closeParen > openParen) rhs = outside.slice(rhsStart, closeParen + 1)
		}
		if (rhs === "") continue
		const bad = unguardedContextualSelector(rhs)
		if (bad !== undefined)
			unguarded.push(
				`unguarded typed Selector literal ${bad} outside WebKitPrivate (route through a WebKitPrivate helper)`,
			)
	}
	for (const match of outside.matchAll(/("(?:[^"\\]|\\.)*")\s+as[?!]?\s+Selector\b/g)) {
		const pos = match.index ?? 0
		const rawLit = match[1] ?? ""
		if (insideString(pos + rawLit.length, stringSpans)) continue
		const bad = unguardedContextualSelector(rawLit)
		if (bad !== undefined)
			unguarded.push(
				`unguarded Selector coercion ${bad} as Selector outside WebKitPrivate (route through a WebKitPrivate helper)`,
			)
	}
	for (const match of outside.matchAll(/\)\s+as[?!]?\s+Selector\b/g)) {
		const closeParen = match.index ?? 0
		if (insideString(closeParen, stringSpans)) continue
		const openParen = matchingOpen(outside, closeParen, "(", ")", stringSpans)
		if (openParen < 0) continue
		const prefix = outside.slice(Math.max(0, openParen - 5), openParen)
		const exprStart = prefix.endsWith(".init") ? openParen - 5 : openParen
		const bad = unguardedContextualSelector(outside.slice(exprStart, closeParen + 1))
		if (bad !== undefined)
			unguarded.push(
				`unguarded Selector coercion ${bad} as Selector outside WebKitPrivate (route through a WebKitPrivate helper)`,
			)
	}
	for (const match of outside.matchAll(/:\s*\[([^\]]*)\]\s*=\s*\[/g)) {
		const pos = match.index ?? 0
		if (insideString(pos, stringSpans)) continue
		const elemType = (match[1] ?? "").trim()
		if (!/\bSelector[?!]?$/.test(elemType)) continue
		const openBracket = pos + match[0].length - 1
		const closeBracket = matchingClose(outside, openBracket, "[", "]", stringSpans)
		if (closeBracket < 0) continue
		scanSelectorArray(openBracket, closeBracket, elemType.includes(":"))
	}
	for (const match of outside.matchAll(/\]\s+as[?!]?\s+\[([^\]]*)\]/g)) {
		const closeBracket = match.index ?? 0
		if (insideString(closeBracket, stringSpans)) continue
		const elemType = (match[1] ?? "").trim()
		if (!/\bSelector[?!]?$/.test(elemType)) continue
		const openBracket = matchingOpen(outside, closeBracket, "[", "]", stringSpans)
		if (openBracket < 0) continue
		scanSelectorArray(openBracket, closeBracket, elemType.includes(":"))
	}
	for (const match of outside.matchAll(/\.(perform|responds)\s*\(/g)) {
		const pos = match.index ?? 0
		if (insideString(pos, stringSpans)) continue
		const openParen = pos + match[0].length - 1
		const closeParen = matchingParen(outside, openParen, stringSpans)
		if (closeParen < 0) continue
		const args = splitTopLevelArgs(outside, openParen + 1, closeParen, stringSpans)
		const selArg =
			match[1] === "responds"
				? args
						.find((a) => /^to\s*:/.test(a))
						?.replace(/^to\s*:/, "")
						.trim()
				: args[0]?.trim()
		if (selArg === undefined) continue
		const bad = unguardedContextualSelector(selArg)
		if (bad !== undefined)
			unguarded.push(
				`unguarded Selector literal ${bad} in .${match[1]}(...) outside WebKitPrivate (route through a WebKitPrivate helper)`,
			)
	}

	// 6. Reject direct ObjC runtime IMP lookups outside `enum WebKitPrivate`.
	for (const match of outside.matchAll(
		/\b(?:class_getInstanceMethod|class_getMethodImplementation)\s*\(|\.method\s*\(\s*for\s*:/g,
	)) {
		if (!insideString(match.index ?? 0, stringSpans))
			unguarded.push(`raw IMP lookup \`${match[0].trim()}\` outside WebKitPrivate`)
	}

	// 7. Reject `.value(forKey:|forKeyPath:)` and `.setValue(..., forKey:|forKeyPath:)` outside `WebKitPrivate`.
	for (const match of outside.matchAll(/\.(value|setValue)\s*\(/g)) {
		const pos = match.index ?? 0
		if (insideString(pos, stringSpans)) continue
		const openParen = pos + match[0].length - 1
		const closeParen = matchingParen(outside, openParen, stringSpans)
		if (closeParen < 0) continue
		const args = splitTopLevelArgs(outside, openParen + 1, closeParen, stringSpans)
		const keyArg = args.find((arg) => /^forKey(?:Path)?\s*:/.test(arg))
		if (keyArg === undefined) continue
		const isKeyPath = /^forKeyPath\s*:/.test(keyArg)
		const expr = keyArg.replace(/^forKey(?:Path)?\s*:/, "").trim()
		const lit = literalString(expr)
		const resolved = lit ?? constants.get(expr)
		if (!isKeyPath && match[1] === "value" && lit !== undefined && ALLOWED_PUBLIC_KVC.has(lit)) continue
		const label = resolved !== undefined ? `"${resolved}"` : `\`${expr}\``
		const kind = isKeyPath ? "forKeyPath" : "forKey"
		unguarded.push(`raw KVC ${kind} ${label} (use WebKitPrivate typed IMP helper instead)`)
	}

	return { used, unguarded }
}

/** Extracts the documented private WebKit SPI names from the table in `docs/engines.md`. */
export const documentedSpi = (markdown: string): ReadonlySet<string> => {
	const found = new Set<string>()
	const lines = markdown.split("\n")
	let inTable = false
	for (const line of lines) {
		if (/^\|\s*Private name\s*\|/.test(line)) {
			inTable = true
			continue
		}
		if (!inTable) continue
		if (!line.trim().startsWith("|")) break
		if (/^\|\s*-+/.test(line)) continue
		const firstCell = line.split("|")[1] ?? ""
		for (const match of firstCell.matchAll(/`([^`]+)`/g)) {
			if (match[1]) found.add(match[1])
		}
	}
	return found
}

/** Returns all mismatches between `files` (Swift sources by filename) and `docs` (`docs/engines.md`). */
export const problems = (
	files: ReadonlyArray<{ readonly name: string; readonly source: string }>,
	docs: string,
): ReadonlyArray<string> => {
	const issues: Array<string> = []
	const allUsed = new Set<string>()
	for (const file of files) {
		const scanned = scanSwift(file.source)
		for (const name of scanned.used) allUsed.add(name)
		for (const err of scanned.unguarded) issues.push(`${file.name}: ${err}`)
	}
	const documented = documentedSpi(docs)
	if (documented.size === 0) issues.push("docs/engines.md: could not find the `| Private name |` SPI table")
	for (const name of [...allUsed].toSorted()) {
		if (!documented.has(name))
			issues.push(`private WebKit SPI \`${name}\` is used in code but missing from docs/engines.md`)
	}
	for (const name of [...documented].toSorted()) {
		if (!allUsed.has(name))
			issues.push(`docs/engines.md lists \`${name}\`, which is not used in apps/shell/native/webkit/`)
	}
	return issues
}

if (import.meta.main) {
	process.chdir(fileURLToPath(new URL("../", import.meta.url)))
	const dir = "apps/shell/native/webkit"
	const files = readdirSync(dir)
		.filter((name) => name.endsWith(".swift"))
		.toSorted()
		.map((name) => ({ name: join(dir, name), source: readFileSync(join(dir, name), "utf8") }))
	const docs = readFileSync("docs/engines.md", "utf8")
	const found = problems(files, docs)
	if (found.length > 0) {
		console.error("webkit-spi: private WebKit SPI usage is out of step with guards or docs/engines.md:")
		for (const issue of found) console.error(`  ${issue}`)
		process.exit(1)
	}
	const count = new Set(files.flatMap((file) => [...scanSwift(file.source).used])).size
	console.log(`webkit-spi: ${count} private WebKit SPI names guarded and documented in docs/engines.md`)
}
