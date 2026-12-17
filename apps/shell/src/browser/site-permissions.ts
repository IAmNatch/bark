/**
 * Site permissions as the browser has them: what each profile decided for each origin (Settings and the
 * site controls), a site's requests answered at once from that or held for the permission prompt in its
 * tab (`prompts.ts`), the person's answers, and the engine's checks.
 */
import type { Page, PermissionRequest } from "@bark/engine"
import type {
	PermissionPrompt,
	PermissionSetting,
	PromptAnswer,
	PromptId,
	SitePermission,
	TabId,
} from "@bark/protocol"
import { Effect, Match } from "effect"
import { live, type OpenTab, type Profile } from "../browser-model.ts"
import {
	appNameOf,
	appSchemeOf,
	type Decision,
	originOf,
	undecided,
	verdictFor,
	withAnswer,
	withSetting,
} from "../permissions.ts"
import { makePrompts } from "../prompts.ts"
import type { CommandHandlers } from "./commands.ts"

export interface SitePermissionsOptions {
	/** The profile on screen. */
	readonly profile: () => Profile
	readonly tabs: ReadonlyMap<TabId, OpenTab>
	readonly tabIdOf: (contents: Page) => TabId | undefined
	/** The tab on screen, which shows its prompt. */
	readonly shownTab: () => OpenTab | undefined
	readonly active: () => Page | undefined
	/** The profile a page belongs to. */
	readonly ownerOf: (contents: Page) => Profile
	readonly tearingDown: () => boolean
	/** Writes `owner`'s decisions. */
	readonly save: (owner: Profile, next: ReadonlyArray<Decision>) => void
	/** Shows the prompt the tab on screen waits on, or closes it (`syncPrompt` in `browser.ts`). */
	readonly syncPrompt: () => void
	readonly publish: () => void
}

