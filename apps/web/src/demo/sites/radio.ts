import { button, element, type PageContext } from "../document.ts"

// A pentatonic scale keeps even a full column in tune. Eight dots make one bar.
const notes = [
	["A", 440],
	["G", 392],
	["E", 329.63],
	["D", 293.66],
	["C", 261.63],
	["Bass", 130.81],
] as const
const presets = [
	["Alfama", 96, ["..x.....", "......x.", ".x.x....", "....x..x", "x....x..", "x...x..."]],
	["Night tram", 120, ["......x.", ".x..x...", "...x...x", "x.x.....", "....x...", "x..x..x."]],
	["Saudade", 78, ["x.......", "..x....x", "x...x...", ".....x..", "...x..x.", "x.....x."]],
] as const

function score(lines: readonly string[]) {
	return lines.map((line) => Array.from(line, (c) => c === "x"))
}

function pluck(audio: AudioContext, frequency: number, at: number) {
	const wave = audio.createOscillator()
	const envelope = audio.createGain()
	wave.type = "triangle"
	wave.frequency.value = frequency
	envelope.gain.setValueAtTime(0, at)
	envelope.gain.linearRampToValueAtTime(0.09, at + 0.013)
	envelope.gain.exponentialRampToValueAtTime(0.0001, at + 0.56)
	wave.connect(envelope).connect(audio.destination)
	wave.start(at)
	wave.stop(at + 0.58)
}

export function radio(ctx: PageContext): void {
	const { body, signal } = ctx
	body.classList.add("radio")
	const song = ctx.state("radio.loop", () => ({
		pattern: score(presets[0][2]),
		tempo: Number(presets[0][1]),
		preset: 0,
	}))
	const deck = element("section", "radio-deck")
	const header = element("header")
	const station = element("div")
	const lamp = element("span", "radio-lamp")
	lamp.setAttribute("aria-live", "polite")
	station.append(element("p", "", "FM  88.4    ∕    LISBOA"), element("h2", "", "Rádio Alfama"), lamp)
	const disc = element("div", "radio-disc")
	disc.setAttribute("aria-hidden", "true")
	header.append(station, disc)
	const matrix = element("div", "radio-grid")
	matrix.role = "group"
	matrix.setAttribute("aria-label", "Sequencer. Use arrow keys to move and Space to toggle a note.")
	let cursor: HTMLButtonElement | undefined
	const cells = notes.map(([note], i) => {
		matrix.append(element("span", "", note))
		return (song.pattern[i] ?? []).map((_, j) => {
			const cell = button("", () => {
				const line = song.pattern[i]
				if (!line) return
				line[j] = !line[j]
				cell.setAttribute("aria-pressed", String(line[j]))
			})
			cell.tabIndex = i === 0 && j === 0 ? 0 : -1
			if (cell.tabIndex === 0) cursor = cell
			cell.onfocus = () => {
				if (cursor) cursor.tabIndex = -1
				cursor = cell
				cell.tabIndex = 0
			}
			cell.onkeydown = (e) => {
				if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
				switch (e.key) {
					case "ArrowRight":
						cells[i]?.[(j + 1) % 8]?.focus()
						break
					case "ArrowLeft":
						cells[i]?.[(j + 7) % 8]?.focus()
						break
					case "ArrowDown":
						cells[(i + 1) % notes.length]?.[j]?.focus()
						break
					case "ArrowUp":
						cells[(i + notes.length - 1) % notes.length]?.[j]?.focus()
						break
					default:
						return
				}
				e.preventDefault()
			}
			cell.title = `${note} · Step ${j + 1}`
			cell.setAttribute("aria-label", cell.title)
			matrix.append(cell)
			return cell
		})
	})

	let audio: AudioContext | undefined
	let timer: number | undefined
	let current = -1
	const indicate = (step: number) => {
		if (current === step) return
		for (const line of cells) {
			line[current]?.classList.remove("current")
			line[step]?.classList.add("current")
		}
		current = step
	}
	const stop = () => {
		window.clearInterval(timer)
		if (audio) void audio.close()
		audio = undefined
		indicate(-1)
		body.classList.remove("playing")
		lamp.textContent = ctx.muted ? "Muted in site controls" : "Off air"
		play.textContent = "▶  Play"
	}
	const start = async () => {
		if (signal.aborted) return
		if (ctx.muted) {
			ctx.notice("Turn on sound in Site Controls first.")
			return
		}
		try {
			const source = new AudioContext()
			audio = source
			await source.resume()
			if (source !== audio || signal.aborted) return
			lamp.textContent = "On air"
			play.textContent = "■  Stop"
			body.classList.add("playing")
			let step = 0
			let at = source.currentTime
			// Schedule against the audio clock so timer jitter doesn't change the beat.
			const tick = () => {
				const now = source.currentTime
				if (at > now + 0.04) return
				at = Math.max(at, now)
				for (const [i, [, hz]] of notes.entries()) {
					if (song.pattern[i]?.[step]) pluck(source, hz, at)
				}
				indicate(step)
				at += 30 / song.tempo
				step = (step + 1) % 8
			}
			tick()
			timer = window.setInterval(tick, 25)
		} catch {
			if (!signal.aborted) {
				stop()
				ctx.notice("Audio is unavailable in this browser.")
			}
		}
	}
	const play = button("", () => (audio ? stop() : void start()), "radio-play")
	stop()
	signal.addEventListener("abort", stop, { once: true })
	document.addEventListener(
		"visibilitychange",
		() => {
			if (document.hidden) stop()
		},
		{ signal },
	)

	const controls = element("div", "radio-controls")
	const tempo = element("input")
	tempo.type = "range"
	tempo.setAttribute("aria-label", "Tempo")
	tempo.min = "60"
	tempo.max = "150"
	const rate = element("output")
	tempo.oninput = () => {
		song.tempo = Number(tempo.value)
		rate.textContent = song.tempo + " BPM"
	}
	controls.append(play, tempo, rate)
	const tracks = element("div", "radio-tracks")
	const lights = () => {
		for (const [i, line] of cells.entries()) {
			for (const [j, cell] of line.entries())
				cell.setAttribute("aria-pressed", String(song.pattern[i]?.[j] ?? false))
		}
		for (const [i, track] of Array.from(tracks.children).entries())
			track.setAttribute("aria-pressed", String(i === song.preset))
		tempo.value = String(song.tempo)
		rate.textContent = song.tempo + " BPM"
	}
	for (const [i, [title, bpm, lines]] of presets.entries()) {
		tracks.append(
			button(title, () => {
				song.preset = i
				song.tempo = bpm
				song.pattern = score(lines)
				lights()
			}),
		)
	}
	const clear = button("Clear", () => {
		song.preset = -1
		for (const line of song.pattern) line.fill(false)
		lights()
	})
	lights()
	controls.append(clear)
	deck.append(header, tracks, matrix, controls)
	body.append(deck)
}
