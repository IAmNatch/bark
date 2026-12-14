/**
 * The system services of Bark's desktop contract that AppKit answers under Rune (`native/rune/Desktop.swift`):
 * alerts, the file picker, the share sheet, the Finder, files' pictures, pictures on the clipboard and
 * pictures from the web, images decoded to pixels, and how much memory the Mac and its pages use. Each goes to the native process as one line; what a person answers comes back when
 * they answer.
 */
import { Effect, Option, Schema } from "effect"
import {
	DesktopFailed,
	type DesktopDefinition,
	type MessageBox,
	type SystemMemory,
} from "../../../../packages/engine/src/Desktop.ts"

type NativeDesktop = Pick<
	DesktopDefinition,
	| "ask"
	| "askNow"
	| "askWithCheckbox"
	| "choose"
	| "pickFile"
	| "share"
	| "writePng"
	| "openPath"
	| "reveal"
	| "trash"
	| "thumbnail"
	| "pixels"
	| "memory"
	| "processMemory"
	| "downloadFinished"
>

const Answer = Schema.Struct({ button: Schema.Int, checked: Schema.Boolean })
const decodeAnswer = Schema.decodeUnknownOption(Answer)
/** A path, a picture as base64, or the id of what was chosen. */
const decodePath = Schema.decodeUnknownOption(Schema.String)

/** What the native side measures of memory (`memorySample` in `Desktop.swift`): bytes, by process id. */
const MemorySample = Schema.Struct({
	total: Schema.Finite,
	available: Schema.optional(Schema.Finite),
	processes: Schema.Record(Schema.String, Schema.Finite),
})
const decodeMemory = Schema.decodeUnknownOption(MemorySample)

/** How long a memory sample stands before the next read asks for another. */
const MEMORY_SAMPLE_MS = 10_000

/**
 * The last memory sample, read at once as Memory Saver reads it, and asked for again once it is older than
 * `MEMORY_SAMPLE_MS`: what the next read sees. Until the first comes back there is none.
 */
export const memorySampler = (
	// BOUNDARY: the native side's answer, decoded here.
	request: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown>,
	now: () => number = Date.now,
) => {
	let system: SystemMemory | undefined
	let processes: ReadonlyMap<number, number> = new Map()
	let asked = Number.NEGATIVE_INFINITY
	const refresh = () => {
		if (now() - asked < MEMORY_SAMPLE_MS) return
		asked = now()
		Effect.runFork(
			request({ op: "memory", id: 0 }).pipe(
				Effect.map(decodeMemory),
				Effect.tap((sample) =>
					Effect.sync(() => {
						if (Option.isNone(sample)) return
						const { total, available } = sample.value
						system = available === undefined ? { total } : { total, available }
						processes = new Map(
							Object.entries(sample.value.processes).map(([pid, bytes]) => [
								Number(pid),
								bytes,
							]),
						)
					}),
				),
				Effect.ignore,
			),
		)
	}
	return {
		memory: () => {
			refresh()
			return system
		},
		processMemory: () => {
			refresh()
			return processes
		},
	}
}

/** What AppKit is told of an alert. */
const alertOf = (box: MessageBox, checkbox: string | null) => ({
	kind: box.kind,
	message: box.message,
	detail: box.detail ?? "",
	buttons: box.buttons ?? ["OK"],
	defaultButton: box.defaultButton ?? 0,
	cancelButton: box.cancelButton ?? null,
	checkbox,
})

/**
 * `write` sends a line that needs no answer, and `request` one the native side answers, however long the
 * person takes. A request that fails (the native process is gone) answers as the stand-ins do: the alert's
 * cancel button, no file, no choice.
 *
 * `askAtOnce` shows an alert whose asker cannot wait for an answer (`askNow`), in a process of its own
 * (`bark-rune --ask`), and gives what that printed: the button pressed, or nothing when it failed.
 */