export const makeSitePermissions = (options: SitePermissionsOptions) => {
	const { tabs, syncPrompt } = options
	const prompts = makePrompts()

	/** What the page in the tab was allowed once, for `verdictFor` and `undecided`. */
	const grantedOnceIn =
		(tab: TabId | undefined, origin: string | null) =>
		(permission: SitePermission): boolean =>
			tab !== undefined && origin !== null && prompts.grantedOnce(tab, origin, permission)

	/** What the shown tab's first request still asks, for the prompt; `null` when it waits for nothing. */
	const shown = (): PermissionPrompt | null => {
		const tab = options.shownTab()
		const request = tab === undefined ? undefined : prompts.first(tab.id)
		if (request === undefined) return null
		const { id, origin, embedder, link } = request
		const permissions = undecided(
			options.profile().decisions,
			origin,
			request.permissions,
			grantedOnceIn(request.tab, origin),
		)
		return { id, origin, embedder, permissions, link }
	}

	/**
	 * Answers every waiting request that no longer needs anyone: an answer remembered for its origin, a
	 * page allowed once, or the site controls deciding it while it waited.
	 */
	const settle = () => {
		prompts.settle((request) => {
			const owner = tabs.get(request.tab)?.profile
			if (owner === undefined) return false
			return Match.value(
				verdictFor(
					owner.decisions,
					request.origin,
					request.permissions,
					grantedOnceIn(request.tab, request.origin),
				),
			).pipe(
				Match.when("Allow", () => true),
				Match.when("Block", () => false),
				Match.when("Ask", () => undefined),
				Match.exhaustive,
			)
		})
		syncPrompt()
	}

	const save = (next: ReadonlyArray<Decision>, owner = options.profile()) => {
		owner.decisions = next
		// The Private profile's last only as long as it does.
		if (!owner.private) options.save(owner, next)
		// A request waiting on what was just decided has its answer.
		settle()
		options.publish()
	}

	/** Whether the tab's page, or a frame still in it, is on `origin`: who asked is still there to answer. */
	const onPage = (tab: TabId, origin: string) => {
		const open = tabs.get(tab)
		const contents = open === undefined ? undefined : live(open)
		return contents !== undefined && contents.frames().some((frame) => originOf(frame.url()) === origin)
	}

	/** Refuses the tab's requests from frames that have left the page (removed, or gone elsewhere). */
	const dropLeftFrames = (tab: TabId) => {
		prompts.settle((request) => (request.tab === tab && !onPage(tab, request.origin) ? false : undefined))
		syncPrompt()
	}

	/**
	 * The person answered the prompt. Allow and Block are remembered for the origin, which settles this
	 * request and any other waiting on the same; Allow Once grants this page; Dismiss refuses this request.
	 */
	const answer = (id: PromptId, given: PromptAnswer) => {
		const request = prompts.get(id)
		const owner = request === undefined ? undefined : tabs.get(request.tab)?.profile
		if (request === undefined || owner === undefined) return
		const { tab, origin } = request
		// A frame that left the page meanwhile is not given anything, least of all for good.
		if (!onPage(tab, origin)) return dropLeftFrames(tab)
		const asking = undecided(owner.decisions, origin, request.permissions, grantedOnceIn(tab, origin))
		Match.value(given).pipe(
			Match.whenOr("Allow", "Block", (setting) =>
				save(withAnswer(owner.decisions, origin, asking, setting), owner),
			),
			Match.when("AllowOnce", () => prompts.grantOnce(tab, origin, asking)),
			Match.when("Dismiss", () => prompts.dismiss(id)),
			Match.exhaustive,
		)
		settle()
	}

	const ask = (
		owner: Profile,
		{ page: contents, requestingUrl, mainFrame, permissions, link: external }: PermissionRequest,
		respond: (granted: boolean) => void,
	) => {
		// Check the original address before consulting any saved grant, for every engine.
		const scheme = appSchemeOf(external?.url)
		if (permissions.includes("Apps") && scheme === null) return respond(false)
		const link = scheme === null ? null : { scheme, app: appNameOf(external?.app ?? "") }
		const tab = options.tabIdOf(contents)
		const origin = originOf(requestingUrl)
		const verdict = verdictFor(owner.decisions, origin, permissions, grantedOnceIn(tab, origin))
		// Asked again for what this page was refused by a dismissed prompt, it is refused without asking.
		const dismissed =
			tab !== undefined &&
			origin !== null &&
			undecided(owner.decisions, origin, permissions, grantedOnceIn(tab, origin)).every((permission) =>
				prompts.dismissed(tab, origin, permission),
			)
		const immediate = Match.value(verdict).pipe(
			Match.when("Allow", () => true),
			Match.when("Block", () => false),
			// Without a tab to prompt in, or an origin to remember, there is nobody to ask.
			Match.when("Ask", () =>
				tab === undefined || origin === null || dismissed || options.tearingDown()
					? false
					: undefined,
			),
			Match.exhaustive,
		)
		if (immediate !== undefined || tab === undefined || origin === null)
			return respond(immediate === true)
		const page = originOf(contents.url())
		const embedder = !mainFrame && page !== origin ? page : null
		prompts.add({ tab, origin, embedder, permissions, link }, respond)
		syncPrompt()
	}

	/**
	 * A site, or a frame in it, asked for permissions. Blocked or allowed, it has its answer at once;
	 * otherwise it waits for the prompt in its tab, shown when the tab is. Only a tab can show a prompt
	 * and only an origin can be remembered, so a page that is neither (a popup window, a `file:` page) is
	 * refused what is still Ask.
	 */
	const request = (owner: Profile, asked: PermissionRequest) =>
		Effect.callback<boolean>((resume) => {
			ask(owner, asked, (granted) => resume(Effect.succeed(granted)))
		})

	/**
	 * A check only reads a permission, and can be answered only yes or no, not "would ask": so a
	 * permission still at Ask reads as not granted until the site requests it and is allowed.
	 */
	const check = (
		owner: Profile,
		{
			page,
			requestingOrigin,
			permissions,
		}: {
			readonly page: Page | undefined
			readonly requestingOrigin: string
			readonly permissions: ReadonlyArray<SitePermission>
		},
	) => {
		const origin = originOf(requestingOrigin)
		const tab = page === undefined ? undefined : options.tabIdOf(page)
		return verdictFor(owner.decisions, origin, permissions, grantedOnceIn(tab, origin)) === "Allow"
	}

	/** Sets the permission for the site of `contents`, the active tab's unless said, in its profile. */
	const set = (permission: SitePermission, setting: PermissionSetting, contents = options.active()) => {
		const origin = contents === undefined ? null : originOf(contents.url())
		if (contents === undefined || origin === null) return
		const owner = options.ownerOf(contents)
		save(withSetting(owner.decisions, origin, permission, setting), owner)
	}

	/** Escape in the tab's page while its prompt shows: dismisses the prompt; whether there was one. */
	const dismissShown = (tab: TabId) => {
		const first = prompts.first(tab)
		if (first === undefined) return false
		answer(first.id, "Dismiss")
		return true
	}

	const commands: CommandHandlers<"SetSitePermission" | "AnswerPermissionPrompt"> = {
		SetSitePermission: ({ permission, setting }) => set(permission, setting),
		AnswerPermissionPrompt: ({ id, answer: given }) => answer(id, given),
	}

	return {
		/** Whether the tab has a request waiting on its prompt. */
		waiting: (tab: TabId) => prompts.first(tab) !== undefined,
		/** The tab's page went (it closed, slept or navigated): its requests are refused, its grants end. */
		forget: prompts.forget,
		shown,
		save,
		settle,
		dropLeftFrames,
		request,
		check,
		set,
		dismissShown,
		commands,
	}
}
