import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";

/**
 * The shapes of the cars and vans, made in code once at the start: a body
 * drawn from the side and extruded across (bonnet, boot, wheel arches cut
 * up into it), a cabin over it with real glass in it, bumpers, lights,
 * mirrors and plates, and wheels with a rim in each tyre. Five kinds: a
 * saloon, a hatchback, an estate, a taxi (with its sign on the roof) and a
 * van. Each is made to the box the simulation gives it, and never reaches
 * past it (`half`): what's drawn is where the car is.
 *
 * Three meshes a car, each a few materials in groups (see `CarModel`): the
 * lower body (paint, trim, lights), the cabin (paint, glass, lights) and the
 * four wheels (tyre, trim). The body and the cabin are dented as one piece
 * each, so the glass and the lights go with the bodywork they're set in.
 */

export type CarBody = "sedan" | "hatch" | "estate" | "taxi" | "van";

/** A car's kind, by what it is and its colour: a van is a van, a taxi's yellow a taxi; the rest by colour. */
export function bodyFor(van: boolean, color: number): CarBody {
	if (van) return "van";
	if (color === TAXI) return "taxi";
	const kinds: readonly CarBody[] = ["sedan", "hatch", "estate"];
	return kinds[Math.floor(Math.abs(Math.sin(color * 0.000317) * 9301)) % kinds.length] as CarBody;
}

/** The taxis' yellow (see `cityProps`). */
const TAXI = 0xf2c21a;

/** What each group of a mesh is drawn in. */
export const LOWER = { paint: 0, trim: 1, lights: 2 } as const;
export const CABIN = { paint: 0, glass: 1, lights: 2 } as const;
export const WHEELS = { tyre: 0, trim: 1 } as const;

/** The trim's colours (one material, coloured by vertex), and the lights' (a headlight's, a tail light's). */
const TRIM = {
	bumper: 0x1b1c1e,
	grille: 0x101113,
	seam: 0x0e0e10,
	handle: 0x9da1a6,
	plate: 0xd2cec2,
	well: 0x0a0a0b,
	rim: 0x8a8e92,
	hub: 0xb0b4b8,
	spoke: 0x2a2c2f,
};
const HEAD = 0xfff4c2;
const TAIL = 0xc81010;

export interface CarShapes {
	lower: THREE.BufferGeometry;
	cabin: THREE.BufferGeometry;
	wheels: THREE.BufferGeometry;
	/** Each wheel's middle (in the car's frame), and which of them each vertex of `wheels` belongs to. */
	wheelAt: THREE.Vector3[];
	wheelOf: Uint8Array;
	/** The top of the body (the belt line) and of the roof, in the car's frame. */
	belt: number;
	roofTop: number;
	/** How big a wheel is. */
	tyre: number;
}

type Pt = readonly [number, number];

/** A piece of a mesh: its shape, which of the mesh's groups it's in, and its colour (for trim and lights). */
interface Piece {
	geo: THREE.BufferGeometry;
	slot: number;
	color?: number;
}

/** Add points along each edge of an outline, so that no stretch of it is longer than `most` (dents need them). */
function densify(points: readonly Pt[], most: number): Pt[] {
	const out: Pt[] = [];
	for (let i = 0; i < points.length; i++) {
		const a = points[i] as Pt;
		const b = points[(i + 1) % points.length] as Pt;
		const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / most));
		for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
	}
	return out;
}

/**
 * A side profile (z along the car, y up), extruded across it `width` wide, its edges rounded by `bevel`: the
 * outline is drawn in by the bevel first, so the rounded shape reaches exactly as far as the outline.
 */
function slab(points: readonly Pt[], width: number, bevel: number): THREE.BufferGeometry {
	const shape = new THREE.Shape(densify(points, 0.18).map(([z, y]) => new THREE.Vector2(z, y)));
	const g = new THREE.ExtrudeGeometry(shape, {
		depth: width - 2 * bevel,
		steps: 5,
		bevelEnabled: bevel > 0,
		bevelThickness: bevel,
		bevelSize: bevel * 0.9,
		bevelOffset: -bevel,
		bevelSegments: 2,
		curveSegments: 6,
	});
	// (Extruded along +z: turned so the shape's x is the car's z, front to front, and the depth across it.)
	g.translate(0, 0, -(width - 2 * bevel) / 2);
	g.rotateY(-Math.PI / 2);
	// One point where its triangles meet (it's made with a copy for each), so it's shaded smooth over its rounded
	// edges, and dents bend it as one skin. (Paint reads no texture coordinates.)
	g.deleteAttribute("normal");
	g.deleteAttribute("uv");
	const one = mergeVertices(g, 1e-4);
	one.computeVertexNormals();
	return one;
}

