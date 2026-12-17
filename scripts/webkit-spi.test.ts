import { describe, expect, it } from "vitest"
import { documentedSpi, lexSwift, problems, scanSwift } from "./webkit-spi.ts"

describe("lexSwift", () => {
	it("does not treat // inside URL strings as line comments, and blanks multiline strings", () => {
		const source = [
			'let url = "https://example.com/a//b"; view.perform(Selector(("_secret:")), with: nil)',
			'let js = """',
			"  // comment inside js",
			'  view.setValue(false, forKey: "drawsBackground")',
			'  Selector(("_fake:"))',
			'"""',
			'let after = NSSelectorFromString("_after:")',
		].join("\n")
		const { code } = lexSwift(source)
		expect(code).toContain('Selector(("_secret:"))')
		expect(code).not.toContain('forKey: "drawsBackground"')
		expect(code).not.toContain('"_fake:"')
		expect(code).toContain('NSSelectorFromString("_after:")')
	})

	it("handles nested block comments", () => {
		const source = '/* outer /* inner */ still comment Selector(("_x:")) */ let ok = 1'
		const { code } = lexSwift(source)
		expect(code).not.toContain("_x:")
		expect(code).toContain("let ok = 1")
	})
})

describe("scanSwift", () => {
	it("finds guarded WebKitPrivate helpers, constants and private @objc delegates", () => {
		const source = `
private let playingKey = "_isPlayingAudio"
enum WebKitPrivate {
  static func answers(_ o: NSObject, _ name: String) -> Bool {
    o.responds(to: NSSelectorFromString(name))
  }
}
func f() {
  guard WebKitPrivate.answers(view, playingKey) else { return }
  WebKitPrivate.setBool(view, "_setDrawsBackground:", false)
  let _ = WebKitPrivate.object(node, "childFrames")
  WebKitPrivate.callBlock(view, "closeAllMediaPresentationsWithCompletionHandler:", done)
  let _ = action.value(forKey: "sourceFrame")
  let undo = Selector(("undo:"))
  // WebKitPrivate.setBool(view, "_commentedOut:", true)
}
@objc(_webView:contextMenuDidCreateDownload:)
func contextMenu() {}
`
		const result = scanSwift(source)
		expect([...result.used].toSorted()).toEqual([
			"_isPlayingAudio",
			"_setDrawsBackground:",
			"_webView:contextMenuDidCreateDownload:",
			"childFrames",
		])
		expect(result.unguarded).toEqual([])
	})

	it("rejects all five review-reproduced unguarded SPI patterns", () => {
		// 1. Unguarded selector invocation even when another function in the same file guards that selector.
		const sameFile = `
func good() { WebKitPrivate.setBool(view, "_setDrawsBackground:", false) }
func bad() {
  let sel = NSSelectorFromString("_setDrawsBackground:")
  view.perform(Selector(("_setDrawsBackground:")), with: nil)
}
`
		expect(scanSwift(sameFile).unguarded).toEqual([
			'raw NSSelectorFromString("_setDrawsBackground:") outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded Selector("_setDrawsBackground:") outside WebKitPrivate (route through a WebKitPrivate helper)',
		])

		// 2. Raw KVC access via a constant or dynamic expression.
		const constKvc = `
private let pidKey = "_webProcessIdentifier"
func bad(_ dynamicKey: String) {
  let _ = view.value(forKey: pidKey)
  let _ = view.value(forKey: dynamicKey)
}
`
		expect(scanSwift(constKvc).unguarded).toEqual([
			'raw KVC forKey "_webProcessIdentifier" (use WebKitPrivate typed IMP helper instead)',
			"raw KVC forKey `dynamicKey` (use WebKitPrivate typed IMP helper instead)",
		])

		// 3. Nested-parenthesis KVC call (`NSNumber(value: 2)`).
		const nestedKvc = `
func bad() {
  view.setValue(NSNumber(value: 2), forKey: "overrideDeviceScaleFactor")
}
`
		expect(scanSwift(nestedKvc).unguarded).toEqual([
			'raw KVC forKey "overrideDeviceScaleFactor" (use WebKitPrivate typed IMP helper instead)',
		])

		// 4. Unguarded call following a URL string (`https://...`) on the same line.
		const afterUrl = `let u = "https://example.com"; view.setValue(false, forKey: "drawsBackground")`
		expect(scanSwift(afterUrl).unguarded).toEqual([
			'raw KVC forKey "drawsBackground" (use WebKitPrivate typed IMP helper instead)',
		])

		// 5. Multiline string (`"""..."""`) containing slashes/code followed by an unguarded call.
		const afterMultiline = [
			'let s = """',
			"  https://example.com",
			"  /* not a comment",
			'  Selector(("_ignored:"))',
			'"""',
			'let _ = view.value(forKey: "_inspector")',
		].join("\n")
		expect(scanSwift(afterMultiline).unguarded).toEqual([
			'raw KVC forKey "_inspector" (use WebKitPrivate typed IMP helper instead)',
		])
	})

	it("rejects direct runtime IMP lookups outside WebKitPrivate", () => {
		const source = `
func bad() {
  let _ = class_getMethodImplementation(type(of: view), sel)
  let _ = view.method(for: sel)
}
`
		expect(scanSwift(source).unguarded).toEqual([
			"raw IMP lookup `class_getMethodImplementation(` outside WebKitPrivate",
			"raw IMP lookup `.method(for:` outside WebKitPrivate",
		])
	})

	it("rejects all six executable Swift bypass forms (interpolations, keyPaths, Selector.init, typed Selector literals, decoy WebKitPrivate string)", () => {
		// 1. Standard string interpolation `\(...)`.
		const stdInterp = `let text = "\\(String(describing: view.value(forKey: "_inspector")))"`
		expect(scanSwift(stdInterp).unguarded).toEqual([
			'raw KVC forKey "_inspector" (use WebKitPrivate typed IMP helper instead)',
		])

		// 2. Raw string interpolation `\##(...)`.
		const rawInterp = `let raw = ##"item \\##(view.value(forKey: "_inspector"))"##`
		expect(scanSwift(rawInterp).unguarded).toEqual([
			'raw KVC forKey "_inspector" (use WebKitPrivate typed IMP helper instead)',
		])

		// 3. KVC keyPath access (`value(forKeyPath:)` and `setValue(_:forKeyPath:)`).
		const keyPath = `
func bad() {
  let _ = view.value(forKeyPath: "_inspector")
  view.setValue(true, forKeyPath: "_drawsBackground")
  action.setValue(nil, forKey: "sourceFrame")
}
`
		expect(scanSwift(keyPath).unguarded).toEqual([
			'raw KVC forKeyPath "_inspector" (use WebKitPrivate typed IMP helper instead)',
			'raw KVC forKeyPath "_drawsBackground" (use WebKitPrivate typed IMP helper instead)',
			'raw KVC forKey "sourceFrame" (use WebKitPrivate typed IMP helper instead)',
		])

		// 4. `Selector.init(...)`.
		const selectorInit = `
let s1 = Selector.init("_inspector")
let s2 = Selector.init(("_setDrawsBackground:"))
`
		expect(scanSwift(selectorInit).unguarded).toEqual([
			'unguarded Selector("_inspector") outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded Selector("_setDrawsBackground:") outside WebKitPrivate (route through a WebKitPrivate helper)',
		])

		// 5. Typed `Selector` string literals (`: Selector = "..."`, `as Selector`, `[Selector]`, `.perform("...")`).
		const typedSelector = `
let selector: Selector = "_inspector"
let coerced = "_setDrawsBackground:" as Selector
let list: [Selector] = ["_mediaMutedState"]
view.perform("_secret:")
`
		expect(scanSwift(typedSelector).unguarded).toEqual([
			'unguarded typed Selector literal "_inspector" outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded Selector coercion "_setDrawsBackground:" as Selector outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded typed Selector literal "_mediaMutedState" outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded Selector literal "_secret:" in .perform(...) outside WebKitPrivate (route through a WebKitPrivate helper)',
		])

		// 6. A string literal containing `"enum WebKitPrivate {"` must NOT blank subsequent unrelated code.
		const decoyBoundary = `
let label = "enum WebKitPrivate {"
func bad() {
  let _ = view.value(forKey: "_inspector")
}
enum WebKitPrivate {
  static func ok(_ o: NSObject) -> Bool { o.responds(to: NSSelectorFromString("_ok")) }
}
`
		expect(scanSwift(decoyBoundary).unguarded).toEqual([
			'raw KVC forKey "_inspector" (use WebKitPrivate typed IMP helper instead)',
		])
	})

	it("rejects parenthesized and contextual Selector forms (.init, parens, array coercions, perform/responds)", () => {
		const source = `
let s1: Selector = .init("_inspector")
let s2: Selector = ("_setDrawsBackground:")
let s3 = ["_mediaMutedState"] as [Selector]
let s4 = ("_webProcessIdentifier") as Selector
view.perform(("_secret:"))
view.responds(to: ("_hidden:"))
`
		expect(scanSwift(source).unguarded).toEqual([
			'unguarded typed Selector literal "_inspector" outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded typed Selector literal "_setDrawsBackground:" outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded Selector coercion "_webProcessIdentifier" as Selector outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded typed Selector literal "_mediaMutedState" outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded Selector literal "_secret:" in .perform(...) outside WebKitPrivate (route through a WebKitPrivate helper)',
			'unguarded Selector literal "_hidden:" in .responds(...) outside WebKitPrivate (route through a WebKitPrivate helper)',
		])
	})
})