export const nativeDesktop = (
	write: (line: string) => void,
	// BOUNDARY: the native side's answer, decoded here.
	request: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown>,
	askAtOnce: (alert: string) => string | undefined = () => undefined,
): NativeDesktop => {
	const send = (op: string, fields: Readonly<Record<string, unknown>>) =>
		write(JSON.stringify({ op, id: 0, ...fields }))
	let alerts = 0
	const alert = (box: MessageBox, checkbox: string | null) =>
		Effect.suspend(() => {
			const token = ++alerts
			const cancelled = { button: box.cancelButton ?? 0, checked: false }
			return request({ op: "ask", id: 0, token, ...alertOf(box, checkbox) }).pipe(
				Effect.map((answer) => Option.getOrElse(decodeAnswer(answer), () => cancelled)),
				Effect.orElseSucceed(() => cancelled),
				// Nobody waits for the answer any more: the alert goes.
				Effect.onInterrupt(() => Effect.sync(() => send("dismiss", { token }))),
			)
		})
	const done = (op: string, fields: Readonly<Record<string, unknown>>) =>
		request({ op, id: 0, ...fields }).pipe(
			Effect.asVoid,
			Effect.mapError((cause) => new DesktopFailed({ cause })),
		)
	return {
		ask: (_, box) => Effect.map(alert(box, null), ({ button }) => button),
		askNow: (_, box) => {
			const cancel = box.cancelButton ?? 0
			const button = Number.parseInt(askAtOnce(JSON.stringify(alertOf(box, null))) ?? "", 10)
			const count = box.buttons?.length ?? 1
			// A failed alert (-1, or nothing printed) answers as its cancel button.
			return Number.isInteger(button) && button >= 0 && button < count ? button : cancel
		},
		askWithCheckbox: (_, box, checkbox) => alert(box, checkbox),
		choose: (_, sections) =>
			request({ op: "choose", id: 0, sections }).pipe(
				Effect.map(decodePath),
				Effect.orElseSucceed(() => Option.none<string>()),
			),
		pickFile: (_, picker) =>
			request({
				op: "pickFile",
				id: 0,
				title: picker.title,
				message: picker.message,
				button: picker.button,
				extensions: picker.filter.extensions,
			}).pipe(
				Effect.map(decodePath),
				Effect.orElseSucceed(() => Option.none<string>()),
			),
		share: (_, url, x, y) => send("share", { value: url, x, y }),
		writePng: (png) => done("clipboardPng", { value: Buffer.from(png).toString("base64") }),
		openPath: (path) => send("openPath", { value: path }),
		reveal: (path) => send("reveal", { value: path }),
		trash: (path) => done("trash", { value: path }),
		thumbnail: (path, size) =>
			request({ op: "thumbnail", id: 0, value: path, size }).pipe(
				Effect.map((png) =>
					Option.map(decodePath(png), (base64) => new Uint8Array(Buffer.from(base64, "base64"))),
				),
				Effect.orElseSucceed(() => Option.none<Uint8Array>()),
			),
		pixels: (image, size) =>
			request({ op: "pixels", id: 0, value: Buffer.from(image).toString("base64"), size }).pipe(
				Effect.map((answer) =>
					Option.filter(
						Option.map(
							decodePath(answer),
							(base64) => new Uint8Array(Buffer.from(base64, "base64")),
						),
						// Anything else is no picture of that size.
						(pixels) => pixels.length === size * size * 4,
					),
				),
				Effect.orElseSucceed(() => Option.none<Uint8Array>()),
			),
		...memorySampler(request),
		downloadFinished: (path) => send("downloadFinished", { value: path }),
	}
}

/**
 * A picture a page names for what it plays (a media session's artwork), as a PNG in base64 no larger than
 * `side` pixels each way, or none. The native side fetches it as the web shell's own page would: with no
 * profile's cookies, nothing kept on disk, and only as far as a picture's size and a short wait allow.
 */
export const webPicture = (
	// BOUNDARY: the native side's answer, decoded here.
	request: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown>,
	url: string,
	side: number,
) =>
	request({ op: "fetchPicture", id: 0, value: url, size: side }).pipe(
		Effect.map(decodePath),
		Effect.orElseSucceed(() => Option.none<string>()),
	)
