/** Shared desktop protocol. AppKit and the Windows and Linux adapters implement these requests. */
import { Effect, Option, Schema } from "effect"
import {
	DesktopFailed,
	type DesktopDefinition,
	type MessageBox,
	type SystemMemory,
} from "@bark/engine/desktop"
import { ShaderProblem } from "@bark/protocol"
import { backdropPaint } from "@bark/ui/rune/Styles"
import type { SyncPlatform } from "../sync/host.ts"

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

const decodeAnswer = Schema.decodeUnknownEffect(
	Schema.Struct({ button: Schema.Int, checked: Schema.Boolean }),
)
/** A path, a picture as base64, or the id of what was chosen; `null` for none (dismissed, or nothing). */
const decodePath = Schema.decodeUnknownEffect(Schema.NullOr(Schema.String))

/**
 * The longest the native side takes over what asks nobody (the clipboard, the Trash, a file's or the
 * web's picture): past it the native process is stuck, and the request fails as if it were gone.
 */
export const NATIVE_REQUEST_TIMEOUT = "15 seconds"

/** What the native side said, decoded; what it could not have said is logged, and answered as `orElse`. */
const decoded = <A, B>(
	answer: Effect.Effect<unknown, unknown>,
	decode: (answer: unknown) => Effect.Effect<A, Schema.SchemaError>,
	orElse: () => B,
	what: string,
): Effect.Effect<A | B> =>
	answer.pipe(
		Effect.flatMap((value) =>
			decode(value).pipe(
				Effect.catch((error) =>
					Effect.as(Effect.logWarning(`The native side's ${what} is unreadable`, error), orElse()),
				),
			),
		),
		// The native process is gone, or stuck: it answers as the stand-ins do.
		Effect.orElseSucceed(orElse),
	)

