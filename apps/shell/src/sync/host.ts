import { Context } from "effect"

export interface SyncPlatform {
	readonly choose: (create: boolean) => Promise<string | undefined>
	readonly protect: (text: string) => Promise<Buffer>
	readonly unlock: (wrapped: Buffer) => Promise<string>
}
export const SyncHost = Context.Reference<SyncPlatform | null>("bark/SyncHost", { defaultValue: () => null })
