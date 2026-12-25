import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { abs, attribute, cameraPosition, float, mix, positionWorld, smoothstep, step, uniform, vec2 } from "three/tsl";
import * as THREE from "three/webgpu";
import { KERB } from "../anim/kerbs";
import { SEARCH } from "../content/helicopter";
import { POLICE } from "../content/police";
import { type Below, Flight } from "../helicopter";
import type { Vec3 } from "../sim/vec";
import { paintMaterial } from "./carModel";
import { carAttributes, FINISH } from "./carShapes";
import { leftBefore } from "./dust";
import { OVER_FIGHTERS } from "./heroRig";
import { look, muted } from "./look";
import { outline } from "./outline";
import { onRoad } from "./roads";
import { BIG, unseen } from "./shadows";
import { type Alight, SEARCH_FROM, SEARCH_ON } from "./weather";

/** What's seen of it (metres; its own right is -x, and forward is z). */
export const HELICOPTER_LOOK = {
	/** Its rotor: how far out, how high up, how far back, and how fast it seems to go round (turns a second: a blur, and never a flicker). */
	rotor: { out: 5.1, up: 2.02, back: -0.3, turns: 0.23 },
	/** The one on its tail. */
	tail: { out: 0.85, at: [-0.16, 0.95, -7.7] },
	/** How much the blur of them covers of what's behind it, and how much more where a blade is. */
	blur: { all: 0.13, blade: 0.42 },
	/** Where its searchlight hangs, under its nose; and how big the glare of that is. */
	lamp: { at: [0.42, -1.32, 1.7], glare: 1.5 },
	/** The lamps it has on in the dark: red on its left, green on its right, white on its tail. They never blink. */
	lamps: [
		{ at: [1.1, -0.3, 0.2], color: 0xff2a1c },
		{ at: [-1.1, -0.3, 0.2], color: 0x1cff5a },
		{ at: [0, 1.95, -8.1], color: 0xf2f4ff },
	],
	/**
	 * The beam: as thick as it says at so wide, thicker nearer the lamp (no more than so much), and thinner on the way
	 * down, as the light in it's spread wider. There's none of it in the last of the way to the ground (from here down to
	 * there), nor right by the camera; and none as the picture turns away from where it comes from, when it would go across
	 * it (from all of it, near enough straight ahead, to none: a cosine).
	 */
	beam: { wide: 1.8, most: 1.6, foot: [0.4, 2.6], near: [2, 6], ahead: [0.35, 0.05] },
	/** The comic look's street has no light of its own to fall on it: a flat pale round of it, covering so much of what's there, this far over it. */
	round: { covers: 0.2, over: 0.04 },
	/** Its shadow's thrown from no further up the way to the sun than this. */
	shade: 26,
} as const;
const LOOK = HELICOPTER_LOOK;

/** What a piece of the see-through part of it is: a rotor's blur, the beam, a lamp's glare, or that round of light (or one that isn't over a road). */
const IS = { rotor: 0, beam: 1, glare: 2, round: 3, pavement: 4 } as const;

/** A tube's rings: how far along it each is (z), how high its middle is, and half how wide and how high it is there. */
type Ring = readonly [z: number, y: number, w: number, h: number];
const HULL: readonly Ring[] = [
	[2.95, -0.42, 0.05, 0.05],
	[2.75, -0.38, 0.44, 0.36],
	[2.2, -0.22, 0.8, 0.66],
	[1.4, -0.02, 1, 0.92],
	[0.3, 0.06, 1.05, 1],
	[-0.8, 0.08, 1, 0.98],
	[-1.7, 0.22, 0.72, 0.74],
	[-2.5, 0.42, 0.34, 0.4],
	[-3.1, 0.52, 0.21, 0.25],
	[-7.9, 0.8, 0.1, 0.13],
];
/** Back to the first of these rings its nose is glass, but for underneath; its doors' windows go on to the next, and the band to the last. */
const [NOSE, DOORS, TAIL] = [3, 5, 9];
/** What its engine's in, along the top of it. */
const COWL: readonly Ring[] = [
	[0.8, 0.98, 0.1, 0.05],
	[0.4, 1.12, 0.42, 0.26],
	[-0.4, 1.2, 0.5, 0.36],
	[-1.6, 1.12, 0.42, 0.32],
	[-2.3, 0.9, 0.16, 0.14],
];

/**
 * Round its hull (degrees, from its left side up over the top): the first two are the edges of the band along that side,
 * and over that, up to the next, its windows; and the same down the other.
 */
