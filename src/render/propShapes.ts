import * as THREE from "three/webgpu";
import type { PropKind } from "../content/props";
import type { Vec3 } from "../sim/vec";
import { bikePieces } from "./bikeShape";
import { coverPieces, junctionPieces } from "./ironShapes";
import { CELLS, type SwatchName, swatch } from "./propPaint";
import {
	type Add,
	board,
	bothSides,
	lying,
	mapped,
	type Piece,
	type PropMaterials,
	part,
	placed,
	plain,
	postUV,
} from "./propPieces";

/**
 * The shapes of the street furniture (everything but cars and vans): each
 * kind a few pieces, each piece in one of the props' materials and with its
 * texture coordinates in a cell of the sheet they all read (`propAtlas`),
 * so a piece's colours and markings come from where it's mapped. All of it
 * inside the prop's box in the simulation, which is all the rest of the game
 * knows of it.
 */

/** Where a street lamp's head is in the lamp (`h`: its half-size). */
export function lampHead(h: Vec3): THREE.Vector3 {
	return new THREE.Vector3(0, h.y - 0.18, 0.82);
}

/**
 * Dents pushed into a drum's side: each where it is round it (`a`, radians), how high (`y`), how far it
 * reaches (`r`) and how deep it goes (`d`), all in metres. The same on every drum: they're drawn as one shape.
 */
const DENTS = [
	{ a: 0.6, y: 0.05, r: 0.13, d: 0.022 },
	{ a: 2.3, y: -0.28, r: 0.1, d: 0.016 },
	{ a: 3.9, y: 0.3, r: 0.12, d: 0.02 },
	{ a: 5.2, y: 0.42, r: 0.09, d: 0.018 },
	{ a: 1.4, y: -0.42, r: 0.08, d: 0.012 },
];

function dented(geo: THREE.BufferGeometry, radius: number, top: number): THREE.BufferGeometry {
	const pos = geo.getAttribute("position") as THREE.BufferAttribute;
	const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
	for (let i = 0; i < pos.count; i++) {
		if (Math.abs(nor.getY(i)) > 0.5) continue;
		const x = pos.getX(i);
		const z = pos.getZ(i);
		const y = pos.getY(i);
		const a = Math.atan2(x, z);
		let push = 0;
		for (const d of DENTS) {
			let da = Math.abs(a - d.a) % (Math.PI * 2);
			if (da > Math.PI) da = Math.PI * 2 - da;
			const s = Math.hypot(da * radius, y - d.y) / d.r;
			if (s < 1) push += d.d * (1 - s * s) ** 2;
		}
		// (None within a couple of centimetres of the ends, where the rims and the lid meet the side.)
		const k = 1 - (push * Math.min(1, Math.max(0, (top - Math.abs(y)) / 0.03))) / radius;
		pos.setXYZ(i, x * k, y, z * k);
	}
	// Worked out again so the dents catch the light, and the seam (two columns of points in one place) made one.
	geo.computeVertexNormals();
	const nor2 = geo.getAttribute("normal") as THREE.BufferAttribute;
	const seam = new Map<string, number[]>();
	for (let i = 0; i < pos.count; i++) {
		if (Math.abs(nor2.getY(i)) > 0.9) continue;
		const key = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
		seam.set(key, [...(seam.get(key) ?? []), i]);
	}
	const n = new THREE.Vector3();
	for (const list of seam.values()) {
		if (list.length < 2) continue;
		n.set(0, 0, 0);
		for (const i of list) n.add(new THREE.Vector3(nor2.getX(i), nor2.getY(i), nor2.getZ(i)));
		n.normalize();
		for (const i of list) nor2.setXYZ(i, n.x, n.y, n.z);
	}
	return geo;
}

/**
 * The pieces of a prop of this kind (`h`: its half-size), each where it sits in the prop. (`open`: as it is once it's been
 * broken open, for what's left standing in the street so: a junction box.)
 */
