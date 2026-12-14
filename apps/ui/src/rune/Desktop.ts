/**
 * The system services of Bark's desktop contract that AppKit answers under Rune (`native/rune/Desktop.swift`):
 * alerts, the file picker, the share sheet, the Finder, files' pictures, pictures on the clipboard and
 * pictures from the web. Each goes to the native process as one line; what a person answers comes back when
 * they answer.
 */
import { Effect, Option, Schema } from "effect"
import {
	DesktopFailed,
	type DesktopDefinition,
	type MessageBox,
} from "../../../../packages/engine/src/Desktop.ts"

type NativeDesktop = Pick<
	DesktopDefinition,
	| "ask"
	| "askWithCheckbox"
	| "pickFile"
	| "share"
	| "writePng"
	| "openPath"
	| "reveal"
	| "trash"
	| "thumbnail"
	| "downloadFinished"
>

const Answer = Schema.Struct({ button: Schema.Int, checked: Schema.Boolean })
const decodeAnswer = Schema.decodeUnknownOption(Answer)
/** A path, or a picture as base64. */
const decodePath = Schema.decodeUnknownOption(Schema.String)

/**
 * `write` sends a line that needs no answer, and `request` one the native side answers, however long the
 * person takes. A request that fails (the native process is gone) answers as the stand-ins do: the alert's
 * cancel button, no file.
 */
export const nativeDesktop = (
	write: (line: string) => void,
	// BOUNDARY: the native side's answer, decoded here.
	request: (request: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, unknown>,
): NativeDesktop => {
	const send = (op: string, fields: Readonly<Record<string, unknown>>) =>
		write(JSON.stringify({ op, id: 0, ...fields }))
	let alerts = 0
	const alert = (box: MessageBox, checkbox: string | null) =>
		Effect.suspend(() => {
			const token = ++alerts
			const cancelled = { button: box.cancelButton ?? 0, checked: false }
			return request({
				op: "ask",
				id: 0,
				token,
				kind: box.kind,
				message: box.message,
				detail: box.detail ?? "",
				buttons: box.buttons ?? ["OK"],
				defaultButton: box.defaultButton ?? 0,
				cancelButton: box.cancelButton ?? null,
				checkbox,
			}).pipe(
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
		askWithCheckbox: (_, box, checkbox) => alert(box, checkbox),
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