/** A wheel arch: a half circle cut up into the bottom line, from the back of it to the front. */
function arch(at: number, r: number, base: number, steps = 8): Pt[] {
	const out: Pt[] = [];
	for (let i = 0; i <= steps; i++) {
		const t = Math.PI - (i / steps) * Math.PI;
		out.push([at + Math.cos(t) * r, base + Math.sin(t) * r * 0.95]);
	}
	return out;
}

/** A box with rounded edges, `size` across, along and up its own axes. */
function rounded([w, h, d]: [number, number, number], r: number): THREE.BufferGeometry {
	const s = new THREE.Shape();
	const x = w / 2 - r;
	const y = h / 2 - r;
	s.moveTo(-x, -h / 2);
	s.lineTo(x, -h / 2);
	s.quadraticCurveTo(w / 2, -h / 2, w / 2, -y);
	s.lineTo(w / 2, y);
	s.quadraticCurveTo(w / 2, h / 2, x, h / 2);
	s.lineTo(-x, h / 2);
	s.quadraticCurveTo(-w / 2, h / 2, -w / 2, y);
	s.lineTo(-w / 2, -y);
	s.quadraticCurveTo(-w / 2, -h / 2, -x, -h / 2);
	const g = new THREE.ExtrudeGeometry(s, {
		depth: Math.max(0.001, d - 2 * r),
		bevelEnabled: true,
		bevelSize: r * 0.6,
		bevelThickness: r,
		bevelSegments: 1,
		curveSegments: 2,
	});
	g.translate(0, 0, -(d - 2 * r) / 2);
	return g;
}

const at = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z);

/** A pane of glass on a side: its outline (z, y), stood at `x`, facing out of that side (uv across it, 0..1). */
function sidePane(points: readonly Pt[], x: number): THREE.BufferGeometry {
	const tris = THREE.ShapeUtils.triangulateShape(
		points.map(([z, y]) => new THREE.Vector2(z, y)),
		[],
	);
	const zs = points.map((p) => p[0]);
	const ys = points.map((p) => p[1]);
	const [z0, z1, y0, y1] = [Math.min(...zs), Math.max(...zs), Math.min(...ys), Math.max(...ys)];
	const pos: number[] = [];
	const uv: number[] = [];
	for (const [z, y] of points) {
		pos.push(x, y, z);
		uv.push((z - z0) / (z1 - z0 || 1), (y - y0) / (y1 - y0 || 1));
	}
	const index: number[] = [];
	for (const t of tris) index.push(t[0] as number, t[1] as number, t[2] as number);
	const g = new THREE.BufferGeometry();
	g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
	g.setIndex(index);
	g.computeVertexNormals();
	// (Wound to face out of the side it's on.)
	if (Math.sign((g.getAttribute("normal") as THREE.BufferAttribute).getX(0)) !== Math.sign(x)) {
		const flipped: number[] = [];
		for (let t = 0; t < index.length; t += 3)
			flipped.push(index[t] as number, index[t + 2] as number, index[t + 1] as number);
		g.setIndex(flipped);
		g.computeVertexNormals();
	}
	return g;
}

/** A pane across the car from `a` to `b` on its profile (a windscreen, a back window), stood off it by `out`. */
function crossPane(a: Pt, b: Pt, width: number, out: number, inside: Pt): THREE.BufferGeometry {
	const dz = b[0] - a[0];
	const dy = b[1] - a[1];
	const len = Math.hypot(dz, dy) || 1;
	let nz = dy / len;
	let ny = -dz / len;
	if (nz * ((a[0] + b[0]) / 2 - inside[0]) + ny * ((a[1] + b[1]) / 2 - inside[1]) < 0) {
		nz = -nz;
		ny = -ny;
	}
	const w = width / 2;
	const p = (pt: Pt, x: number) => [x, pt[1] + ny * out, pt[0] + nz * out];
	const g = new THREE.BufferGeometry();
	g.setAttribute("position", new THREE.Float32BufferAttribute([...p(a, -w), ...p(a, w), ...p(b, w), ...p(b, -w)], 3));
	g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
	g.setIndex([0, 1, 2, 0, 2, 3]);
	g.computeVertexNormals();
	const n = g.getAttribute("normal") as THREE.BufferAttribute;
	if (n.getY(0) * ny + n.getZ(0) * nz < 0) {
		g.setIndex([0, 2, 1, 0, 3, 2]);
		g.computeVertexNormals();
	}
	return g;
}