export function piecesOf(kind: PropKind, h: Vec3, m: PropMaterials, open = false): Piece[] {
	const out: Piece[] = [];
	const add = (geo: THREE.BufferGeometry, material: THREE.Material, shadow = true, ink = true) =>
		out.push({ geo, material, shadow, ink });
	const C = CELLS;
	const foot = -h.y;
	if (kind === "lamp") {
		// A cast base with its door, the post (flyers and stickers at eye level, plain above), a swan-neck arm and a
		// cobra head with the lamp's glass underneath.
		const base = 0.55;
		add(
			mapped(placed(new THREE.CylinderGeometry(0.105, 0.12, base, 12), [0, foot + base / 2, 0]), [
				C.lampBase,
				swatch("darkPaint"),
				swatch("darkPaint"),
			]),
			m.metal,
		);
		add(
			plain(
				placed(new THREE.CylinderGeometry(0.08, 0.105, 0.06, 12, 1, true), [0, foot + base + 0.03, 0]),
				"darkPaint",
			),
			m.metal,
		);
		const lower = 2.6 - base - 0.06;
		const y0 = foot + base + 0.06;
		add(
			postUV(
				C.pole,
				swatch("darkPaint"),
				0,
				2.6,
			)(placed(new THREE.CylinderGeometry(0.075, 0.08, lower, 12, 1, true), [0, y0 + lower / 2, 0]), -foot),
			m.metal,
		);
		const top = h.y - 0.3;
		const upper = top - (y0 + lower);
		add(
			plain(placed(new THREE.CylinderGeometry(0.06, 0.075, upper, 10, 1, true), [0, top - upper / 2, 0]), "darkPaint"),
			m.metal,
		);
		// A band where the two lengths of post are joined, and a cap.
		add(
			plain(placed(new THREE.CylinderGeometry(0.085, 0.085, 0.08, 12, 1, true), [0, y0 + lower, 0]), "darkPaint"),
			m.metal,
		);
		add(
			plain(placed(new THREE.SphereGeometry(0.065, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2), [0, top, 0]), "darkPaint"),
			m.metal,
		);
		const arm = new THREE.CubicBezierCurve3(
			new THREE.Vector3(0, top - 0.12, 0),
			new THREE.Vector3(0, h.y - 0.02, 0),
			new THREE.Vector3(0, h.y - 0.04, 0.45),
			new THREE.Vector3(0, h.y - 0.13, 0.7),
		);
		add(plain(new THREE.TubeGeometry(arm, 8, 0.032, 5, false), "darkPaint"), m.metal);
		const head = lampHead(h);
		const hood = new THREE.SphereGeometry(0.2, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2);
		hood.scale(0.78, 0.42, 1.35);
		add(plain(placed(hood, [head.x, head.y + 0.01, head.z]), "darkPaint"), m.metal);
		const under = new THREE.CircleGeometry(0.2, 14).rotateX(Math.PI / 2);
		under.scale(0.78, 1, 1.35);
		add(plain(placed(under, [head.x, head.y + 0.01, head.z]), "black"), m.metal);
		// The glass bowl, set up into the hood: lit, it's all that's bright.
		const glass = new THREE.SphereGeometry(0.13, 10, 3, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
		glass.scale(1, 0.28, 1.75);
		add(placed(glass, [head.x, head.y + 0.012, head.z]), m.lampHead, false, false);
	} else if (kind === "barrier") {
		barrier(h, m, add);
	} else if (kind === "light") {
		// A traffic signal: a post with its button box, and the head: a backboard, the housing, three lenses
		// under their hoods (which of them are lit goes round: see `signalled`).
		const base = 0.3;
		add(
			mapped(placed(new THREE.CylinderGeometry(0.09, 0.115, base, 12), [0, foot + base / 2, 0]), [
				C.lampBase,
				swatch("darkPaint"),
				swatch("darkPaint"),
			]),
			m.metal,
		);
		const lower = 2.6 - base;
		add(
			postUV(
				C.pole,
				swatch("darkPaint"),
				0,
				2.6,
			)(placed(new THREE.CylinderGeometry(0.07, 0.08, lower, 12, 1, true), [0, foot + base + lower / 2, 0]), -foot),
			m.metal,
		);
		const top = h.y - 0.04;
		const upper = top - (foot + 2.6);
		add(
			plain(placed(new THREE.CylinderGeometry(0.065, 0.07, upper, 10, 1, true), [0, top - upper / 2, 0]), "darkPaint"),
			m.metal,
		);
		add(
			plain(placed(new THREE.SphereGeometry(0.065, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2), [0, top, 0]), "darkPaint"),
			m.metal,
		);
		const mid = h.y - 0.5;
		const black = swatch("black");
		add(
			mapped(placed(new THREE.BoxGeometry(0.46, 1.08, 0.02), [0, mid, 0.1]), [
				black,
				black,
				black,
				black,
				C.backplate,
				black,
			]),
			m.metal,
		);
		add(plain(placed(new THREE.BoxGeometry(0.28, 0.9, 0.2), [0, mid, 0.21]), "housing"), m.metal);
		for (const y of [mid + 0.32, mid - 0.32])
			add(plain(placed(new THREE.BoxGeometry(0.08, 0.06, 0.06), [0, y, 0.07]), "darkPaint"), m.metal);
		for (let k = 0; k < 3; k++) {
			const y = mid + 0.29 - k * 0.29;
			const visor = new THREE.CylinderGeometry(0.11, 0.11, 0.12, 8, 1, true, Math.PI / 2, Math.PI);
			add(plain(placed(bothSides(lying(visor, "z"), 0.006), [0, y, 0.37]), "housing"), m.metal);
			const lens = lying(new THREE.CylinderGeometry(0.088, 0.088, 0.016, 10), "z");
			add(mapped(placed(lens, [0, y, 0.318]), part(C.lit, k * 0.25, 0.5, k * 0.25 + 0.25, 1)), m.lit, false, false);
		}
		// The crossing's button box, at hand height.
		const yellow = swatch("yellow");
		add(
			mapped(placed(new THREE.BoxGeometry(0.1, 0.16, 0.07), [0, foot + 1.1, 0.105]), [
				yellow,
				yellow,
				yellow,
				yellow,
				C.button,
				yellow,
			]),
			m.metal,
		);
	} else if (kind === "bin") {
		// A litter bin: a fluted green body on a black foot, a rim with its openings, a domed lid with a knob.
		const black = swatch("black");
		add(
			plain(placed(new THREE.CylinderGeometry(0.255, 0.265, 0.06, 14, 1, true), [0, foot + 0.03, 0]), "black"),
			m.bin,
		);
		const body = 0.7;
		add(
			mapped(placed(new THREE.CylinderGeometry(0.272, 0.25, body, 14, 1, true), [0, foot + 0.06 + body / 2, 0]), [
				C.binBody,
			]),
			m.bin,
		);
		const rim = foot + 0.06 + body;
		add(
			mapped(placed(new THREE.CylinderGeometry(0.29, 0.285, 0.12, 14, 1, true), [0, rim + 0.06, 0]), [
				C.binRing,
				black,
				black,
			]),
			m.bin,
		);
		const lid = new THREE.SphereGeometry(0.29, 14, 3, 0, Math.PI * 2, 0, Math.PI / 2);
		lid.scale(1, 0.24, 1);
		add(mapped(placed(lid, [0, rim + 0.12, 0]), C.binLid), m.bin);
		add(plain(placed(new THREE.CylinderGeometry(0.03, 0.045, 0.02, 8), [0, rim + 0.12 + 0.066, 0]), "black"), m.bin);
	} else if (kind === "barrel") {
		// A steel drum: its side dented, two rolling hoops and the rolled rim at the top (the one at its foot hardly
		// shows), the lid a little below the rim, with its two bungs.
		const r = h.x - 0.02;
		const top = h.y - 0.025;
		const tall = top - foot;
		const side = new THREE.CylinderGeometry(r, r, tall, 16, 4);
		add(
			dented(mapped(side, [C.drumSide, C.drumTop, swatch("drumRed")]), r, tall / 2).translate(0, foot + tall / 2, 0),
			m.drum,
		);
		for (const [y, ring, tube] of [
			[top + 0.01, r - 0.003, 0.014],
			[h.y * 0.32, r + 0.002, 0.012],
			[-h.y * 0.32, r + 0.002, 0.012],
		] as const)
			add(plain(placed(new THREE.TorusGeometry(ring, tube, 3, 12).rotateX(Math.PI / 2), [0, y, 0]), "drumRed"), m.drum);
		for (const [x, z, s] of [
			[0.17, 0.05, 0.036],
			[-0.18, -0.04, 0.022],
		] as const)
			add(plain(placed(new THREE.CylinderGeometry(s, s, 0.014, 8), [x, top + 0.007, z]), "steel"), m.drum, true, false);
	} else if (kind === "hydrant") {
		// A pillar hydrant: a flange bolted down, the barrel, a top flange, the bonnet and its five-sided nut,
		// two hose outlets and the big pumper outlet, capped.
		add(plain(placed(new THREE.CylinderGeometry(0.155, 0.17, 0.06, 12), [0, foot + 0.03, 0]), "hydrantRed"), m.hydrant);
		for (let k = 0; k < 6; k++) {
			const a = (k / 6) * Math.PI * 2 + 0.3;
			add(
				plain(
					placed(new THREE.CylinderGeometry(0.014, 0.014, 0.024, 6), [
						Math.sin(a) * 0.14,
						foot + 0.07,
						Math.cos(a) * 0.14,
					]),
					"steel",
				),
				m.hydrant,
				true,
				false,
			);
		}
		const barrel = 0.52;
		add(
			mapped(
				placed(new THREE.CylinderGeometry(0.12, 0.13, barrel, 10, 1, true), [0, foot + 0.06 + barrel / 2, 0]),
				C.hydrant,
			),
			m.hydrant,
		);
		const neck = foot + 0.06 + barrel;
		add(
			plain(placed(new THREE.CylinderGeometry(0.145, 0.145, 0.035, 10), [0, neck + 0.0175, 0]), "hydrantRed"),
			m.hydrant,
		);
		const bonnet = new THREE.SphereGeometry(0.13, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2);
		bonnet.scale(1, 0.85, 1);
		add(mapped(placed(bonnet, [0, neck + 0.035, 0]), C.hydrantCap), m.hydrant);
		add(
			plain(placed(new THREE.CylinderGeometry(0.035, 0.045, 0.06, 5), [0, neck + 0.035 + 0.11 + 0.03, 0]), "silver"),
			m.hydrant,
		);
		const outlet = neck - 0.13;
		for (const s of [-1, 1]) {
			add(
				plain(
					placed(lying(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 10, 1, true), "x"), [s * 0.155, outlet, 0]),
					"hydrantRed",
				),
				m.hydrant,
			);
			add(
				mapped(
					placed(lying(new THREE.CylinderGeometry(0.052, 0.052, 0.025, 10), "x"), [s * 0.1925, outlet, 0]),
					C.hydrantCap,
				),
				m.hydrant,
			);
		}
		add(
			plain(
				placed(lying(new THREE.CylinderGeometry(0.062, 0.068, 0.07, 10, 1, true), "z"), [0, outlet - 0.03, 0.14]),
				"hydrantRed",
			),
			m.hydrant,
		);
		add(
			mapped(
				placed(lying(new THREE.CylinderGeometry(0.07, 0.07, 0.025, 10), "z"), [0, outlet - 0.03, 0.1875]),
				C.hydrantCap,
			),
			m.hydrant,
		);
		add(
			plain(
				placed(lying(new THREE.CylinderGeometry(0.026, 0.026, 0.014, 5), "z"), [0, outlet - 0.03, 0.207]),
				"silver",
			),
			m.hydrant,
			true,
			false,
		);
	} else if (kind === "pump") {
		pump(h, m, add);
	} else if (kind === "bench") {
		bench(h, m, add);
	} else if (kind === "bike") {
		bikePieces(h, m, add);
	} else if (kind === "cover") {
		coverPieces(h, m, add);
	} else if (kind === "junction") {
		junctionPieces(h, m, add, open);
	} else if (kind === "trestle") {
		trestle(h, m, add);
	} else {
		crate(h, m, add);
	}
	return out;
}