/** A path or nothing, from the native side. */
const pathOf = (answer: Effect.Effect<unknown, unknown>, what: string) =>
	decoded(
		answer,
		(value) => Effect.map(decodePath(value), Option.fromNullishOr),
		() => Option.none<string>(),
		what,
	)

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
	let inFlight = false
	const refresh = () => {
		if (inFlight || now() - asked < MEMORY_SAMPLE_MS) return
		asked = now()
		inFlight = true
		Effect.runFork(
			request({ op: "memory", id: 0 }).pipe(
				Effect.timeoutOrElse({
					duration: NATIVE_REQUEST_TIMEOUT,
					orElse: () => Effect.fail("The native side did not answer memory"),
				}),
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
				Effect.ensuring(
					Effect.sync(() => {
						inFlight = false
					}),
				),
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

/** What the host is told of an alert. */
export const alertOf = (box: MessageBox, checkbox: string | null) => ({
	kind: box.kind,
	message: box.message,
	detail: box.detail ?? "",
	buttons: box.buttons ?? ["OK"],
	defaultButton: box.defaultButton ?? 0,
	cancelButton: box.cancelButton ?? null,
	checkbox,
})

/**
 * `write` sends a line that needs no answer, and `request` one the native side answers: what asks a person
 * however long they take, and anything else within `NATIVE_REQUEST_TIMEOUT`. A request that fails (the
 * native process is gone or stuck) answers as the stand-ins do: the alert's cancel button, no file, no
 * choice; an answer the native side could not have given is logged, and answered so too.
 *
 * `askAtOnce` shows an alert whose asker cannot wait for an answer (`askNow`), in a process of its own
 * (`bark-rune --ask`), and gives what that printed: the button pressed, or nothing when it failed.
 * `imageRequest`, when supplied, handles image decoding and PNG clipboard operations (`pixels`, `thumbnail`,
 * `clipboardPng`) separately from OS dialog/shell requests.
 */
export const nativeDesktop = (
	write: (command: Readonly<Record<string, unknown>>) => void,
	// BOUNDARY: the native side's answer, decoded here.
	request: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown>,
	askAtOnce: (alert: string) => string | undefined = () => undefined,
	imageRequest: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown> = request,
): NativeDesktop => {
	const send = (op: string, fields: Readonly<Record<string, unknown>>) => write({ op, id: 0, ...fields })
	let alerts = 0
	const alert = (box: MessageBox, checkbox: string | null) =>
		Effect.suspend(() => {
			const token = ++alerts
			const cancelled = { button: box.cancelButton ?? 0, checked: false }
			// A person answers in their own time: an alert waits as long as they take.
			return decoded(
				request({ op: "ask", id: 0, token, ...alertOf(box, checkbox) }),
				decodeAnswer,
				() => cancelled,
				"alert's answer",
			).pipe(
				// Nobody waits for the answer any more: the alert goes.
				Effect.onInterrupt(() => Effect.sync(() => send("dismiss", { token }))),
			)
		})
	/** A request nobody is asked about, which the native side answers soon or not at all. */
	const quick = (
		op: string,
		fields: Readonly<Record<string, unknown>>,
		ask: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown> = request,
	) =>
		ask({ op, id: 0, ...fields }).pipe(
			Effect.timeoutOrElse({
				duration: NATIVE_REQUEST_TIMEOUT,
				orElse: () => Effect.fail(`The native side did not answer ${op}`),
			}),
		)
	const done = (
		op: string,
		fields: Readonly<Record<string, unknown>>,
		ask: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown> = request,
	) =>
		quick(op, fields, ask).pipe(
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
		choose: (_, sections) => pathOf(request({ op: "choose", id: 0, sections }), "choice"),
		pickFile: (_, picker) =>
			pathOf(
				request({
					op: "pickFile",
					id: 0,
					title: picker.title,
					message: picker.message,
					button: picker.button,
					extensions: picker.filter.extensions,
				}),
				"file",
			),
		share: (_, url, x, y) => send("share", { value: url, x, y }),
		writePng: (png) => done("clipboardPng", { value: Buffer.from(png).toString("base64") }, imageRequest),
		openPath: (path) => send("openPath", { value: path }),
		reveal: (path) => send("reveal", { value: path }),
		trash: (path) => done("trash", { value: path }),
		thumbnail: (path, size) =>
			pathOf(quick("thumbnail", { value: path, size }, imageRequest), "thumbnail").pipe(
				Effect.map(Option.map((base64) => new Uint8Array(Buffer.from(base64, "base64")))),
			),
		pixels: (image, size) =>
			pathOf(
				quick("pixels", { value: Buffer.from(image).toString("base64"), size }, imageRequest),
				"pixels",
			).pipe(
				Effect.map((answer) =>
					Option.filter(
						Option.map(answer, (base64) => new Uint8Array(Buffer.from(base64, "base64"))),
						// Anything else is no picture of that size.
						(pixels) => pixels.length === size * size * 4,
					),
				),
			),
		...memorySampler(request),
		downloadFinished: (path) => send("downloadFinished", { value: path }),
	}
}

const decodeTexture = Schema.decodeUnknownEffect(
	Schema.Struct({
		problem: Schema.NullOr(ShaderProblem),
		png: Schema.NullOr(Schema.Uint8ArrayFromBase64),
	}),
)

/**
 * A theme's backdrop checked and pictured by the native process (`theme_pictures.rs`), on every platform and
 * in a headless run too: it asks nobody anything. Told what `backdropPaint` tells the window.
 */
export const nativeTexture =
	(
		// BOUNDARY: the native side's answer, decoded here.
		request: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown>,
	): DesktopDefinition["texture"] =>
	(backdrop, picture) => {
		const look = backdropPaint(backdrop)
		return request({
			op: "texture",
			id: 0,
			...(look.shader !== undefined && { shader: look.shader }),
			...(picture && { look }),
		}).pipe(
			Effect.timeoutOrElse({
				duration: NATIVE_REQUEST_TIMEOUT,
				orElse: () => Effect.fail("The native side did not answer texture"),
			}),
			Effect.flatMap(decodeTexture),
			Effect.map(({ problem, png }) => ({ problem, picture: Option.fromNullishOr(png) })),
			Effect.mapError((cause) => new DesktopFailed({ cause })),
		)
	}

/** Decodes a base64 PNG reply from a picture fetch/scale request within `NATIVE_REQUEST_TIMEOUT`. */
export const pictureReply = (answer: Effect.Effect<unknown, unknown>) =>
	pathOf(
		answer.pipe(
			Effect.timeoutOrElse({
				duration: NATIVE_REQUEST_TIMEOUT,
				orElse: () => Effect.fail("The native side did not fetch the picture"),
			}),
		),
		"picture",
	)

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
) => pictureReply(request({ op: "fetchPicture", id: 0, value: url, size: side }))

/**
 * What Bark Sync asks of the host: the folder its vault is in, and its key sealed with a
 * key the system credential store keeps, which never comes here. A request that fails (the native process is gone, the
 * credential store refused) rejects, and the sync says it could not.
 */
export const nativeSync = (
	// BOUNDARY: the native side's answer, decoded here.
	request: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown>,
): SyncPlatform => {
	const text = (fields: Readonly<Record<string, unknown>>) =>
		Effect.runPromise(
			request({ id: 0, ...fields }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.String))),
		)
	return {
		choose: (create) => {
			const title = create
				? "Create Bark Sync inside this folder"
				: "Choose the folder containing Bark Sync"
			return Effect.runPromise(
				request({
					op: "chooseFolder",
					id: 0,
					title,
					message: title,
					button: create ? "Create Bark Sync" : "Join Bark Sync",
					create,
				}).pipe(
					Effect.flatMap(decodePath),
					Effect.map((path) => path ?? undefined),
				),
			)
		},
		protect: async (plain) => Buffer.from(await text({ op: "syncProtect", value: plain }), "base64"),
		unlock: (wrapped) => text({ op: "syncUnlock", value: wrapped.toString("base64") }),
	}
}
