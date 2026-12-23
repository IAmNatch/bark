import { button, element, type PageContext } from "../document.ts"

// A little lookout over the Tagus. The drawing is static; only its pose changes.
const park = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 330" role="img" aria-label="Pingo the corgi and his tennis ball above the river in Lisbon">
<defs>
 <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#98d9ef"/><stop offset="1" stop-color="#fff5ce"/></linearGradient>
 <g id="tree"><path d="M-5 0L-3-58H3L5 0" fill="#774739"/><path d="M0-102Q-19-64-25-25Q0-18 25-25Q18-61 0-102" fill="#276756"/><path d="M0-102Q16-33-12-23Q13-21 25-25Q18-61 0-102" fill="#1b5449"/></g>
 <g id="flower" fill="#fffadc"><circle cy="-4" r="4"/><circle cx="-4" r="4"/><circle cy="4" r="4"/><circle cx="4" r="4"/><circle r="3.5" fill="#f3a91a"/></g>
 <g id="eye"><ellipse rx="7" ry="9" fill="#312629"/><circle cx="-2" cy="-3" r="2" fill="white"/></g>
</defs>
<path fill="url(#sky)" d="M0 0H640V330H0Z"/>
<circle cx="494" cy="72" r="44" fill="#fff6b8"/>
<path fill="#fffdf3" d="M60 80Q65 63 89 65C100 33 139 33 149 64Q175 61 181 80ZM410 100Q418 88 434 90C440 71 472 71 479 90Q503 88 506 100Z"/>
<path fill="#89bdb0" d="M0 136Q80 114 170 151T360 153T640 125V225H0"/>
<path fill="#61b2c3" d="M0 165H640V235H0Z"/>
<path stroke="#e8fff9" stroke-linecap="round" stroke-width="3" d="M99 181h36m-12 9h43m290-4h39m-21 9h54m-362-20h16"/>
<g fill="none" stroke="#c06243">
 <path stroke-width="5" d="M158 183V85M427 176V114M0 142L640 154"/>
 <path stroke-width="2.4" d="M0 135Q77 139 158 89Q302 181 427 115Q518 168 640 112M125 109V142M196 111V145M399 128V149M457 130V149M503 140V151M565 136V152"/>
</g>
<path fill="#4a9071" d="M0 136Q210 230 351 209T640 160V303H0"/>
<path fill="#97c85d" d="M0 235Q300 175 640 223V330H0"/>
<path fill="#7fb153" d="M0 245Q190 289 350 250T640 261V330H0"/>
<use href="#tree" x="48" y="215"/><use href="#tree" transform="translate(96 214) scale(.74)"/><use href="#tree" transform="translate(578 214) scale(1.33)"/>
<g fill="none" stroke="#568f46" stroke-linecap="round" stroke-width="4">
 <path d="M79 267l-5-7m12 7l4-9M515 289l-4-7m11 7l4-9M172 238l-3-5m10 5l5-8M471 245l4-7"/>
</g>
<use href="#flower" x="124" y="290"/><use href="#flower" x="533" y="236"/><use href="#flower" x="183" y="272"/><use href="#flower" x="573" y="302"/>
<ellipse cx="325" cy="284" rx="96" ry="11" fill="#49874b" opacity=".8"/>
<g class="puppy" fill="#de7736">
 <g class="tail"><path d="M363 242Q398 257 422 214C456 238 404 294 361 266"/><path fill="#fff9de" d="M397 242Q410 235 422 214Q443 229 427 252Q413 244 397 242"/></g>
 <path d="M266 271C238 264 260 219 281 201Q320 177 359 201C384 215 402 267 372 271Z"/>
 <path fill="#fff7df" d="M258 276Q261 260 276 263L281 217H359L365 263Q382 260 383 276Q374 286 346 277Q320 287 291 277Q264 284 258 276"/>
 <path fill="none" stroke="#ddba91" stroke-width="2" d="M282 243l-2 23m78-23l2 23"/>
 <path fill="#fff7df" d="M276 285Q274 258 305 269Q322 288 301 289Q280 292 276 285M364 285Q366 258 335 269Q318 288 339 289Q360 292 364 285"/>
 <g class="scarf"><path d="M260 205Q320 218 380 205L324 259Z" fill="#007980"/><circle cx="322" cy="239" r="6" fill="#ffe384"/></g>
 <g class="head">
 <path d="M249 157C232 137 232 59 252 63Q278 66 302 114L338 114Q365 66 388 63C408 59 408 137 391 157Z"/>
 <path fill="#f6af8a" d="M255 146Q241 83 255 83Q270 84 289 125ZM385 146Q399 83 385 83Q370 84 351 125Z"/>
 <path d="M249 143C261 115 289 103 320 103Q374 102 391 143C424 213 367 229 320 229S218 212 249 143"/>
 <path fill="#fff7df" d="M310 104Q320 102 330 104C310 139 355 190 400 173Q405 229 320 229Q235 229 240 173C285 190 330 139 310 104"/>
 <g class="eyes"><use href="#eye" x="282" y="157"/><use href="#eye" x="358" y="157"/></g>
 <g fill="#ffc985"><ellipse cx="284" cy="137" rx="9" ry="5"/><ellipse cx="356" cy="137" rx="9" ry="5"/></g>
 <g fill="#ee9983"><ellipse cx="268" cy="177" rx="10" ry="5"/><ellipse cx="372" cy="177" rx="10" ry="5"/></g>
 <path fill="#312629" d="M305 172C302 157 338 157 335 172Q320 194 305 172M301 190Q320 199 339 190Q320 224 301 190"/>
 <path fill="#f78882" d="M310 199Q320 195 330 199V205A10 10 0 0 1 310 205Z"/>
 <g class="hat" transform="rotate(-12 320 100)"><path fill="#8356db" d="M282 109L320 24L358 109Q320 121 282 109"/><path fill="#fd9fce" d="M294 82L334 55L340 68L286 104M315 114L349 89L355 103L339 114Z"/><circle cx="320" cy="24" r="12" fill="#ffda54"/></g>
 </g>