/**
 * A concrete road barrier: the safety-shape profile (a short upright toe, a shallow slope, then a steep face to a
 * narrow top), two lifting slots through its foot, and a steel loop at each end for the pin that joins it to the next.
 */
function barrier(h: Vec3, m: PropMaterials, add: Add): void {
	const C = CELLS;
	const end = h.x - 0.03;
	const profile = (raised: number) => {
		const s = new THREE.Shape();
		const b = -h.y + raised;
		s.moveTo(-h.z, b);
		s.lineTo(h.z, b);
		s.lineTo(h.z, Math.max(b, -h.y + 0.08));
		s.lineTo(h.z * 0.57, -h.y * 0.4);
		s.lineTo(h.z * 0.32, h.y - 0.025);
		s.lineTo(h.z * 0.25, h.y);
		s.lineTo(-h.z * 0.25, h.y);
		s.lineTo(-h.z * 0.32, h.y - 0.025);
		s.lineTo(-h.z * 0.57, -h.y * 0.4);
		s.lineTo(-h.z, Math.max(b, -h.y + 0.08));
		s.closePath();
		return s;
	};
	// Lengths along it: solid, a slot, solid, a slot, solid.
	const cuts = [-end, -0.58, -0.4, 0.4, 0.58, end];
	for (let k = 0; k < cuts.length - 1; k++) {
		const x0 = cuts[k] as number;
		const x1 = cuts[k + 1] as number;
		const geo = new THREE.ExtrudeGeometry(profile(k % 2 ? 0.075 : 0), { depth: x1 - x0, bevelEnabled: false });
		// (Shape x along the barrier's width, z; extruded along its length, x.)
		geo.rotateY(-Math.PI / 2);
		geo.translate(x1, 0, 0);
		add(
			mapped(geo, C.barrierSide, (p, n) => {
				const u = (p.x + h.x) / (h.x * 2);
				const v = (p.y + h.y) / (h.y * 2);
				// (The ends and the top have cells of their own; the faces along it are laid upright, read from either side.)
				if (Math.abs(n.x) > 0.7) return [(p.z + h.z) / (h.z * 2), v, C.barrierEnd];
				if (n.y > 0.7) return [u, (p.z + h.z * 0.25) / (h.z * 0.5), C.barrierTop];
				return [n.z >= 0 ? u : 1 - u, v];
			}),
			m.concrete,
		);
	}
	for (const s of [-1, 1]) {
		const loop = new THREE.TorusGeometry(0.045, 0.012, 3, 6, Math.PI);
		loop.rotateY(Math.PI / 2);
		add(plain(placed(loop, [s * end, 0.05, 0]), "steel"), m.concrete, true, false);
		add(plain(placed(loop.clone(), [s * end, -0.2, 0]), "steel"), m.concrete, true, false);
	}
	// The lifting eyes on top.
	for (const x of [-0.45, 0.45]) {
		const eye = new THREE.TorusGeometry(0.035, 0.009, 3, 6, Math.PI);
		add(plain(placed(eye, [x, h.y - 0.005, 0]), "steel"), m.concrete, true, false);
	}
}

