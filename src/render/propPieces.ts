import * as THREE from "three/webgpu";
import { ATLAS_H, ATLAS_W, type Cell, type SwatchName, swatch } from "./propPaint";

/** What the street furniture's shapes are put together with (see propShapes.ts): laid into cells of the sheet they all read, and set in place. */

/** One piece of a prop: its shape where it sits in the prop, what it's made of, and whether it casts a shadow and is inked. */
export interface Piece {
	geo: THREE.BufferGeometry;
	material: THREE.Material;
	shadow: boolean;
	ink: boolean;
}

/** The materials street furniture is made of (the look's own: see `PropView`). */
export interface PropMaterials {
	/** Boards: crates, bench slats. */
	wood: THREE.Material;
	/** Cast concrete: barriers, a pump's plinth. */
	concrete: THREE.Material;
	/** Painted steel out in all weathers: posts, arms, signal housings, bench ends. */
	metal: THREE.Material;
	/** Litter bins. */
	bin: THREE.Material;
	/** Fuel drums. */
	drum: THREE.Material;
	/** Hydrants. */
	hydrant: THREE.Material;
	/** A pump's enamelled cabinet, and its hoses and nozzles. */
	cabinet: THREE.Material;
	/** What's lit from inside: the signals' lenses, a pump's display. */
	lit: THREE.Material;
	/** A street lamp's head (brighter at night). */
	lampHead: THREE.Material;
}

/** Another piece of a prop: cast a shadow, and inked, unless it says otherwise. */
export type Add = (geo: THREE.BufferGeometry, material: THREE.Material, shadow?: boolean, ink?: boolean) => void;

/** A point of a cell (`u`, `v` 0..1 across it, `v` up) as texture coordinates on the sheet. */
function onSheet(c: Cell, u: number, v: number): [number, number] {
	// (Kept a couple of texels in from the cell's edge, so its neighbours don't bleed in.)
	const pad = Math.min(2, c.w / 4, c.h / 4);
	const x = c.x + pad + Math.min(1, Math.max(0, u)) * (c.w - 2 * pad);
	const y = c.y + pad + (1 - Math.min(1, Math.max(0, v))) * (c.h - 2 * pad);
	return [x / ATLAS_W, 1 - y / ATLAS_H];
}

/** Part of a cell (its `u0..u1` by `v0..v1`). */
export function part(c: Cell, u0: number, v0: number, u1: number, v1: number): Cell {
	return { x: c.x + u0 * c.w, y: c.y + (1 - v1) * c.h, w: (u1 - u0) * c.w, h: (v1 - v0) * c.h };
}

/**
 * Lay a shape's texture coordinates into cells of the sheet: its own
 * coordinates (0..1) squeezed into one cell, or each group (a box's faces,
 * a cylinder's side and ends) into a cell of its own. `uv` can work out a
 * vertex's own coordinates from where it is and which way it faces instead.
 */
export function mapped(
	geo: THREE.BufferGeometry,
	cells: Cell | readonly Cell[],
	uv?: (p: THREE.Vector3, n: THREE.Vector3, own: [number, number]) => [number, number, Cell?],
): THREE.BufferGeometry {
	const tex = geo.getAttribute("uv") as THREE.BufferAttribute;
	const pos = geo.getAttribute("position") as THREE.BufferAttribute;
	const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
	const list = Array.isArray(cells) ? (cells as readonly Cell[]) : [cells as Cell];
	// Which group each vertex is in (a box's or a cylinder's faces don't share their vertices).
	const group = new Int8Array(tex.count);
	if (list.length > 1) {
		const index = geo.index;
		for (const [k, gr] of geo.groups.entries())
			for (let i = gr.start; i < gr.start + gr.count; i++) group[index ? index.getX(i) : i] = k;
	}
	const p = new THREE.Vector3();
	const n = new THREE.Vector3();
	for (let i = 0; i < tex.count; i++) {
		let own: [number, number, Cell?] = [tex.getX(i), tex.getY(i)];
		if (uv) own = uv(p.fromBufferAttribute(pos, i), n.fromBufferAttribute(nor, i), [own[0], own[1]]);
		const c = own[2] ?? (list[Math.min(group[i] as number, list.length - 1)] as Cell);
		const [u, v] = onSheet(c, own[0], own[1]);
		tex.setXY(i, u, v);
	}
	geo.clearGroups();
	return geo;
}

