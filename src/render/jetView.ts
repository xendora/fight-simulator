import {
	attribute,
	cameraPosition,
	cross,
	float,
	floor,
	fract,
	mix,
	normalize,
	positionWorld,
	sin,
	smoothstep,
	step,
	texture,
	uniform,
	varying,
	vec2,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { type Air, leftBefore } from "./dust";
import type { Lighting } from "./effects";
import { noiseTexture } from "./fireView";
import { OVER_FIGHTERS } from "./heroRig";
import { RAIN, RAIN_CLOCK } from "./rain";

/** The water a broken main throws up (see JET for what it does): metres, seconds. */
export const JET_LOOK = {
	/** How many pieces of water there are in one: so many of them the body of it, white with air, so many the mist about it, and the rest drops. */
	count: 1500,
	body: 0.2,
	mist: 0.06,
	/** How high it goes (a little over where it takes anyone's feet), and the least of it a share of that. */
	high: 5.2,
	least: 0.5,
	/** How wide the main is, and how fast it opens out as it goes up (m/s: most of it far less, and the body of it so much of that). */
	wide: 0.1,
	opens: 1.15,
	together: 0.3,
	/** The wind it leans with (the rain's), as a share of that. */
	leans: 0.35,
	/** A drop, drawn out by a film's shutter: how long for each m/s, and half how wide (and never less than so much for each metre off). */
	shutter: 0.036,
	width: [0.004, 0.011],
	pixel: 0.0006,
	/** A piece of its body: half how wide, and how thick, at its foot and once it has broken up (by so far through its way up and down); how long, and for each m/s. */
	rope: { wide: [0.1, 0.36], covers: [0.5, 0.07], breaks: [0.08, 0.62], long: [0.35, 0.085] },
	/** It's all there from so far over the ground (its pieces would end in a straight line where they go into it). */
	foot: 0.22,
	/** The splash a drop makes coming down: how long, how wide and how high. */
	splash: { lasts: 0.2, wide: 0.1, high: 0.13 },
	/** How much of what's behind it covers: a drop, and a puff of the mist (which is so big). */
	covers: 0.55,
	misty: { covers: 0.1, size: [0.6, 1.5] },
	/** So many of the mist's puffs are the foam round its foot instead: how far out, how big, and how thick. */
	foam: { of: 0.5, out: 0.24, size: 0.42, covers: 0.4 },
	/** The share of the light on it that it gives back, a little blue: of the sky's, of what comes up off the ground, the sun's, and of what's near. */
	gives: { sky: 0.6, ground: 0.32, sun: 0.3, near: 0.45 },
	tint: [0.93, 0.98, 1],
	/** It never hides either of the two: thinned to this much along the line of sight to them, this near the middle of them. */
	clear: { to: 0.3, from: 0.45, out: 1.2 },
	/** None in the camera's face. */
	near: [1.2, 3],
} as const;

/** How fast it leaves the main, to go as high as that. */
const G = 9.81;
const SPEED = Math.sqrt(2 * G * JET_LOOK.high);

/** What each jet has of its own: where its main is, how long that has been open, and the light it's in. */
interface Own {
	foot: THREE.Vector3;
	open: number;
	lit: THREE.Color;
}
const NOBODY: Own = { foot: new THREE.Vector3(), open: 0, lit: new THREE.Color(1, 1, 1) };

type F = THREE.Node<"float">;

/** Of three things, the one it is: a drop, a piece of the body (`body` 1) or a puff of mist (`mist` 1). */
const which = (drop: F, body: F, mist: F, isBody: F, isMist: F) => mix(mix(drop, body, isBody), mist, isMist) as F;

/** Its pieces: their corners, and four numbers each of their own. (Seeded, as the rain's are: nothing taken from the fight's.) */
function pieces(count: number): THREE.BufferGeometry {
	const corners = [
		[-1, 0],
		[1, 0],
		[1, 1],
		[-1, 1],
	] as const;
	const seed = new Float32Array(count * 4 * 4);
	const corner = new Float32Array(count * 4 * 2);
	const index = new Uint32Array(count * 6);
	let s = 2468013;
	const next = () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 4294967296;
	};
	for (let i = 0; i < count; i++) {
		const own = [next(), next(), next(), next()];
		for (let k = 0; k < 4; k++) {
			seed.set(own, (i * 4 + k) * 4);
			corner.set(corners[k] as readonly [number, number], (i * 4 + k) * 2);
		}
		index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 4 * 3), 3));
	geometry.setAttribute("seed", new THREE.BufferAttribute(seed, 4));
	geometry.setAttribute("corner", new THREE.BufferAttribute(corner, 2));
	geometry.setIndex(new THREE.BufferAttribute(index, 1));
	return geometry;
}