/** One of the police's low barriers: a painted board to be read from either side, and a plain one under it, on two pairs of splayed legs. */
function trestle(h: Vec3, m: PropMaterials, add: Add): void {
	const C = CELLS;
	const edge = swatch("white");
	const [thick, tall] = [0.026, 0.2];
	const sign = new THREE.BoxGeometry(h.x * 2, tall, thick);
	add(mapped(placed(sign, [0, h.y - tall / 2 - 0.02, 0]), [edge, edge, edge, edge, C.trestle, C.trestle]), m.wood);
	add(placed(board(h.x * 1.7, 0.09, thick, C.slat), [0, -0.06, 0]), m.wood);
	const legs = h.x * 0.83;
	const [top, out] = [0.03, h.z - 0.022];
	const lean = Math.atan2(out - top, h.y * 2);
	for (const x of [-legs, legs]) {
		for (const s of [-1, 1]) {
			const leg = board(h.y * 2, 0.05, 0.036, C.batten);
			// (Its grain along it, on end, and splayed.)
			leg.rotateZ(Math.PI / 2).scale(1, Math.cos(lean), 1);
			add(placed(leg, [x, 0, (s * (top + out)) / 2], new THREE.Euler(-s * lean, 0, 0)), m.wood);
		}
		const tie = board(0.3, 0.045, 0.024, C.batten);
		tie.rotateY(Math.PI / 2);
		add(placed(tie, [x * 1.045, -0.24, 0]), m.wood);
	}
}