const ROUND_HULL = [-8, 9, 41, 68, 112, 139, 171, 188, 216, 250, 290, 324];
/** So many sides, all alike. */
const even = (sides: number) => Array.from({ length: sides }, (_, k) => ((k + 0.5) / sides) * 360);

/** A skin over these rings, its corners so far round each of them (squarer than a barrel), closed at both ends. */
function loft(rings: readonly Ring[], corners: readonly number[]): THREE.BufferGeometry {
	const at: number[] = [];
	const index: number[] = [];
	const flat = (v: number) => Math.sign(v) * Math.abs(v) ** 0.8;
	for (const [z, y, w, h] of rings) {
		for (const degrees of corners) {
			const a = THREE.MathUtils.degToRad(degrees);
			at.push(flat(Math.cos(a)) * w, y + flat(Math.sin(a)) * h, z);
		}
	}
	const sides = corners.length;
	for (let r = 0; r + 1 < rings.length; r++) {
		for (let k = 0; k < sides; k++) {
			const [a, b] = [r * sides + k, r * sides + ((k + 1) % sides)];
			index.push(a, a + sides, b, b, a + sides, b + sides);
		}
	}
	const last = (rings.length - 1) * sides;
	for (let k = 1; k < sides - 1; k++) index.push(0, k, k + 1, last, last + k + 1, last + k);
	const g = new THREE.BufferGeometry();
	g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
	g.setIndex(index);
	g.computeVertexNormals();
	return g;
}

type Point = readonly [number, number, number];

/** A straight piece from here to there, so wide and so thick: a leg, a skid, a fin. */
function bar(from: Point, to: Point, wide: number, thick: number): THREE.BufferGeometry {
	const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
	const turned = new THREE.Matrix4().lookAt(b, a, new THREE.Vector3(0, 1, 0.001));
	const g = new THREE.BoxGeometry(wide, thick, a.distanceTo(b));
	return g.applyMatrix4(turned.setPosition(a.add(b).multiplyScalar(0.5)));
}
/** The skids it stands on, and their legs. */
const skids = () =>
	[1, -1].flatMap((side) => [
		bar([side * 1.05, -1.6, -1.6], [side * 1.05, -1.6, 1.5], 0.08, 0.08),
		bar([side * 1.05, -1.6, 1.5], [side * 1.05, -1.4, 2], 0.08, 0.08),
		bar([side * 1.05, -1.6, -0.9], [side * 0.6, -0.75, -0.8], 0.07, 0.07),
		bar([side * 1.05, -1.6, 0.9], [side * 0.6, -0.75, 0.8], 0.07, 0.07),
	]);
const fins = () => [
	bar([0, 0.55, -7.5], [0, 2.05, -8.15], 0.09, 0.8),
	bar([0, 0.75, -7.7], [0, 0.05, -7.95], 0.07, 0.45),
	bar([-1.15, 0.72, -6.3], [1.15, 0.72, -6.3], 0.45, 0.06),
];

/** These in one, with nothing kept of their points but where they are and which way they face. */
function plain(shapes: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
	const all = shapes.map((g) => {
		const own = g.index ? g.toNonIndexed() : g.clone();
		own.deleteAttribute("uv");
		return own;
	});
	return mergeGeometries(all) as THREE.BufferGeometry;
}
/** The same in one colour and finish of a car's (see `FINISH`): its points carry what everything in the cars' paint does. */
const done = (shapes: readonly THREE.BufferGeometry[], color: number, finish: keyof typeof FINISH) =>
	carAttributes(plain(shapes), color, FINISH[finish]);

