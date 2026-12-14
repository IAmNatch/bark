/**
 * What a portable host's pages ask that only the browser can answer: who signs in to a server, whether
 * to go on to a site whose certificate is not trusted, whether a link opens in another app, and whether a
 * site may use the camera, the microphone or the location. Each is
 * asked where the Electron host asks it (`SessionHandlers`, `CertificateHandlers`), and the host hears an
 * answer to every one: a refusal when nobody is there to ask.
 */
import type { CertificateHandlers, Page, SessionHandlers } from "@bark/engine"
import { Effect, Option } from "effect"
import { appNameOf, appSchemeOf } from "../../permissions.ts"
import type { Event, PageTransportDefinition } from "./transport.ts"

type Asked<Tag extends Event["_tag"]> = Extract<Event, { readonly _tag: Tag }>

/**
 * `askerOf` is the page with that id and what its profile's session answers, while both are open;
 * `certificates` what the browser said of certificates, once it has (`Engine.handleCertificates`).
 */
export const makeQuestions = (
	transport: PageTransportDefinition,
	run: (effect: Effect.Effect<void>) => void,
	askerOf: (id: number) => { readonly page: Page; readonly handlers: SessionHandlers } | undefined,
	certificates: () => CertificateHandlers | undefined,
) => {
	/** Answers once the person has, and with `refused` if the question itself fails. */
	const ask = <A>(what: string, question: Effect.Effect<A>, answer: (value: A) => void, refused: A) =>
		run(
			question.pipe(
				Effect.tapCause((cause) => Effect.logError(`${what} failed`, cause)),
				Effect.catchCause(() => Effect.succeed(refused)),
				Effect.map(answer),
			),
		)

	const signIn = ({ id, serial, host, realm, proxy }: Asked<"SignIn">) => {
		const asker = askerOf(id)
		const answer = Option.match({
			onNone: () => transport.send({ op: "credentials", id, serial }),
			onSome: ({ username, password }: { readonly username: string; readonly password: string }) =>
				transport.send({ op: "credentials", id, serial, username, password }),
		})
		if (asker === undefined) return answer(Option.none())
		ask(
			"A sign-in request",
			asker.handlers.signIn({ page: asker.page, host, realm, proxy }),
			answer,
			Option.none(),
		)
	}

	const certificate = ({ id, serial, url, error, fingerprint, mainFrame }: Asked<"Certificate">) => {
		const answer = (value: boolean) => transport.send({ op: "trust", id, serial, value })
		const asking = certificates()?.untrusted({ url, error, fingerprint, mainFrame })
		// Nobody to ask is the engine's own answer: the certificate is refused.
		if (asking === undefined || Option.isNone(asking)) return answer(false)
		ask("A certificate question", asking.value, answer, false)
	}

	const external = ({ id, serial, url, app, source, mainFrame }: Asked<"External">) => {
		const answer = (value: boolean) => transport.send({ op: "external", id, serial, value })
		const asker = askerOf(id)
		const scheme = appSchemeOf(url)
		if (asker === undefined || scheme === null) return answer(false)
		ask(
			"A request to open another app",
			asker.handlers.requestPermission({
				page: asker.page,
				requestingUrl: source === "" ? asker.page.url() : source,
				mainFrame,
				permissions: ["Apps"],
				link: { scheme, app: appNameOf(app ?? "") },
			}),
			answer,
			false,
		)
	}

	/**
	 * The page asks for the camera, the microphone or the location: the site's settings answer, or its
	 * tab's prompt (`browser.ts`). A page whose tab or profile is gone is refused.
	 */
	const permission = ({ id, serial, permissions, source, mainFrame }: Asked<"Permission">) => {
		const answer = (value: boolean) => transport.send({ op: "permission", id, serial, value })
		const asker = askerOf(id)
		if (asker === undefined || permissions.length === 0) return answer(false)
		ask(
			"A permission request",
			asker.handlers.requestPermission({
				page: asker.page,
				requestingUrl: source === "" ? asker.page.url() : source,
				mainFrame,
				permissions,
				link: null,
			}),
			answer,
			false,
		)
	}

	return { signIn, certificate, external, permission }
}
