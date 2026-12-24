import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { CELLS, type SwatchName, swatch } from "./propPaint";
import { type Add, bothSides, lying, mapped, type PropMaterials, placed, plain } from "./propPieces";

/**
 * A motorbike (see propShapes.ts), its front to +z and all of it inside the prop's box: a big plain twin with nothing
 * over its engine. Its frame runs under that, which is where it's picked up by (`PropSpec.palms`).
 */

/** Its wheels: how big, and how far fore and aft of its middle their hubs are. */
const WHEEL = { radius: 0.3, tyre: 0.052, front: 0.7, back: -0.68 } as const;

export function bikePieces(h: Vec3, m: PropMaterials, add: Add): void {
	const hub = -h.y + WHEEL.radius;
	const part = (
		geo: THREE.BufferGeometry,
		at: [number, number, number],
		color: SwatchName,
		turn?: THREE.Euler,
		shadow = true,
	) => add(plain(placed(geo, at, turn), color), m.cabinet, shadow, shadow);
	/** A round bar from one place to another. */
	const bar = (
		a: readonly [number, number, number],
		b: readonly [number, number, number],
		r: number,
		color: SwatchName,
		sides = 6,
		shadow = true,
	) => {
		const from = new THREE.Vector3(...a);
		const to = new THREE.Vector3(...b);
		const geo = new THREE.CylinderGeometry(r, r, from.distanceTo(to), sides, 1, true);
		geo.applyQuaternion(
			new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()),
		);
		part(geo, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], color, undefined, shadow);
	};
	const tube = (points: [number, number, number][], r: number, color: SwatchName, along = 8, sides = 5) =>
		part(
			new THREE.TubeGeometry(
				new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))),
				along,
				r,
				sides,
				false,
			),
			[0, 0, 0],
			color,
		);
	const wheel = (z: number, wide: number) => {
		const { radius, tyre } = WHEEL;
		const rubber = new THREE.TorusGeometry(radius - tyre, tyre, 6, 18).rotateY(Math.PI / 2);
		rubber.scale(wide, 1, 1);
		part(rubber, [0, hub, z], "rubber");
		part(
			new THREE.TorusGeometry(radius - tyre * 1.9, 0.016, 3, 16).rotateY(Math.PI / 2).scale(1.9, 1, 1),
			[0, hub, z],
			"darkPaint",
			undefined,
			false,
		);
		part(lying(new THREE.CylinderGeometry(0.045, 0.045, 0.13, 8), "x"), [0, hub, z], "darkPaint", undefined, false);
		for (let k = 0; k < 3; k++)
			part(
				new THREE.BoxGeometry(0.034, (radius - tyre * 1.9) * 2, 0.03),
				[0, hub, z],
				"darkPaint",
				new THREE.Euler((k * Math.PI) / 3 + 0.2, 0, 0),
				false,
			);
	};
	wheel(WHEEL.front, 1);
	wheel(WHEEL.back, 1.35);
	// Brake discs.
	part(
		lying(new THREE.CylinderGeometry(0.135, 0.135, 0.008, 14), "x"),
		[0.075, hub, WHEEL.front],
		"steel",
		undefined,
		false,
	);
	part(
		lying(new THREE.CylinderGeometry(0.1, 0.1, 0.008, 12), "x"),
		[-0.09, hub, WHEEL.back],
		"steel",
		undefined,
		false,
	);
	// The forks, raked back to the yokes; a mudguard between them.
	for (const s of [-1, 1]) {
		bar([s * 0.092, hub, WHEEL.front], [s * 0.092, 0.05, 0.545], 0.028, "darkPaint");
		bar([s * 0.092, 0.03, 0.55], [s * 0.092, 0.37, 0.4], 0.02, "chrome");
	}
	for (const [y, z] of [
		[0.2, 0.475],
		[0.35, 0.405],
	] as const)
		part(new THREE.BoxGeometry(0.24, 0.03, 0.075), [0, y, z], "darkPaint", new THREE.Euler(-0.4, 0, 0));
	const guard = new THREE.CylinderGeometry(WHEEL.radius + 0.022, WHEEL.radius + 0.022, 0.13, 8, 1, true, -0.55, 1.9);
	part(bothSides(lying(guard, "x"), 0.006), [0, hub, WHEEL.front], "bikeRed", new THREE.Euler(-1.15, 0, 0));
	// The headlamp, in a bowl; two clocks behind it.
	const lamp = lying(new THREE.CylinderGeometry(0.1, 0.06, 0.12, 12), "z");
	part(lamp, [0, 0.26, 0.575], "black");
	add(
		plain(placed(lying(new THREE.CylinderGeometry(0.09, 0.09, 0.012, 12), "z"), [0, 0.26, 0.64]), "lens"),
		m.cabinet,
		false,
		false,
	);
	for (const s of [-1, 1])
		part(
			new THREE.CylinderGeometry(0.036, 0.03, 0.045, 8),
			[s * 0.045, 0.405, 0.45],
			"black",
			new THREE.Euler(0.5, 0, 0),
			false,
		);
	// The bars, with their grips, a lever each and a mirror each.
	tube(
		[
			[-0.285, 0.41, 0.245],
			[-0.17, 0.44, 0.31],
			[-0.07, 0.385, 0.395],
			[0.07, 0.385, 0.395],
			[0.17, 0.44, 0.31],
			[0.285, 0.41, 0.245],
		],
		0.0125,
		"chrome",
		12,
	);
	for (const s of [-1, 1]) {
		bar([s * 0.175, 0.437, 0.305], [s * 0.29, 0.409, 0.242], 0.019, "rubber", 7);
		bar([s * 0.15, 0.435, 0.345], [s * 0.255, 0.41, 0.3], 0.006, "steel", 4, false);
		bar([s * 0.17, 0.44, 0.31], [s * 0.225, 0.505, 0.29], 0.006, "black", 4, false);
		const mirror = lying(new THREE.CylinderGeometry(0.034, 0.03, 0.014, 9), "z").scale(1.2, 0.75, 1);
		part(mirror, [s * 0.245, 0.513, 0.285], "black", undefined, false);
	}
	// The tank, seen from above a drop, from the side a hump; and the seat and the tail behind it.
	const tank = new THREE.SphereGeometry(1, 12, 8);
	const at = tank.getAttribute("position") as THREE.BufferAttribute;
	for (let i = 0; i < at.count; i++) {
		const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
		// (Narrower to the back, where the knees go; flat underneath.)
		const wide = 0.135 * (0.78 + 0.26 * z);
		at.setXYZ(i, x * wide, Math.max(-0.55, y) * 0.125 + 0.03 * z * (1 - Math.abs(x)), z * 0.265);
	}
	tank.computeVertexNormals();
	add(
		mapped(placed(tank, [0, 0.225, 0.13]), CELLS.bikeTank, (p) => [
			0.5 - ((p.z - 0.13) / 0.53) * Math.sign(p.x || 1),
			// (Each side of it has half the picture: from the foot of it to the top.)
			(p.x >= 0 ? 0.5 : 0) + 0.5 * Math.min(1, Math.max(0, (p.y - 0.15) / 0.2)),
		]),
		m.cabinet,
	);
	part(
		lying(new THREE.CylinderGeometry(0.034, 0.034, 0.014, 10), "z").rotateX(Math.PI / 2),
		[0, 0.36, 0.18],
		"chrome",
		undefined,
		false,
	);
	const seat = new THREE.BoxGeometry(0.2, 0.075, 0.56, 2, 1, 4);
	const pad = seat.getAttribute("position") as THREE.BufferAttribute;
	for (let i = 0; i < pad.count; i++) {
		const t = pad.getZ(i) / 0.28;
		const up = pad.getY(i) > 0 ? 1 : 0;
		const wide = 0.72 + 0.28 * Math.cos((t + 0.35) * 1.4);
		pad.setX(i, pad.getX(i) * wide);
		pad.setY(
			i,
			pad.getY(i) +
				0.055 * Math.max(0, -t) ** 1.4 +
				0.02 * Math.max(0, t) -
				up * 0.018 * Math.abs(pad.getX(i) / 0.1) ** 2,
		);
	}
	seat.computeVertexNormals();
	part(seat, [0, 0.205, -0.37], "leather");
	const tail = new THREE.CylinderGeometry(0.03, 0.1, 0.3, 8, 1).scale(1, 1, 0.62);
	part(lying(tail, "z").rotateY(Math.PI).rotateX(-0.16), [0, 0.215, -0.735], "bikeRed");
	add(plain(placed(new THREE.BoxGeometry(0.1, 0.045, 0.03), [0, 0.235, -0.885]), "tailRed"), m.cabinet, false, false);
	const plate = new THREE.BoxGeometry(0.19, 0.12, 0.008);
	const black = swatch("black");
	add(
		mapped(placed(plate, [0, 0.045, -0.905], new THREE.Euler(0.3, 0, 0)), [
			black,
			black,
			black,
			black,
			black,
			CELLS.bikePlate,
		]),
		m.cabinet,
		false,
		false,
	);
	bar([0, 0.2, -0.82], [0, 0.07, -0.9], 0.014, "black", 4, false);
	// The frame: down from the yokes, under the engine and up to the seat, one tube each side of it.
	for (const s of [-1, 1]) {
		tube(
			[
				[s * 0.03, 0.27, 0.4],
				[s * 0.095, 0.02, 0.33],
				[s * 0.105, -0.27, 0.22],
				[s * 0.105, -0.28, -0.14],
				[s * 0.1, -0.05, -0.27],
				[s * 0.085, 0.15, -0.42],
				[s * 0.06, 0.17, -0.72],
			],
			0.0165,
			"black",
			13,
			4,
		);
		// The arm the back wheel's on, and its spring.
		bar([s * 0.1, -0.2, -0.2], [s * 0.1, hub, WHEEL.back], 0.024, "darkPaint", 4);
		bar([s * 0.115, -0.2, -0.6], [s * 0.095, 0.13, -0.46], 0.024, "steel", 6);
		// The pegs.
		part(
			lying(new THREE.CylinderGeometry(0.014, 0.014, 0.11, 6), "x"),
			[s * 0.19, -0.2, -0.13],
			"rubber",
			undefined,
			false,
		);
	}
	// The engine: its case, two barrels leaning apart, and the pipes down from them and back to a silencer.
	const steel = swatch("steel");
	const engine = CELLS.bikeEngine;
	add(
		mapped(placed(new THREE.BoxGeometry(0.24, 0.2, 0.36), [0, -0.165, 0.04]), [
			engine,
			engine,
			steel,
			steel,
			steel,
			steel,
		]),
		m.cabinet,
	);
	for (const [z, lean] of [
		[0.17, 0.42],
		[-0.08, -0.3],
	] as const)
		add(
			mapped(placed(new THREE.BoxGeometry(0.19, 0.22, 0.13), [0, 0.02, z], new THREE.Euler(lean, 0, 0)), [
				engine,
				engine,
				steel,
				steel,
				engine,
				engine,
			]),
			m.cabinet,
		);
	tube(
		[
			[-0.06, 0.04, 0.27],
			[-0.12, -0.08, 0.34],
			[-0.14, -0.26, 0.22],
			[-0.15, -0.29, -0.1],
			[-0.155, -0.25, -0.38],
		],
		0.021,
		"chrome",
		9,
		6,
	);
	const silencer = lying(new THREE.CylinderGeometry(0.036, 0.048, 0.44, 9), "z");
	part(silencer, [-0.16, -0.215, -0.58], "chrome", new THREE.Euler(0.12, 0, 0));
	part(
		lying(new THREE.CylinderGeometry(0.026, 0.026, 0.01, 8), "z"),
		[-0.16, -0.188, -0.802],
		"black",
		new THREE.Euler(0.12, 0, 0),
		false,
	);
	// The stand, folded out: it's what it's leaning on, if it isn't lying there.
	bar([0.1, -0.29, -0.06], [0.2, -h.y + 0.012, 0.03], 0.012, "black", 4, false);
}
