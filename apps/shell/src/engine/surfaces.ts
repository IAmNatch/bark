/**
 * How engines share one window. Each view an adapter makes is registered with its surface: composited, drawn
 * by the window's own compositor (Electron's views), or native, a view a host puts over that compositor (the
 * embedded WKWebView, another engine's). The window keeps one order for all of them, the order the browser
 * lays out, and tells each native host where its views go in it and where to leave holes for the
 * composited views above them. Nothing here asks which engine a view is in.
 */
import type { HostWindow, View } from "@bark/engine"
import { Data } from "effect"
import { type Hole, holesOf, type Placement } from "./holes.ts"

/** A host of native views over the window's compositor: an engine's addon or its own process. */
export interface NativeSurfaceHost {
	/**
	 * Orders the host's views in `window`, bottom first, each with the holes it leaves for the composited
	 * views above it. A view of the host's left out is taken out of the window.
	 */
	readonly stack: (
		window: HostWindow,
		surfaces: ReadonlyArray<{ readonly nativeId: number; readonly holes: ReadonlyArray<Hole> }>,
	) => void
}

export type Surface = Data.TaggedEnum<{
	/** Drawn by the window's compositor, where its placement says. */
	Composited: { readonly placement: Placement }
	/** A native view of `host`'s, by the host's own id for it. */
	Native: { readonly host: NativeSurfaceHost; readonly nativeId: number }
}>
export const Surface = Data.taggedEnum<Surface>()

const surfaces = new WeakMap<View, Surface>()

/** Registers the view's surface, as the adapter that made it knows it. */
export const registerSurface = (view: View, surface: Surface): View => {
	surfaces.set(view, surface)
	return view
}

/** A view with no surface registered is the window's own: composited, with no known placement. */
const surfaceOf = (view: View): Surface | undefined => surfaces.get(view)

const isNative = (view: View) => surfaceOf(view)?._tag === "Native"

const placementListeners = new Set<(view: View) => void>()

/**
 * The composited view, keeping its placement as the browser lays it out, so the native surfaces under it
 * leave a hole where it is.
 */
export const composited = (view: View): View => {
	const placement: Placement = { x: 0, y: 0, width: 0, height: 0, radius: 0, visible: true }
	const changed = () => {
		for (const tell of placementListeners) tell(wrapped)
	}
	const wrapped: View = {
		...view,
		setBounds: (bounds) => {
			view.setBounds(bounds)
			Object.assign(placement, bounds)
			changed()
		},
		setVisible: (visible) => {
			view.setVisible(visible)
			placement.visible = visible
			changed()
		},
		setBorderRadius: (radius) => {
			view.setBorderRadius(radius)
			placement.radius = radius
			changed()
		},
	}
	return registerSurface(wrapped, Surface.Composited({ placement }))
}

/**
 * The window, keeping one order for every engine's views: composited ones are added to `base` in that
 * order, and each native host is told of its own after every change.
 */
export const mixedWindow = (base: HostWindow): HostWindow => {
	const views: View[] = []
	/** Every host that had a view here, told again when it has none, so its last one goes. */
	const hosts = new Set<NativeSurfaceHost>()
	const sync = () => {
		if (base.isDestroyed()) return void placementListeners.delete(resyncLater)
		const shown = views.map((view) => ({ view, surface: surfaceOf(view) }))
		const holes = holesOf(
			shown.map(({ surface }) =>
				surface?._tag === "Native"
					? { native: true, placement: undefined }
					: { native: false, placement: surface?.placement },
			),
		)
		const byHost = new Map<NativeSurfaceHost, Array<{ nativeId: number; holes: ReadonlyArray<Hole> }>>()
		shown.forEach(({ surface }, index) => {
			if (surface?._tag !== "Native") return
			hosts.add(surface.host)
			const list = byHost.get(surface.host) ?? []
			list.push({ nativeId: surface.nativeId, holes: holes[index] ?? [] })
			byHost.set(surface.host, list)
		})
		for (const host of hosts) host.stack(base, byHost.get(host) ?? [])
	}
	// A layout moves several views at once: their holes follow once it is done.
	let pending = false
	const resyncLater = (view: View) => {
		if (pending || !views.includes(view)) return
		pending = true
		queueMicrotask(() => {
			pending = false
			sync()
		})
	}
	placementListeners.add(resyncLater)
	return {
		...base,
		views: () => [...views],
		addView: (view, index) => {
			const at = views.indexOf(view)
			if (at >= 0 && at === (index ?? views.length - 1)) return
			if (at >= 0) views.splice(at, 1)
			const target = index ?? views.length
			views.splice(target, 0, view)
			if (!isNative(view))
				base.addView(view, views.slice(0, target).filter((each) => !isNative(each)).length)
			sync()
		},
		removeView: (view) => {
			const at = views.indexOf(view)
			if (at < 0) return
			views.splice(at, 1)
			if (!isNative(view)) base.removeView(view)
			sync()
		},
	}
}