/**
 * A petrol pump: a concrete plinth with a painted edge, the enamelled cabinet (its front and back alike, as a pump
 * serves both sides), the brand's head on top, the lit display, and on each end a nozzle in its holster with the
 * hose hanging from it in a loop.
 */
function pump(h: Vec3, m: PropMaterials, add: Add): void {
	const C = CELLS;
	const foot = -h.y;
	const plinth = 0.14;
	const flat = part(C.plinth, 0, 0, 1, 0.35);
	add(
		mapped(placed(new THREE.BoxGeometry(h.x * 2, plinth, h.z * 2), [0, foot + plinth / 2, 0]), [
			C.plinth,
			C.plinth,
			flat,
			flat,
			C.plinth,
			C.plinth,
		]),
		m.concrete,
	);
	const head = 0.18;
	const body = h.y * 2 - plinth - head;
	const cab = swatch("cabinet");
	add(
		mapped(placed(new THREE.BoxGeometry(h.x * 1.8, body, h.z * 1.7), [0, foot + plinth + body / 2, 0]), [
			C.pumpSide,
			C.pumpSide,
			cab,
			cab,
			C.pumpFront,
			C.pumpFront,
		]),
		m.cabinet,
	);
	const red = swatch("nozzleRed");
	add(
		mapped(placed(new THREE.BoxGeometry(h.x * 1.96, head, h.z * 1.96), [0, h.y - head / 2, 0]), [
			C.pumpHead,
			C.pumpHead,
			red,
			red,
			C.pumpHead,
			C.pumpHead,
		]),
		m.cabinet,
	);
	// The display, in the bezel painted for it.
	const top = foot + plinth + body;
	for (const s of [-1, 1]) {
		const screen = new THREE.BoxGeometry(h.x * 1.8 * 0.7, body * 0.17, 0.012);
		add(
			mapped(placed(screen, [0, top - body * 0.28, s * (h.z * 0.85 + 0.006)]), part(C.lit, 0, 0.18, 1, 0.5)),
			m.lit,
			false,
			false,
		);
	}
	// A nozzle in its holster on each end, the hose looping down from it and back into the cabinet.
	const nozzles: SwatchName[] = ["nozzleGreen", "nozzleBlack"];
	for (const [k, s] of [-1, 1].entries()) {
		// (All of it inside the prop's box: the cabinet's end is at 0.38 of its 0.42.)
		add(plain(placed(new THREE.BoxGeometry(0.036, 0.18, 0.1), [s * 0.396, 0.02, 0.04]), "black"), m.cabinet);
		add(
			plain(placed(new THREE.BoxGeometry(0.03, 0.16, 0.055), [s * 0.403, 0.12, 0.04]), nozzles[k] as SwatchName),
			m.cabinet,
		);
		add(
			plain(
				placed(
					lying(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 6, 1, true), "z"),
					[s * 0.403, 0.03, 0.1],
					new THREE.Euler(0.5, 0, 0),
				),
				"steel",
			),
			m.cabinet,
			true,
			false,
		);
		const hose = new THREE.CatmullRomCurve3([
			new THREE.Vector3(s * 0.4, 0.2, 0.04),
			new THREE.Vector3(s * 0.4, 0.05, 0.16),
			new THREE.Vector3(s * 0.4, -0.35, 0.18),
			new THREE.Vector3(s * 0.4, -0.5, 0.02),
			new THREE.Vector3(s * 0.4, -0.3, -0.16),
			new THREE.Vector3(s * 0.39, 0.15, -0.18),
		]);
		add(plain(new THREE.TubeGeometry(hose, 10, 0.016, 4, false), "hose"), m.cabinet);
	}
}