/** A tyre with a rounded shoulder, a rim and a hub, its spokes as dark slots: the tyre's one piece, the rest trim. */
function wheel(r: number, w: number, into: Piece[]): void {
	const prof: THREE.Vector2[] = [];
	const inner = r * 0.62;
	prof.push(new THREE.Vector2(inner, -w / 2 + 0.01));
	for (let i = 0; i <= 4; i++) {
		const t = (i / 4) * Math.PI;
		prof.push(new THREE.Vector2(r - 0.05 + Math.sin(t) * 0.05, -w / 2 + ((1 - Math.cos(t)) * w) / 2));
	}
	prof.push(new THREE.Vector2(inner, w / 2 - 0.01));
	const side = (g: THREE.BufferGeometry) => g.rotateZ(Math.PI / 2);
	into.push({ geo: side(new THREE.LatheGeometry(prof, 12)), slot: WHEELS.tyre });
	into.push({
		geo: side(new THREE.CylinderGeometry(inner, inner * 0.92, w * 0.82, 10)),
		slot: WHEELS.trim,
		color: TRIM.rim,
	});
	into.push({
		geo: side(new THREE.CylinderGeometry(inner * 0.3, inner * 0.3, w * 0.9, 6)),
		slot: WHEELS.trim,
		color: TRIM.hub,
	});
	for (let k = 0; k < 4; k++) {
		const a = (k / 4) * Math.PI * 2;
		const slot = new THREE.BoxGeometry(w * 0.84, inner * 0.5, 0.05);
		slot.rotateX(-a);
		slot.translate(0, Math.cos(a) * inner * 0.58, Math.sin(a) * inner * 0.58);
		into.push({ geo: slot, slot: WHEELS.trim, color: TRIM.spoke });
	}
}

/**
 * Pieces as one indexed geometry: each keeps its own points (a box its sharp edges, an extruded body its smooth
 * skin), given texture coordinates and a colour if it has none, and the pieces of each group laid one after
 * another (the groups in order).
 */
function combine(pieces: readonly Piece[], groups: number): THREE.BufferGeometry {
	const out = new THREE.BufferGeometry();
	const pos: number[] = [];
	const nor: number[] = [];
	const uv: number[] = [];
	const col: number[] = [];
	const index: number[] = [];
	const c = new THREE.Color();
	for (let slot = 0; slot < groups; slot++) {
		const start = index.length;
		for (const p of pieces) {
			if (p.slot !== slot) continue;
			const g = p.geo;
			if (!g.getAttribute("normal")) g.computeVertexNormals();
			const P = g.getAttribute("position") as THREE.BufferAttribute;
			const N = g.getAttribute("normal") as THREE.BufferAttribute;
			const U = g.getAttribute("uv") as THREE.BufferAttribute | undefined;
			const first = pos.length / 3;
			c.setHex(p.color ?? 0xffffff);
			for (let i = 0; i < P.count; i++) {
				pos.push(P.getX(i), P.getY(i), P.getZ(i));
				nor.push(N.getX(i), N.getY(i), N.getZ(i));
				uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
				col.push(c.r, c.g, c.b);
			}
			if (g.index) for (let i = 0; i < g.index.count; i++) index.push(first + g.index.getX(i));
			else for (let i = 0; i < P.count; i++) index.push(first + i);
		}
		// (None for a slot nothing is in, such as a cabin's lights on a car with no sign on its roof: it would be a draw
		// of nothing.)
		if (index.length > start) out.addGroup(start, index.length - start, slot);
	}
	out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
	out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
	out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
	out.setIndex(index);
	return out;
}

