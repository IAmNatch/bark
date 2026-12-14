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
import type { SyncPlatform } from "../../../shell/src/sync/vault.ts"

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
	| "downloadFinished"
>

const Answer = Schema.Struct({ button: Schema.Int, checked: Schema.Boolean })
const decodeAnswer = Schema.decodeUnknownOption(Answer)
/** A path, a picture as base64, or the id of what was chosen. */
const decodePath = Schema.decodeUnknownOption(Schema.String)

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

/**
 * What Bark Sync asks of the Mac (`Desktop.swift`): the folder its vault is in, and its key sealed with a
 * key the Keychain keeps, which never comes here. A request that fails (the native process is gone, the
 * Keychain refused) rejects, and the sync says it could not.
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
				}).pipe(Effect.map((path) => Option.getOrUndefined(decodePath(path)))),
			)
		},
		protect: async (plain) => Buffer.from(await text({ op: "syncProtect", value: plain }), "base64"),
		unlock: (wrapped) => text({ op: "syncUnlock", value: wrapped.toString("base64") }),
	}
}