/**
 * A park bench: two cast-iron ends (legs, the seat's rail and the back's post in one), four slats to sit on and
 * three to lean on, the back laid back a little.
 */
function bench(h: Vec3, m: PropMaterials, add: Add): void {
	const C = CELLS;
	const end = new THREE.Shape();
	// (In the bench's side view: x is its depth, z; y is up.)
	const pts: [number, number][] = [
		[0.25, -0.4],
		[0.19, -0.4],
		[0.17, -0.07],
		[-0.13, -0.07],
		[-0.17, -0.4],
		[-0.23, -0.4],
		[-0.205, -0.02],
		[-0.26, 0.39],
		[-0.2, 0.39],
		[-0.15, 0.03],
		[0.24, 0.03],
	];
	for (const [k, [z, y]] of pts.entries()) {
		const at: [number, number] = [z * (h.z / 0.28), y * (h.y / 0.4)];
		if (k) end.lineTo(...at);
		else end.moveTo(...at);
	}
	end.closePath();
	for (const x of [-0.82, 0.82]) {
		const geo = new THREE.ExtrudeGeometry(end, { depth: 0.05, bevelEnabled: false });
		geo.translate(0, 0, -0.025);
		geo.rotateY(-Math.PI / 2);
		add(plain(placed(geo, [x * h.x, 0, 0]), "iron"), m.metal);
	}
	// The seat's slats.
	for (const z of [0.19, 0.09, -0.01, -0.11])
		add(placed(board(h.x * 2 - 0.04, 0.035, 0.085, C.slat), [0, 0.03 + 0.0175, z]), m.wood);
	// The back's, along the post's front edge.
	const j = new THREE.Vector2(-0.15, 0.03);
	const i = new THREE.Vector2(-0.2, 0.39);
	const along = i.clone().sub(j);
	const length = along.length();
	along.normalize();
	const forward = new THREE.Vector2(along.y, -along.x);
	const tilt = Math.atan2(along.x, along.y);
	for (const t of [0.4, 0.65, 0.9]) {
		const p = j
			.clone()
			.addScaledVector(along, length * t)
			.addScaledVector(forward, 0.02);
		add(placed(board(h.x * 2 - 0.04, 0.09, 0.03, C.slat), [0, p.y, p.x], new THREE.Euler(tilt, 0, 0)), m.wood);
	}
}