/** All of it that's solid, in the cars' own paint: its hull, but for what's glass and the pale band along it, and what's on that. */
export function helicopterShape(): THREE.BufferGeometry {
	const skin = plain([loft(HULL, ROUND_HULL)]);
	const [P, N] = [skin.getAttribute("position"), skin.getAttribute("normal")];
	const [paint, glass, band]: number[][] = [[], [], []];
	const sides = ROUND_HULL.length;
	for (let i = 0; i < P.count; i += 3) {
		// (Two triangles to a side, from ring to ring; and the two ends after all of those.)
		const [side, ring] = [Math.floor(i / 6) % sides, Math.floor(i / 6 / sides)];
		const aside = side === 1 || side === 5;
		const windows = ring < NOSE ? side < 7 : ring < DOORS && aside;
		const pale = ring >= NOSE && ring < TAIL && (side === 0 || side === 6);
		(windows ? glass : pale ? band : paint)?.push(i, i + 1, i + 2);
	}
	const only = (which: readonly number[] = []) => {
		const own = new THREE.BufferGeometry();
		const taken = (from: typeof P) => which.flatMap((i) => [from.getX(i), from.getY(i), from.getZ(i)]);
		own.setAttribute("position", new THREE.Float32BufferAttribute(taken(P), 3));
		own.setAttribute("normal", new THREE.Float32BufferAttribute(taken(N), 3));
		return own;
	};
	const { rotor, lamp } = LOOK;
	return mergeGeometries([
		done([only(paint), loft(COWL, even(8)), ...fins()], muted(POLICE.paint), "paint"),
		done([only(band)], 0xe6e3da, "plastic"),
		done([only(glass)], 0x07090c, "gloss"),
		done(
			[
				...skids(),
				new THREE.CylinderGeometry(0.1, 0.13, 0.75, 6).translate(0, 1.7, rotor.back),
				new THREE.BoxGeometry(0.55, 0.14, 0.55).translate(0, rotor.up - 0.04, rotor.back),
				new THREE.CylinderGeometry(0.26, 0.2, 0.36, 8).translate(...lamp.at),
			],
			0x17181a,
			"black",
		),
	]) as THREE.BufferGeometry;
}

/** What throws its shadow: about its outline, in as few faces as will do; and its blades by themselves, as they go round. */
const shadowShape = () => plain([loft(HULL, even(6)), ...fins(), ...skids()]);
const bladesShape = () => {
	const long = LOOK.rotor.out * 2;
	return plain([new THREE.BoxGeometry(long, 0.03, 0.34), new THREE.BoxGeometry(0.34, 0.03, long)]);
};

/**
 * Points for the see-through material: where each is; where on its own piece that is, which kind of piece it's of (`IS`)
 * and how much there is of it; and its colour.
 */
function pieces(points: number, index: readonly number[]): THREE.BufferGeometry {
	const g = new THREE.BufferGeometry();
	const room = (size: number) => new THREE.BufferAttribute(new Float32Array(points * size), size);
	g.setAttribute("position", room(3));
	g.setAttribute("piece", room(4));
	g.setAttribute("tint", room(3));
	g.setIndex([...index]);
	return g;
}

/** Its two rotors, as the blur they are: a disc each. */
function blurs(): THREE.BufferGeometry {
	const { rotor, tail } = LOOK;
	const [round, small] = [22, 12];
	const index: number[] = [];
	for (const [n, first] of [
		[round, 0],
		[small, round + 1],
	] as const)
		for (let k = 0; k < n; k++) index.push(first, first + 1 + k, first + 1 + ((k + 1) % n));
	const g = pieces(round + small + 2, index);
	const [at, piece, tint] = [g.getAttribute("position"), g.getAttribute("piece"), g.getAttribute("tint")];
	let i = 0;
	const point = (x: number, y: number, z: number, u: number, v: number) => {
		at.setXYZ(i, x, y, z);
		piece.setXYZW(i, u, v, IS.rotor, 1);
		tint.setXYZ(i, 0.05, 0.052, 0.058);
		i++;
	};
	const rim = (n: number, put: (u: number, v: number) => void) => {
		put(0, 0);
		for (let k = 0; k < n; k++) put(Math.cos((k / n) * Math.PI * 2) * 1.01, Math.sin((k / n) * Math.PI * 2) * 1.01);
	};
	rim(round, (u, v) => point(u * rotor.out, rotor.up, v * rotor.out + rotor.back, u, v));
	rim(small, (u, v) => point(tail.at[0], tail.at[1] + u * tail.out, tail.at[2] + v * tail.out, u, v));
	return g;
}

/** How far round its rotors are (a cosine and a sine). */
const ROUND = uniform(new THREE.Vector2(1, 0));

