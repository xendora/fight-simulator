import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { CELLS, type SwatchName, swatch } from "./propPaint";
import { type Add, mapped, type PropMaterials, placed, plain } from "./propPieces";

/** Two things of iron that fights pull out of the street, or break open (see propShapes.ts): a manhole cover, and a junction box. */

/** A manhole cover, out of the road: its face as the road has it, a plain rim, and the ribs on its back. */
export function coverPieces(h: Vec3, m: PropMaterials, add: Add): void {
	const iron = swatch("iron");
	const disc = new THREE.CylinderGeometry(h.x, h.x * 0.965, h.y * 2, 28);
	add(
		mapped(disc, [iron, CELLS.coverTop, CELLS.coverBack], (p, n, own) =>
			// (Its ends are laid flat: as the picture of it is, from above; the back's own way up is nobody's business.)
			n.y > 0.5
				? [0.5 + p.x / (2 * h.x), 0.5 - p.z / (2 * h.x), CELLS.coverTop]
				: n.y < -0.5
					? [0.5 + p.x / (2 * h.x), 0.5 + p.z / (2 * h.x), CELLS.coverBack]
					: [own[0], own[1], iron],
		),
		m.metal,
	);
}

/** How a box's six faces are painted: its two ends, its top and underneath, its front and back. */
const faces = (
	geo: THREE.BufferGeometry,
	end: SwatchName | "boxSide",
	top: SwatchName,
	front: SwatchName | "boxFront" | "boxInside",
) => {
	const cell = (name: SwatchName | "boxSide" | "boxFront" | "boxInside") =>
		name === "boxSide" || name === "boxFront" || name === "boxInside" ? CELLS[name] : swatch(name);
	return mapped(geo, [cell(end), cell(end), cell(top), cell(top), cell(front), swatch("boxGreen")]);
};

/**
 * A junction box: a steel cabinet on a concrete foot, with a lid that throws the rain off and two doors to the front of
 * it (its own +z). Broken `open`, one door hangs off a hinge and the other's stove in, and there's what was behind them:
 * the bars and the coils, black with soot, and cable hanging out of it.
 */
export function junctionPieces(h: Vec3, m: PropMaterials, add: Add, open: boolean): void {
	const foot = -h.y;
	const plinth = 0.1;
	const lid = 0.05;
	const body = h.y * 2 - plinth - lid;
	const wide = h.x * 2 - 0.05;
	const deep = h.z * 2 - 0.05;
	const mid = foot + plinth + body / 2;
	const front = deep / 2;
	add(
		plain(placed(new THREE.BoxGeometry(h.x * 2, plinth, h.z * 2), [0, foot + plinth / 2, 0]), "concrete"),
		m.concrete,
	);
	// The lid, a little lower to the front.
	const top = new THREE.BoxGeometry(h.x * 2, lid * 0.6, h.z * 2);
	const pos = top.getAttribute("position") as THREE.BufferAttribute;
	for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) - (pos.getZ(i) / h.z) * lid * 0.2);
	add(plain(placed(top, [0, h.y - lid / 2, 0]), "boxGreen"), m.cabinet);
	if (!open) {
		add(
			faces(placed(new THREE.BoxGeometry(wide, body, deep), [0, mid, 0]), "boxSide", "boxGreen", "boxFront"),
			m.cabinet,
		);
		// The handle, stood off the door.
		add(
			plain(placed(new THREE.BoxGeometry(0.018, 0.13, 0.016), [0.055, mid - 0.03, front + 0.014]), "silver"),
			m.cabinet,
			true,
			false,
		);
		return;
	}
	// Opened up: its back, its sides, its floor, and the plate everything's fixed to.
	const wall = 0.02;
	for (const s of [-1, 1])
		add(
			faces(
				placed(new THREE.BoxGeometry(wall, body, deep), [s * (wide / 2 - wall / 2), mid, 0]),
				"boxSide",
				"boxGreen",
				"scorched",
			),
			m.cabinet,
		);
	add(
		plain(placed(new THREE.BoxGeometry(wide - wall * 2, body, wall), [0, mid, -front + wall / 2]), "boxGreen"),
		m.cabinet,
	);
	add(
		plain(
			placed(new THREE.BoxGeometry(wide - wall * 2, wall, deep - wall), [0, foot + plinth + wall / 2, 0]),
			"scorched",
		),
		m.cabinet,
	);
	const plate = new THREE.PlaneGeometry(wide - wall * 2, body - wall);
	add(mapped(placed(plate, [0, mid + wall / 2, -front + wall + 0.045]), CELLS.boxInside), m.cabinet, false, false);
	// One of its doors has gone; the other's stove in, hanging by one hinge.
	const half = wide / 2 - 0.004;
	const leaf = new THREE.BoxGeometry(half, body - 0.02, 0.014, 3, 3, 1);
	const p = leaf.getAttribute("position") as THREE.BufferAttribute;
	for (let i = 0; i < p.count; i++) {
		const u = p.getX(i) / (half / 2);
		const v = p.getY(i) / (body / 2);
		// (Pushed in at its middle, the corner away from the hinge folded back.)
		p.setZ(i, p.getZ(i) - 0.055 * (1 - u * u) * (1 - v * v) + (u > 0.3 && v > 0.3 ? 0.03 : 0));
	}
	leaf.computeVertexNormals();
	leaf.translate(half / 2, 0, 0);
	add(
		mapped(leaf, CELLS.boxFront, (q, n) =>
			n.z < 0.3 ? [0.5, 0.5, swatch("scorched")] : [q.x / wide, 0.5 + q.y / body, CELLS.boxFront],
		)
			.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.05, 0.3, -0.06)))
			.translate(-wide / 2 + 0.01, mid - 0.03, front - 0.02),
		m.cabinet,
	);
	// Coils, and what has come away of the cable.
	for (const [x, y] of [
		[0.1, -0.24],
		[0.27, -0.2],
	] as const)
		add(
			plain(placed(new THREE.TorusGeometry(0.05, 0.02, 4, 10), [x, y, -front + 0.085]), "copper"),
			m.cabinet,
			false,
			false,
		);
	for (const [color, x, out, down] of [
		["cableRed", 0.07, 0.05, -0.36],
		["cableBlue", 0.17, 0.06, -0.47],
		["hose", 0.26, 0.03, -0.3],
	] as const) {
		const hangs = new THREE.CatmullRomCurve3([
			new THREE.Vector3(x, 0.2, -front + 0.07),
			new THREE.Vector3(x + 0.03, 0.05, 0.02),
			new THREE.Vector3(x - 0.02, -0.18, 0.06 + out * 0.6),
			new THREE.Vector3(x + 0.04, down, front - 0.06 + out),
		]);
		add(plain(new THREE.TubeGeometry(hangs, 7, 0.011, 4, false), color), m.cabinet, false, false);
	}
}