/**
 * A crate: a frame of battens nailed along its twelve edges, its sides boards set in between them, a diagonal
 * brace across each upright side, stencilled and labelled.
 */
function crate(h: Vec3, m: PropMaterials, add: Add): void {
	const C = CELLS;
	const s = h.x;
	const b = 0.065;
	const inset = 0.015;
	const p = s - inset;
	add(
		mapped(new THREE.BoxGeometry(p * 2, p * 2, p * 2), [
			C.crateA,
			C.crateA,
			C.crateEnd,
			C.crateEnd,
			C.crateB,
			C.crateB,
		]),
		m.wood,
	);
	const c = s - b / 2;
	const short = s * 2 - b * 2;
	for (const [y, z] of [
		[c, c],
		[c, -c],
		[-c, c],
		[-c, -c],
	] as const) {
		// Along x, the whole length; along y and z, between them.
		add(placed(board(s * 2, b, b, C.batten), [0, y, z]), m.wood);
		add(placed(board(short, b, b, C.batten), [y, 0, z], new THREE.Euler(0, 0, Math.PI / 2)), m.wood);
		add(placed(board(short, b, b, C.batten), [y, z, 0], new THREE.Euler(0, Math.PI / 2, 0)), m.wood);
	}
	// The braces: in the boards' plane, a little under the battens' faces.
	const t = 0.01;
	const at = p + t / 2;
	for (const [k, [axis, side]] of (
		[
			["z", 1],
			["z", -1],
			["x", 1],
			["x", -1],
		] as const
	).entries()) {
		const brace = board(0.86, 0.06, t, C.batten).rotateZ((k % 2 ? 1 : -1) * (Math.PI / 4));
		if (axis === "x") brace.rotateY(Math.PI / 2);
		add(placed(brace, axis === "z" ? [0, 0, side * at] : [side * at, 0, 0]), m.wood);
	}
}