describe("documentedSpi and problems", () => {
	const docs = `
Some intro

| Private name | Used for | Without it |
| --- | --- | --- |
| \`_setDrawsBackground:\` | Transparent | White |
| \`_frames:\` (\`childFrames\`, \`info\`) | Frames | Main only |

Trailing text
`

	it("parses all backtick names from the first column of the SPI table", () => {
		expect([...documentedSpi(docs)].toSorted()).toEqual([
			"_frames:",
			"_setDrawsBackground:",
			"childFrames",
			"info",
		])
	})

	it("passes when code and docs agree, and reports missing or stale entries", () => {
		expect(
			problems(
				[
					{
						name: "A.swift",
						source: `
WebKitPrivate.setBool(v, "_setDrawsBackground:", true)
_ = WebKitPrivate.callObjectCompletion(v, "_frames:") { _ in }
_ = WebKitPrivate.object(n, "childFrames")
_ = WebKitPrivate.object(n, "info")
`,
					},
				],
				docs,
			),
		).toEqual([])

		expect(
			problems(
				[
					{
						name: "A.swift",
						source: `
WebKitPrivate.setBool(v, "_setDrawsBackground:", true)
WebKitPrivate.setBool(v, "_undocumented:", true)
`,
					},
				],
				docs,
			),
		).toEqual([
			"private WebKit SPI `_undocumented:` is used in code but missing from docs/engines.md",
			"docs/engines.md lists `_frames:`, which is not used in apps/shell/native/webkit/",
			"docs/engines.md lists `childFrames`, which is not used in apps/shell/native/webkit/",
			"docs/engines.md lists `info`, which is not used in apps/shell/native/webkit/",
		])
	})
})