</g>
<g class="ball"><circle cx="445" cy="279" r="16" fill="#e1ee5d"/><path d="M432 270q15 0 16 24m-5-31q0 17 17 20" fill="none" stroke="#fffadf" stroke-width="3"/></g>
<path class="heart" fill="#fe5071" d="M414 73C388 53 409 45 414 57C425 44 439 59 414 73"/>
<path class="treat" fill="#ffdb88" stroke="#a96336" stroke-width="2" d="M305 197a5 5 0 1 1 4-6h22a5 5 0 1 1 4 6a5 5 0 1 1-4 5h-22a5 5 0 1 1-4-5"/>
</svg>`

export function dog({ body, navigate, state }: PageContext) {
	const pup = state("park.pingo", () => ({ adopted: false, actions: new Set<string>() }))
	body.classList.add("pingo-park")
	const scene = button("", () => act("pet", "That’s the spot. Right behind the ears!"), "scene")
	scene.ariaLabel = "Scratch Pingo’s ears"
	scene.append(new DOMParser().parseFromString(park, "image/svg+xml").documentElement)
	const heading = element("h2")
	const caption = element("p")
	caption.role = "status"
	const controls = element("div", "pup-actions")
	function draw(message: string) {
		const party = pup.adopted && pup.actions.size === 3
		heading.textContent = party ? "Best friends forever!" : pup.adopted ? "Pingo’s park" : "Meet Pingo"
		caption.textContent = message
		scene.classList.toggle("adopted", pup.adopted)
		scene.classList.toggle("party", party)
		controls.replaceChildren()
		if (!pup.adopted) {
			controls.append(
				button("Adopt Pingo", () => {
					pup.adopted = true
					draw("A new scarf! Try all three activities for a surprise.")
				}),
			)
			return
		}
		for (const [id, label, reply] of [
			["pet", "Pet", "Pingo leans into your hand."],
			["snack", "Give a treat", "Three crumbs. Two seconds. One happy dog."],
			["fetch", "Play fetch", "Pingo brings it back. Again?"],
		] as const) {
			const action = button(label, () => act(id, reply))
			action.dataset.id = id
			action.classList.toggle("tried", pup.actions.has(id))
			controls.append(action)
		}
	}
	function act(id: string, reply: string) {
		const previous = pup.actions.size
		if (pup.adopted) pup.actions.add(id)
		if (previous < 3 && pup.actions.size === 3) draw("Party time! Pingo’s brought his favorite hat.")
		else {
			caption.textContent = reply
			for (const action of controls.querySelectorAll("button"))
				if (action.dataset.id === id) action.classList.add("tried")
		}
		scene.removeAttribute("data-action")
		void scene.offsetWidth
		scene.dataset.action = id
	}
	draw(
		pup.adopted
			? "A wagging tail. A tennis ball. A familiar face."
			: "A very small dog with a very large view of Lisbon.",
	)
	const links = element("div", "dog-links")
	links.append(
		button("Read his diary ↗", () => navigate("https://journal.example/pingo")),
		button("Rádio Alfama ↗", () => navigate("radio")),
	)
	body.append(heading, caption, scene, controls, links)
}