/** The shapes of a car of this kind, made to its box (`half`: half its width, height and length), centred on it. */
export function carShapes(body: CarBody, half: Readonly<Vec3>): CarShapes {
	const van = body === "van";
	const L = half.z;
	const W = half.x;
	const ground = -half.y;
	const top = half.y;
	const r = van ? 0.4 : 0.36;
	const wheelZ = L * 0.62;
	const base = ground + 0.24;
	const archR = r + 0.07;
	const belt = ground + (van ? 1.02 : 0.88);
	const nose = ground + (van ? 0.92 : 0.78);
	const lower: Piece[] = [];
	const cabin: Piece[] = [];
	const wheels: Piece[] = [];

	// The lower body: bumper to bumper, the wheel arches cut up into it, the bonnet and the boot.
	const outline: Pt[] = [
		[-L + 0.04, base],
		...arch(-wheelZ, archR, base),
		...arch(wheelZ, archR, base),
		[L - 0.04, base],
		[L, base + 0.12],
		[L, nose - 0.18],
		[L - 0.1, nose],
		[van ? L - 0.55 : 0.95, belt],
		[van ? -L + 0.02 : -1.3, belt + 0.02],
		[-L + 0.12, belt - 0.03],
		[-L, belt - 0.18],
		[-L, base + 0.14],
	];
	lower.push({ geo: slab(outline, W * 2, 0.06), slot: LOWER.paint });

	// The cabin: the windscreen up to the roof, and down at the back as the body has it.
	const roof = top - 0.01;
	let profile: Pt[];
	if (van) {
		profile = [
			[L - 0.55, belt],
			[L - 1.05, roof - 0.04],
			[-L + 0.02, roof],
			[-L + 0.02, belt],
		];
	} else if (body === "hatch") {
		profile = [
			[0.95, belt],
			[0.18, roof],
			[-1.35, roof - 0.03],
			[-L + 0.08, belt + 0.12],
			[-L + 0.08, belt],
		];
	} else if (body === "estate" || body === "taxi") {
		profile = [
			[0.95, belt],
			[0.18, roof],
			[-1.8, roof - 0.02],
			[-L + 0.06, belt + 0.2],
			[-L + 0.06, belt],
		];
	} else {
		profile = [
			[0.95, belt],
			[0.15, roof],
			[-0.78, roof],
			[-1.32, belt + 0.06],
			[-1.32, belt],
		];
	}
	const cabinW = van ? W * 2 : W * 2 * 0.88;
	const bevel = van ? 0.06 : 0.05;
	cabin.push({ geo: slab(profile, cabinW, bevel), slot: CABIN.paint });

	// Glass: the windscreen, the back window, the side windows in two (the pillar between them in the paint).
	const lip = 0.012;
	const inside: Pt = [(profile[0] as Pt)[0] - 0.6, (belt + roof) / 2];
	const along = (p: Pt, q: Pt, k: number): Pt => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
	const screenA = profile[0] as Pt;
	const screenB = profile[1] as Pt;
	cabin.push({
		geo: crossPane(along(screenA, screenB, 0.06), along(screenA, screenB, 0.94), cabinW * 0.86, lip, inside),
		slot: CABIN.glass,
	});
	if (!van) {
		const backA = profile[2] as Pt;
		const backB = profile[3] as Pt;
		cabin.push({
			geo: crossPane(along(backA, backB, 0.08), along(backA, backB, 0.92), cabinW * 0.84, lip, inside),
			slot: CABIN.glass,
		});
	}
	const cabinHalf = cabinW / 2;
	for (const sx of [1, -1]) {
		const x = sx * (cabinHalf + 0.003);
		if (van) {
			// Only the cab has side windows.
			cabin.push({
				geo: sidePane(
					[
						[L - 0.62, belt + 0.06],
						[L - 1.06, roof - 0.14],
						[L - 1.55, roof - 0.14],
						[L - 1.55, belt + 0.06],
					],
					x,
				),
				slot: CABIN.glass,
			});
		} else {
			const roofEnd = (profile[2] as Pt)[0];
			const pillar = body === "sedan" ? -0.32 : body === "hatch" ? -0.42 : -0.5;
			const low = belt + 0.07;
			const high = roof - 0.08;
			cabin.push({
				geo: sidePane(
					[
						[0.86, low],
						[0.26, high],
						[pillar + 0.05, high],
						[pillar + 0.05, low],
					],
					x,
				),
				slot: CABIN.glass,
			});
			cabin.push({
				geo: sidePane(
					[
						[pillar - 0.05, low],
						[pillar - 0.05, high],
						[body === "sedan" ? -0.8 : roofEnd + 0.12, high],
						[body === "sedan" ? -1.2 : roofEnd + 0.02, body === "sedan" ? low + 0.05 : low],
					],
					x,
				),
				slot: CABIN.glass,
			});
			// Door seams and handles, on the body below the windows.
			for (const z of [0.9, pillar, body === "sedan" ? -1.2 : -1.35])
				lower.push({
					geo: at(
						new THREE.BoxGeometry(0.01, belt - base - 0.12, 0.012),
						sx * (W - 0.004),
						(belt + base) / 2 + 0.03,
						z,
					),
					slot: LOWER.trim,
					color: TRIM.seam,
				});
			for (const z of [pillar + 0.18, pillar - 0.55])
				lower.push({
					geo: at(new THREE.BoxGeometry(0.02, 0.03, 0.14), sx * (W - 0.005), belt - 0.12, z),
					slot: LOWER.trim,
					color: TRIM.handle,
				});
		}
		// A mirror at the foot of the windscreen.
		cabin.push({
			geo: at(rounded([0.11, 0.07, 0.09], 0.02), sx * (cabinHalf + 0.06), belt + 0.09, 0.78),
			slot: CABIN.paint,
		});
	}

	// Lights, grille, bumpers, plates.
	for (const sx of [1, -1]) {
		lower.push({
			geo: at(new THREE.BoxGeometry(0.32, 0.1, 0.05), sx * W * 0.62, nose - 0.16, L - 0.03),
			slot: LOWER.lights,
			color: HEAD,
		});
		lower.push({
			geo: at(new THREE.BoxGeometry(0.28, 0.11, 0.05), sx * W * 0.66, belt - 0.2, -L + 0.03),
			slot: LOWER.lights,
			color: TAIL,
		});
	}
	lower.push({
		geo: at(new THREE.BoxGeometry(W * 0.75, 0.12, 0.05), 0, nose - 0.3, L - 0.025),
		slot: LOWER.trim,
		color: TRIM.grille,
	});
	lower.push({
		geo: at(rounded([W * 2 - 0.06, 0.14, 0.1], 0.04), 0, base + 0.12, L - 0.06),
		slot: LOWER.trim,
		color: TRIM.bumper,
	});
	lower.push({
		geo: at(rounded([W * 2 - 0.06, 0.14, 0.1], 0.04), 0, base + 0.14, -L + 0.06),
		slot: LOWER.trim,
		color: TRIM.bumper,
	});
	lower.push({
		geo: at(new THREE.BoxGeometry(0.42, 0.1, 0.02), 0, base + 0.24, L - 0.005),
		slot: LOWER.trim,
		color: TRIM.plate,
	});
	lower.push({
		geo: at(new THREE.BoxGeometry(0.42, 0.1, 0.02), 0, base + 0.3, -L + 0.005),
		slot: LOWER.trim,
		color: TRIM.plate,
	});
	// The wheel wells: dark inside, so an arch reads as a hole.
	for (const sz of [1, -1])
		lower.push({
			geo: at(new THREE.BoxGeometry(W * 2 * 0.9, archR * 0.9, archR * 1.85), 0, base + archR * 0.45, sz * wheelZ),
			slot: LOWER.trim,
			color: TRIM.well,
		});
	// The taxi's sign on its roof.
	if (body === "taxi")
		cabin.push({ geo: at(rounded([0.58, 0.14, 0.2], 0.03), 0, roof - 0.03, -0.3), slot: CABIN.lights, color: HEAD });

	// Wheels, in their arches (one geometry for the four: each vertex knows its own).
	const wheelAt: THREE.Vector3[] = [];
	const ofWheel: number[] = [];
	for (const sx of [1, -1])
		for (const sz of [1, -1]) {
			const c = new THREE.Vector3(sx * (W - 0.14), ground + r, sz * wheelZ);
			const one: Piece[] = [];
			wheel(r, van ? 0.26 : 0.22, one);
			for (const p of one) {
				p.geo.translate(c.x, c.y, c.z);
				wheels.push(p);
			}
			wheelAt.push(c);
		}
	const wheelGeo = combine(wheels, 2);
	// (Which wheel a vertex is of: the nearest middle.)
	const P = wheelGeo.getAttribute("position") as THREE.BufferAttribute;
	for (let i = 0; i < P.count; i++) {
		let best = 0;
		let nearest = Number.POSITIVE_INFINITY;
		for (const [k, c] of wheelAt.entries()) {
			const d = (P.getX(i) - c.x) ** 2 + (P.getY(i) - c.y) ** 2 + (P.getZ(i) - c.z) ** 2;
			if (d < nearest) {
				nearest = d;
				best = k;
			}
		}
		ofWheel.push(best);
	}
	return {
		lower: combine(lower, 3),
		cabin: combine(cabin, 3),
		wheels: wheelGeo,
		wheelAt,
		wheelOf: Uint8Array.from(ofWheel),
		belt,
		roofTop: roof,
		tyre: r,
	};
}