let material: THREE.MeshBasicNodeMaterial | null = null;
/** The one material for all there is of it that's see-through: the blur of its rotors, its beam, the glare of its lamps. */
function softly(): THREE.MeshBasicNodeMaterial {
	if (material) return material;
	const m = new THREE.MeshBasicNodeMaterial({
		transparent: true,
		depthWrite: false,
		side: THREE.DoubleSide,
		// (Or three.js draws it twice, its back and then its front, each by a shader of its own.)
		forceSinglePass: true,
		...OVER_FIGHTERS,
	});
	m.fog = false;
	const piece = attribute<"vec4">("piece", "vec4");
	const [x, y, is, much] = [piece.x, piece.y, piece.z, piece.w];
	const out = vec2(x, y).length();
	// A rotor: a little dark all over, and more so where a blade is, its edges lost.
	const blades = abs(x.mul(ROUND.x).add(y.mul(ROUND.y))).min(abs(y.mul(ROUND.x).sub(x.mul(ROUND.y))));
	const broad = out.mul(0.09).add(0.02);
	const blade = smoothstep(broad.mul(0.2), broad, blades).oneMinus();
	const { blur, beam: b } = LOOK;
	const rotor = blade
		.mul(blur.blade)
		.add(blur.all)
		.mul(smoothstep(0.94, 1, out).oneMinus());
	// The beam: `x` is how far out from the middle of it, and `y` how wide it is there, so it's by how much of it is looked
	// through.
	const wide = y.max(0.01);
	const across = x.div(wide);
	const through = across.mul(across).oneMinus().max(0);
	const beam = through
		.mul(through.sqrt())
		.mul(float(b.wide).div(wide).min(b.most))
		.mul(smoothstep(b.foot[0], b.foot[1], positionWorld.y.sub(SEARCH_ON.y)))
		.mul(smoothstep(b.near[0], b.near[1], positionWorld.sub(cameraPosition).length()));
	// A lamp's glare: soft all round, and burnt out in the middle. And the comic look's round of light: flat.
	const glare = out.oneMinus().max(0).pow(3).mul(1.6);
	const rim = smoothstep(0.9, 0.94, out).oneMinus();
	const round = look().shading === "pbr" ? rim : rim.mul(onRoad(positionWorld.xz).mul(step(3.5, is)).oneMinus());
	m.colorNode = attribute<"vec3">("tint", "vec3");
	m.opacityNode = mix(mix(rotor, beam, step(0.5, is)), mix(glare, round, step(2.5, is)), step(1.5, is))
		.mul(much)
		.mul(leftBefore(float(0.35), float(0.4), float(1.1)))
		.clamp(0, 1);
	material = m;
	return m;
}

/** What there is of its light to be seen in the air, a piece at a time: written afresh each frame, turned to the camera. */
class Glows {
	readonly mesh: THREE.Mesh;
	private readonly at: THREE.BufferAttribute;
	private readonly piece: THREE.BufferAttribute;
	private readonly tint: THREE.BufferAttribute;
	private readonly color = new THREE.Color();
	private readonly corner = new THREE.Vector3();
	private n = 0;

	constructor(most: number) {
		const index: number[] = [];
		for (let q = 0; q < most; q++) index.push(...[0, 1, 2, 0, 2, 3].map((i) => q * 4 + i));
		const g = pieces(most * 4, index);
		this.mesh = new THREE.Mesh(g, softly());
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 7;
		const own = (name: string) => {
			const a = g.getAttribute(name) as THREE.BufferAttribute;
			return a.setUsage(THREE.DynamicDrawUsage);
		};
		this.at = own("position");
		this.piece = own("piece");
		this.tint = own("tint");
	}

	begin(): void {
		this.n = 0;
	}

	/** One with this middle, its corners so far out to each side of it (`across`) and up and down it (`up`). */
	put(mid: THREE.Vector3, across: THREE.Vector3, up: THREE.Vector3, is: number, much: number, color: number): void {
		this.color.setHex(color);
		for (const [u, v] of CORNERS) {
			this.corner.copy(mid).addScaledVector(across, u).addScaledVector(up, v);
			this.point(u, v, is, much);
		}
	}

	/** The beam: from its lamp to what it's on, half so wide at each end of it (`side`: the way across it). */
	beam(
		from: THREE.Vector3,
		to: THREE.Vector3,
		side: THREE.Vector3,
		wide: readonly [number, number],
		much: number,
	): void {
		this.color.setHex(SEARCH.color);
		for (const [u, v] of CORNERS) {
			const half = v < 0 ? wide[0] : wide[1];
			this.corner.copy(v < 0 ? from : to).addScaledVector(side, u * half);
			this.point(u * half, half, IS.beam, much);
		}
	}

	private point(x: number, y: number, is: number, much: number): void {
		const { n, corner: p, color: c } = this;
		this.at.setXYZ(n, p.x, p.y, p.z);
		this.piece.setXYZW(n, x, y, is, much);
		this.tint.setXYZ(n, c.r, c.g, c.b);
		this.n++;
	}

