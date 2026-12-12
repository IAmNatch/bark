/** The entire sync allowlist. No serialized browser state or profile files cross this boundary. */
import {
	AddressBarPlace,
	DEFAULT_PROFILE_ID,
	FolderId,
	PRESET_THEMES,
	PRIVATE_THEME_ID,
	ProfileId,
	ProfileIcon,
	Theme,
	ThemeId,
} from "@bark/protocol"
import { Schema } from "effect"

export const DeviceId = Schema.String.check(
	Schema.isPattern(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
)
const PublicId = ProfileId.check(
	Schema.isPattern(
		/^(?:default|[a-f0-9]{8}|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/,
	),
)
const nodeId = Schema.isPattern(/^[a-zA-Z0-9_-]{1,128}$/)
const NodeId = Schema.String.check(nodeId)
const Folder = FolderId.check(nodeId)
const Label = Schema.String.check(Schema.isMaxLength(1024))

/** Embedded credentials, token-bearing links, local files and internal pages stay on this device. */
export const portableUrl = (value: string) => {
	if (value.length > 16384 || !URL.canParse(value)) return false
	const url = new URL(value)
	return (
		(url.protocol === "https:" || url.protocol === "http:") &&
		!url.username &&
		!url.password &&
		![...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some((key) =>
			/token|password|passwd|secret|signature|session|api[_-]?key|credential|^code$|^auth$/i.test(key),
		)
	)
}

export const Item = Schema.TaggedUnion({
	Profile: { id: PublicId, name: Label, icon: ProfileIcon },
	Appearance: { id: PublicId, themeId: ThemeId },
	Theme: { theme: Theme },
	Folder: { profile: PublicId, id: Folder, name: Label, collapsed: Schema.Boolean },
	Pin: { profile: PublicId, id: DeviceId, url: Schema.String, name: Schema.NullOr(Label) },
	Position: {
		profile: PublicId,
		id: NodeId,
		parent: Schema.NullOr(Folder),
		at: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
	},
	AddressBar: { place: AddressBarPlace },
	ConfirmQuit: { confirm: Schema.Boolean },
})
export type Item = typeof Item.Type
export const itemKey = (item: Item) =>
	Item.match(item, {
		Profile: ({ id }) => "profile/" + id,
		Appearance: ({ id }) => "appearance/" + id,
		Theme: ({ theme }) => "theme/" + theme.id,
		Folder: ({ profile, id }) => "folder/" + profile + "/" + id,
		Pin: ({ profile, id }) => "pin/" + profile + "/" + id,
		Position: ({ profile, id }) => "position/" + profile + "/" + id,
		AddressBar: () => "addressBar",
		ConfirmQuit: () => "confirmQuit",
	})

const invalid = () => {
	throw new Error("Invalid sync data")
}
const checkItem = (item: Item) => {
	if (item._tag === "Pin" && !portableUrl(item.url)) invalid()
	if (item._tag === "Appearance" && item.themeId === PRIVATE_THEME_ID) invalid()
	if (
		item._tag === "Theme" &&
		(item.theme.origin === "Preset" ||
			item.theme.id === PRIVATE_THEME_ID ||
			PRESET_THEMES.some((theme) => theme.id === item.theme.id))
	)
		invalid()
}
const checkedItems = Schema.decodeUnknownSync(Schema.Array(Item))
export const validate = (items: ReadonlyArray<Item>) => {
	const checked = checkedItems(items)
	for (const item of checked) checkItem(item)
	if (new Set(checked.map(itemKey)).size !== checked.length) invalid()
	return checked
}

/** Every update and deletion for one logical object shares the same event primary key. */
export const Mutation = Schema.Struct({ key: Schema.String, value: Schema.NullOr(Item) })
export type Mutation = typeof Mutation.Type

const validProfile = Schema.is(PublicId)
const validNode = Schema.is(NodeId)
const validPin = Schema.is(DeviceId)
const validDeletion = (key: string) => {
	const [kind, id, child, ...extra] = key.split("/")
	if (kind === "theme") {
		const themeId = key.slice(6)
		return (
			themeId.length > 0 &&
			themeId !== PRIVATE_THEME_ID &&
			!PRESET_THEMES.some((theme) => theme.id === themeId)
		)
	}
	if (!validProfile(id) || extra.length) return false
	if (kind === "profile") return child === undefined && id !== DEFAULT_PROFILE_ID
	if (kind === "appearance") return child === undefined
	if (kind === "pin") return validPin(child)
	return (kind === "folder" || kind === "position") && validNode(child)
}

export const validateMutation = ({ key, value }: Mutation) => {
	if (value === null) {
		if (!validDeletion(key)) invalid()
	} else {
		checkItem(value)
		if (key !== itemKey(value)) invalid()
	}
}

/** Turn changes since the last successful projection into the smallest set of local events.
 * A new device contributes unmatched objects, adopting matching metadata from the folder.
 */
export const editsSince = (
	before: ReadonlyArray<Item> | undefined,
	current: ReadonlyArray<Item>,
	existing: ReadonlyMap<string, Mutation>,
	retired: ReadonlySet<string>,
) => {
	const prior = new Map(before?.map((item) => [itemKey(item), item]))
	const now = new Map(validate(current).map((item) => [itemKey(item), item]))
	const edits: Array<Mutation> = []
	for (const key of new Set([...prior.keys(), ...now.keys()])) {
		const value = now.get(key) ?? null
		const item = value ?? prior.get(key)
		if (!item || JSON.stringify(prior.get(key)) === JSON.stringify(value)) continue
		const owner =
			"profile" in item
				? item.profile
				: item._tag === "Profile" || item._tag === "Appearance"
					? item.id
					: null
		if (owner && retired.has(owner)) continue
		if (!before && existing.has(key)) continue
		const mutation = { key, value }
		validateMutation(mutation)
		edits.push(mutation)
	}
	return edits
}