/** The one material for all of it: each piece goes up and comes down by the rain's clock (the game's), worked out from its own numbers. */
function water(): THREE.MeshBasicNodeMaterial {
	const own = (o: THREE.Object3D | null) => (o?.userData.jet as Own | undefined) ?? NOBODY;
	const open = uniform(0).onObjectUpdate(({ object }) => own(object).open);
	const lit = uniform(new THREE.Color()).onObjectUpdate(({ object }) => own(object).lit);
	const foot = uniform(new THREE.Vector3()).onObjectUpdate(({ object }) => own(object).foot);
	const { splash, misty, rope, foam } = JET_LOOK;

	const r = attribute<"vec4">("seed", "vec4");
	const k = attribute<"vec2">("corner", "vec2");
	const roll = fract(r.y.mul(37.7));
	const isMist = step(roll, JET_LOOK.mist);
	const isBody = step(roll, JET_LOOK.mist + JET_LOOK.body).sub(isMist);

	// How fast it goes up: most of them nearly all the way, some falling out of it lower down.
	const up = mix(float(Math.sqrt(JET_LOOK.least)), float(1), r.x.sqrt()).mul(SPEED);
	const flies = up.mul(2 / G);
	// Each comes round again as soon as it's down and its splash is over, and not the same way twice.
	const round = flies.add(splash.lasts);
	const beat = RAIN_CLOCK.div(round).add(r.w);
	const t = fract(beat).mul(round);
	const turn = fract(floor(beat).mul(0.618).add(r.y));
	const angle = turn.mul(Math.PI * 2);
	const way = vec2(sin(angle.add(Math.PI / 2)), sin(angle));
	// (None that would have left before the main was open: so it starts at the ground.)
	const there = step(t, open);

	const falls = t.min(flies);
	const out = r.z
		.mul(r.z)
		.mul(JET_LOOK.opens)
		.add(0.06)
		.mul(mix(float(1), float(JET_LOOK.together), isBody));
	const flat = way.mul(out).add(vec2(RAIN.wind[0], RAIN.wind[1]).mul(JET_LOOK.leans).mul(falls.div(2)));
	const high = up
		.mul(falls)
		.sub(falls.mul(falls).mul(G / 2))
		.max(0);
	const off = way.mul(r.z).mul(JET_LOOK.wide).add(flat.mul(falls));
	const low = step(r.x, foam.of).mul(isMist);
	const at = foot.add(mix(vec3(off.x, high, off.y), vec3(way.x.mul(foam.out), 0.1, way.y.mul(foam.out)), low));
	const vel = vec3(flat.x, up.sub(falls.mul(G)), flat.y);
	const speed = vel.length().max(0.01);
	const toCamera = cameraPosition.sub(at);
	const away = toCamera.length();

	// A streak along the way it's going, as a film has it; mist and splashes stand up. All of them turned to the camera.
	const down = step(flies, t);
	const late = t.sub(flies).div(splash.lasts).clamp(0, 1);
	const along = normalize(mix(vel.div(speed), vec3(0, 1, 0), isMist.max(down)));
	const across = normalize(cross(along, toCamera.div(away)));
	const broken = smoothstep(rope.breaks[0], rope.breaks[1], falls.div(flies));
	const puff = mix(
		mix(float(misty.size[0]), float(misty.size[1]), falls.div(flies)).mul(r.x.add(0.5)),
		float(foam.size),
		low,
	);
	// (The foam comes and goes, each puff of it by its own time.)
	const thick = varying(mix(float(misty.covers), sin(t.div(flies).clamp(0, 1).mul(Math.PI)).mul(foam.covers), low));
	const inAir = {
		wide: which(
			mix(float(JET_LOOK.width[0]), float(JET_LOOK.width[1]), r.z).max(away.mul(JET_LOOK.pixel)) as F,
			mix(float(rope.wide[0]), float(rope.wide[1]), broken) as F,
			puff.mul(0.5) as F,
			isBody as F,
			isMist as F,
		),
		long: which(
			speed.mul(JET_LOOK.shutter).add(0.03) as F,
			speed.mul(rope.long[1]).add(rope.long[0]) as F,
			puff as F,
			isBody as F,
			isMist as F,
		),
	};
	const wide = mix(inAir.wide, late.sqrt().mul(splash.wide).add(0.02), down);
	const long = mix(inAir.long, late.sqrt().mul(splash.high).add(0.01), down);
	const from = mix(k.y.sub(0.5), k.y, down);

	const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, ...OVER_FIGHTERS });
	// (Where they are in the world: the mesh itself stays at the middle of it.)
	material.positionNode = at.add(along.mul(from).mul(long).mul(there)).add(across.mul(k.x).mul(wide).mul(there));
	material.colorNode = varying(lit.mul(mix(float(0.85), float(1.1), fract(r.w.mul(13.1)))));

	// (Never past its own edges, where a smoothed one is looked up: there's no root of less than nothing.)
	const p = varying(k).clamp(vec2(-1, 0), vec2(1, 1));
	const [mist, body, landed, over, top] = [
		varying(isMist),
		varying(isBody),
		varying(down),
		varying(late),
		varying(broken),
	];
	const side = p.x.mul(p.x).oneMinus().max(0);
	const ends = p.y.mul(p.y.oneMinus()).mul(4).max(0);
	// A drop: brightest down its middle, fading at both ends. A puff of mist: soft all round. A splash: a crown, hollow.
	const drop = side.mul(ends).sqrt().mul(JET_LOOK.covers);
	const soft = vec2(p.x, p.y.sub(0.5).mul(2)).length().oneMinus().max(0);
	const crown = smoothstep(0.25, 0.85, p.x.abs())
		.mul(side.sqrt())
		.mul(p.y.oneMinus())
		.mul(over.oneMinus())
		.mul(JET_LOOK.covers);
	// Its body: strands, all along the way it's going, fewer and thinner the more it has broken up.
	const grain = varying(vec2(r.x, r.w).mul(7.7).add(turn));
	const noise = texture(noiseTexture(), vec2(p.x.mul(0.45), p.y.mul(0.07)).add(grain)).level(float(0));
	const gone = mix(float(0.2), float(0.5), top);
	const strands = side
		.mul(side)
		.mul(ends)
		.mul(smoothstep(gone, gone.add(0.3), noise.g.mul(0.6).add(noise.r.mul(0.4))))
		.mul(mix(float(rope.covers[0]), float(rope.covers[1]), top));
	const { clear } = JET_LOOK;
	material.opacityNode = which(drop as F, strands as F, soft.mul(soft).mul(thick) as F, body as F, mist as F)
		.mul(landed.oneMinus())
		.add(crown.mul(landed).mul(body.add(mist).oneMinus()))
		.mul(varying(smoothstep(JET_LOOK.near[0], JET_LOOK.near[1], away)))
		.mul(smoothstep(0, JET_LOOK.foot, positionWorld.y.sub(foot.y)).max(landed.max(mist)))
		.mul(leftBefore(float(clear.to), float(clear.from), float(clear.out)))
		.clamp(0, 1);
	return material;
}