	/** That's all there is of it this frame (with nothing at all, there's nothing to draw). */
	end(): void {
		this.mesh.visible = this.n > 0;
		if (this.n === 0) return;
		this.mesh.geometry.setDrawRange(0, (this.n / 4) * 6);
		for (const a of [this.at, this.piece, this.tint]) a.needsUpdate = true;
	}
}
const CORNERS = [
	[-1, -1],
	[1, -1],
	[1, 1],
	[-1, 1],
] as const;

/** What there is about it, for it to be drawn in: the camera, where the sun's shadows are drawn from, how hard it rains (0..1), and how high the street is drawn. */
export interface Over {
	camera: THREE.PerspectiveCamera;
	sun: Readonly<THREE.Vector3>;
	rain: number;
	ground(x: number, z: number): number;
}

/** No higher than this (m), what its light's on is the street. */
const STREET = 0.5;
/** Its shadow's nowhere that shows past this (m, from the middle of the block); nor from any nearer than so far up the way to the sun. */
const IN = 36;
const LOW = 6;

/**
 * The police's helicopter, over a fight that has gone on (see ANSWER): its shadow going over the street by day, and itself
 * now and then, past the roofs; and in the dark, what its searchlight is on, and the beam of that. All of it is made at the
 * start and hidden, and there's nothing of it to draw till it comes. How it's flown is `Flight`.
 */
export class HelicopterView {
	readonly group = new THREE.Group();
	readonly flight = new Flight();
	/** Its searchlight, for whichever of the street's lights is lent to it (see `StreetLamps`): it's on the two of them too. */
	readonly light: Alight = {
		at: new THREE.Vector3(),
		key: -1,
		level: 0,
		wavers: 1,
		light: { color: SEARCH.color, bright: SEARCH.lent.bright, up: 0 },
	};
	private readonly body = new THREE.Group();
	private readonly glows = new Glows(4 + LOOK.lamps.length);
	private readonly shade = unseen(shadowShape());
	private readonly blades = unseen(bladesShape());
	/** How far round its rotors are (turns). */
	private round = 0;
	private readonly lamp = new THREE.Vector3();
	private readonly down = new THREE.Vector3();
	private readonly side = new THREE.Vector3();
	private readonly up = new THREE.Vector3();
	private readonly spot = new THREE.Vector3();
	private readonly ahead = new THREE.Vector3();

	constructor() {
		this.group.name = "helicopter";
		const shell = new THREE.Mesh(helicopterShape(), paintMaterial(new THREE.Color(muted(POLICE.paint))));
		shell.receiveShadow = true;
		// (Off the ground, and so with no road's dirt on it: a car's goes by how high up a point is.)
		shell.userData.offset = new THREE.Vector3(0, 20, 0);
		outline(shell, 0.05);
		const blur = new THREE.Mesh(blurs(), softly());
		blur.renderOrder = 7;
		this.body.add(shell, blur);
		this.body.rotation.order = this.shade.rotation.order = "YXZ";
		// (The same plain shapes throw it on every graphics setting.)
		this.blades.position.set(0, LOOK.rotor.up, LOOK.rotor.back);
		this.shade.add(this.blades);
		for (const m of [this.shade, this.blades]) m.layers.enable(BIG);
		this.group.add(this.body, this.glows.mesh, this.shade);
		this.showExtras(false);
	}

	/** Where it is, for the ear (null: there's none). */
	get at(): Readonly<Vec3> | null {
		return this.flight.there ? this.flight.at : null;
	}

	/** Another round: it's wherever it would be by then. */
	reset(): void {
		this.flight.reset();
		this.hide();
	}

	/** @param air how long there has been one (`Answer.air`; null: there's none), @param below what's to be seen from up there */
	update(dt: number, air: number | null, below: Readonly<Below>, over: Readonly<Over>): void {
		const { flight, body } = this;
		flight.update(dt, air, below);
		if (!flight.there) {
			this.hide();
			return;
		}
		body.visible = true;
		this.round = (this.round + dt * LOOK.rotor.turns) % 1;
		const a = this.round * Math.PI * 2;
		ROUND.value.set(Math.cos(a), Math.sin(a));
		this.blades.rotation.y = a;
		const { at, yaw, nose, lean } = flight;
		body.position.set(at.x, at.y, at.z);
		body.rotation.set(nose, yaw, lean);
		body.updateMatrixWorld();
		this.shine(below.lamps, over);
		this.cast(below.sun, over.sun);
	}

	/** Drawn once by the warm-up. */
	showExtras(on: boolean): void {
		this.body.visible = this.glows.mesh.visible = this.shade.visible = on;
	}