/** A shape all in one colour (a swatch of the sheet). */
export function plain(geo: THREE.BufferGeometry, name: SwatchName): THREE.BufferGeometry {
	const s = swatch(name);
	const [u, v] = onSheet(s, 0.5, 0.5);
	const tex = geo.getAttribute("uv") as THREE.BufferAttribute;
	for (let i = 0; i < tex.count; i++) tex.setXY(i, u, v);
	geo.clearGroups();
	return geo;
}

/** A shape set into a prop: turned by `turn` first, then moved to `at`. */
export function placed(
	geo: THREE.BufferGeometry,
	at: [number, number, number],
	turn?: THREE.Euler,
): THREE.BufferGeometry {
	if (turn) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(turn));
	geo.translate(at[0], at[1], at[2]);
	return geo;
}

/** A cylinder lying along x (`axis` "x") or z instead of standing. */
export function lying(geo: THREE.BufferGeometry, axis: "x" | "z"): THREE.BufferGeometry {
	return axis === "x" ? geo.rotateZ(Math.PI / 2) : geo.rotateX(Math.PI / 2);
}

/** A thin shell seen from both sides: the shape, and a copy just inside it turned inside out. */
export function bothSides(geo: THREE.BufferGeometry, inset: number): THREE.BufferGeometry {
	const inner = geo.clone();
	const pos = inner.getAttribute("position") as THREE.BufferAttribute;
	const nor = inner.getAttribute("normal") as THREE.BufferAttribute;
	for (let i = 0; i < pos.count; i++) {
		pos.setXYZ(
			i,
			pos.getX(i) - nor.getX(i) * inset,
			pos.getY(i) - nor.getY(i) * inset,
			pos.getZ(i) - nor.getZ(i) * inset,
		);
		nor.setXYZ(i, -nor.getX(i), -nor.getY(i), -nor.getZ(i));
	}
	const index = inner.index as THREE.BufferAttribute;
	for (let i = 0; i < index.count; i += 3) {
		const a = index.getX(i + 1);
		index.setX(i + 1, index.getX(i + 2));
		index.setX(i + 2, a);
	}
	return mergeTwo(geo, inner);
}

/** Two indexed shapes as one. */
function mergeTwo(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
	const out = new THREE.BufferGeometry();
	const n = (a.getAttribute("position") as THREE.BufferAttribute).count;
	for (const name of ["position", "normal", "uv"]) {
		const x = a.getAttribute(name) as THREE.BufferAttribute;
		const y = b.getAttribute(name) as THREE.BufferAttribute;
		const data = new Float32Array(x.array.length + y.array.length);
		data.set(x.array as Float32Array, 0);
		data.set(y.array as Float32Array, x.array.length);
		out.setAttribute(name, new THREE.BufferAttribute(data, x.itemSize));
	}
	const ia = a.index as THREE.BufferAttribute;
	const ib = b.index as THREE.BufferAttribute;
	const index: number[] = [];
	for (let i = 0; i < ia.count; i++) index.push(ia.getX(i));
	for (let i = 0; i < ib.count; i++) index.push(ib.getX(i) + n);
	out.setIndex(index);
	return out;
}

/** A board along x (`len` by `w` by `t`), its grain along its length, mapped to `c`. */
export function board(len: number, w: number, t: number, c: Cell): THREE.BufferGeometry {
	return mapped(new THREE.BoxGeometry(len, w, t), c);
}

/** The side of a cylinder (`u` round, `v` up from `y0` over `height`) laid into `c`; its ends into `ends`. */
export function postUV(c: Cell, ends: Cell, y0: number, height: number) {
	return (geo: THREE.BufferGeometry, at: number): THREE.BufferGeometry =>
		mapped(geo, [c, ends, ends], (p, _n, own) => [own[0], (p.y + at - y0) / height]);
}