let shared: { geometry: THREE.BufferGeometry; material: THREE.MeshBasicNodeMaterial } | null = null;
function made(): NonNullable<typeof shared> {
	shared ??= { geometry: pieces(JET_LOOK.count), material: water() };
	return shared;
}

const TINT = new THREE.Color(...JET_LOOK.tint);
const part = new THREE.Color();

/**
 * The water of one broken main: a white body of it going up, drops coming away from it and down all round, a little
 * mist, and the splashes they land in. Every one in the street is the same pieces in the same material, made at the
 * start; each has only its own place, how long it has been open and the light it's in, which is worked out once a frame
 * for all of it: it's as bright as something white standing there would be, and no brighter.
 */
export class JetView {
	readonly mesh: THREE.Mesh;
	private readonly own: Own;
	private readonly near = new THREE.Color();

	constructor(x: number, z: number) {
		const { geometry, material } = made();
		this.mesh = new THREE.Mesh(geometry, material);
		this.mesh.name = "jet";
		this.own = { foot: new THREE.Vector3(x, 0, z), open: 0, lit: new THREE.Color() };
		this.mesh.userData.jet = this.own;
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 6;
		this.mesh.visible = false;
	}

	/** Open or not, on the ground as it now is there, `dt` on; the light in the air, and what's near (nobody says: as bright as day). */
	update(open: boolean, ground: number, dt: number, air: Readonly<Air> | null, lighting: Lighting | null): void {
		this.own.open = open ? this.own.open + dt : 0;
		this.mesh.visible = open;
		if (!open) return;
		this.own.foot.y = ground;
		const { lit } = this.own;
		if (!air) {
			lit.copy(TINT);
			return;
		}
		const { x, z } = this.own.foot;
		const { gives } = JET_LOOK;
		const half = JET_LOOK.high / 2;
		this.near.setRGB(0, 0, 0);
		lighting?.near(x, half, z, this.near);
		lit.setRGB(0, 0, 0);
		for (const [of, share] of [
			[air.sky, gives.sky],
			[air.ground, gives.ground],
			[air.sun, gives.sun * (lighting?.sunned(x, half, z) ?? 1)],
			[this.near, gives.near],
		] as const)
			lit.add(part.copy(of).multiplyScalar(share));
		lit.multiply(TINT);
	}

	/** Only this share of it (a lower graphics setting), in every jet. */
	static setShare(share: number): void {
		made().geometry.setDrawRange(0, Math.round(JET_LOOK.count * Math.min(1, Math.max(0.05, share))) * 6);
	}

	/** Seen once by the warm-up. */
	warm(on: boolean): void {
		this.mesh.visible = on;
	}
}