	private hide(): void {
		this.showExtras(false);
		SEARCH_FROM.value.w = this.light.level = 0;
	}

	/** Its light: where it comes from and what it's on, the beam between them, and its other lamps. */
	private shine(lamps: number, { camera, rain, ground }: Readonly<Over>): void {
		const { glows, light, lamp, down, side, up, spot, ahead, body } = this;
		const { aim, lit } = this.flight;
		// (It's there to see by: all of it wherever the street's own lamps are half lit, and most of it in the gloom of a wet
		// day, when they hardly are. It comes and goes smoothly.)
		const dark = Math.min(1, lamps * 2.7);
		const level = lit * lit * (3 - 2 * lit) * dark;
		lamp.fromArray(LOOK.lamp.at).applyMatrix4(body.matrixWorld);
		SEARCH_FROM.value.set(lamp.x, lamp.y, lamp.z, level);
		// (On the street as that's drawn: down in a road, or a hole dug in it.)
		const on = SEARCH_ON.value.set(aim.x, aim.y < STREET ? aim.y + ground(aim.x, aim.z) : aim.y, aim.z);
		down.subVectors(on, lamp);
		const far = down.length();
		light.level = level;
		light.at.copy(on).addScaledVector(down, -SEARCH.lent.up / far);

		glows.begin();
		if (level > 0.001) {
			camera.getWorldDirection(ahead);
			spot.subVectors(lamp, camera.position);
			const [all, none] = LOOK.beam.ahead;
			const flat = Math.hypot(ahead.x, ahead.z) * Math.hypot(spot.x, spot.z) || 1;
			const facing = (ahead.x * spot.x + ahead.z * spot.z) / flat;
			const seen = Math.max(0, Math.min(1, (facing - none) / (all - none)));
			const { covers, wet } = SEARCH.beam;
			// (Turned to the camera about its own length.)
			side.crossVectors(spot, down).normalize();
			const thick = covers + (wet - covers) * rain;
			glows.beam(lamp, on, side, [0.2, far * SEARCH.wide * (1 - SEARCH.soft * 0.4)], level * seen * thick);
			if (look().shading !== "pbr") {
				// (Longer the way it slants. In the street there are two of them, as that's on two levels: down in the road,
				// where a pavement hides what's under it; and up on that.)
				const reach = far * SEARCH.wide * 0.9;
				const way = Math.atan2(down.x, down.z);
				const slant = Math.max(0.5, -down.y / far);
				side.set(Math.cos(way), 0, -Math.sin(way)).multiplyScalar(reach);
				up.set(Math.sin(way), 0, Math.cos(way)).multiplyScalar(reach / slant);
				const much = LOOK.round.covers * level;
				const street = aim.y < STREET;
				spot.set(on.x, (street ? 0 : aim.y) + LOOK.round.over, on.z);
				glows.put(spot, side, up, street ? IS.pavement : IS.round, much, SEARCH.color);
				spot.y -= KERB.down;
				if (street) glows.put(spot, side, up, IS.round, much, SEARCH.color);
			}
		}
		if (dark > 0) {
			const glare = (p: THREE.Vector3, size: number, much: number, color: number) => {
				side.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(size);
				up.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar(size);
				glows.put(p, side, up, IS.glare, much, color);
			};
			if (level > 0.001) glare(lamp, LOOK.lamp.glare, level, 0xffffff);
			for (const l of LOOK.lamps) glare(spot.fromArray(l.at).applyMatrix4(body.matrixWorld), 0.32, dark, l.color);
		}
		glows.end();
	}

	/**
	 * Its shadow, where that comes down in the block: thrown by a plain shape of it, on the way from there up to it, near
	 * enough to be in what the sun draws (which goes no further up than the roofs).
	 */
	private cast(sun: Readonly<Vec3>, from: Readonly<THREE.Vector3>): void {
		const { at, yaw, nose, lean } = this.flight;
		const { shade } = this;
		const lift = at.y / Math.max(0.05, sun.y);
		const [x, z] = [at.x - sun.x * lift, at.z - sun.z * lift];
		// (As far up as there's room for the length of it, before where that's drawn from.)
		const up = Math.min(lift, LOOK.shade, from.length() - 9 - (x * sun.x + z * sun.z));
		shade.visible = Math.max(Math.abs(x), Math.abs(z)) < IN && up > LOW;
		shade.position.set(x + sun.x * up, sun.y * up, z + sun.z * up);
		shade.rotation.set(nose, yaw, lean);
	}
}
