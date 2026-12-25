import { float, sin, smoothstep, uniform, uv } from "three/tsl";
import * as THREE from "three/webgpu";
import type { Levels } from "../anim/kerbs";
import { BURST } from "../content/flow";
import { CLAP } from "../content/power";
import type { SimEvent } from "../sim/events";
import { ONLY_LIGHT } from "./heroRig";
import { look } from "./look";

/** How many can be on their way at once (each fighter's, and one still fading). */
const POOL = 3;
/** Seconds a wave takes to fade once it has got as far as it goes. */
const FADE = 0.18;
/** How far below the hands it stands (to about the ground), metres. */
const BELOW = 1.2;
/** How much of it is left to see once it has gone over someone: they, not it, are the thing to see then. */
const PAST = 0.15;
/** A low ring of it all round: how far out it goes (m), how fast (m/s), how high it stands (m), how strong. */
interface Ring {
	reach: number;
	speed: number;
	height: number;
	power: number;
}
/** Breaking out of being hit (see BURST). */
const BROKE_OUT: Ring = { reach: BURST.apart, speed: 17, height: 0.45, power: 0.25 };
/** The air under a second jump, kicked down and out (see AIR_JUMP): small, and gone as soon as it's seen. */
const KICKED_OFF: Ring = { reach: 1.5, speed: 9, height: 0.16, power: 0 };
/** One aimed down come to the ground: out along it all round, further the stronger it still is (weakest, strongest). */
const LANDED = { reach: [2.2, 4.2], speed: 15, height: 0.5, power: 0.2 } as const;
/**
 * One aimed straight down: how tall it is for every metre it has come (as much as it's wide), and how much of it there is
 * to see: from behind him it lies face on, over whoever it's for.
 */
const DOWN = { tall: 1.35, seen: 0.6 } as const;
/** Ripples: each is this share of the front's distance out, and this bright. */
const RIPPLES: readonly (readonly [number, number])[] = [
	[1, 1],
	[0.9, 0.5],
	[0.79, 0.26],
];

interface Shown {
	mesh: THREE.Mesh;
	age: number;
	/** Seconds it travels, how far it gets, how fast, how hard it was. */
	life: number;
	reach: number;
	speed: number;
	power: number;
	height: number;
	/** Where it left the hands, the way it goes, and how far down from level (radians). */
	from: THREE.Vector3;
	way: THREE.Vector3;
	down: number;
	/** Whose it is, and whether it has reached the one it was for. */
	who: 0 | 1;
	past: boolean;
}

/**
 * How strongly each mesh is drawn: its own number (`userData.strength`), so
 * every wave shares one material and one shader.
 */
const strength = uniform(0).onObjectUpdate(({ object }) => (object?.userData.strength as number | undefined) ?? 0);

/**
 * A thunderclap's shockwave, to look at: a curved wall of pressure racing
 * out from the hands the way they faced, spreading as it goes, with ripples
 * following the front, thinning as it runs out of strength. The simulation's
 * wave (`shockwaves` in rules/waves.ts) is what hurls things; this is drawn where that is,
 * from the same numbers (the `clap` event's speed, reach and height). Where it
 * hits someone it has mostly spent itself on them, and goes on thin: as strong
 * as ever, they were lost in the light of it. One aimed down is tipped over
 * after its line, and opens out round it; where that comes to the ground it
 * goes off along it, a low ring.
 *
 * Pooled: a few are built at the start and shown again, so a clap makes
 * nothing mid-fight.
 */
export class Shockwaves {
	readonly group = new THREE.Group();
	private readonly waves: Shown[] = [];
	/** The rings, one for each fighter. */
	private readonly rings: Shown[] = [];
	private readonly material: THREE.MeshBasicNodeMaterial;

	constructor() {
		this.group.name = "shockwaves";
		// (The gritty look: light, brighter than white so it blooms. The comic one: a pale sheet.)
		const hot = look().overlays.bursts === "sparks";
		const material = new THREE.MeshBasicNodeMaterial({
			color: hot ? new THREE.Color(1, 0.95, 0.86).multiplyScalar(1.25) : new THREE.Color(0xe6f8ff),
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			...(hot ? ONLY_LIGHT : {}),
			fog: false,
		});
		// Across the arc (u) it fades out at both ends; up it (v) it is strongest low down and thins to nothing
		// at the top; and it is ribbed, like air you can see.
		const u = uv().x;
		const v = uv().y;
		const ends = smoothstep(0, 0.12, u).mul(smoothstep(0, 0.12, u.oneMinus()));
		const rise = smoothstep(0, 0.04, v).mul(v.oneMinus().pow(0.9));
		const ribs = sin(u.mul(90).add(v.mul(7)))
			.mul(0.3)
			.add(0.7);
		// (Densest where it meets the street, so the front reads from behind and from above.)
		const foot = float(1)
			.sub(smoothstep(0.02, 0.24, v))
			.mul(0.7);
		// (Each ripple's own brightness is carried in the second uv channel.)
		const ripple = uv(1).x;
		// (Added light piles up where the ripples overlap, and blooms: it needs far less of it.)
		material.opacityNode = ends
			.mul(rise.mul(ribs).add(foot))
			.mul(ripple)
			.mul(strength)
			.mul(hot ? 0.42 : 1)
			.min(1);
		this.material = material;
		const half = Math.atan(CLAP.spread);
		const waves = strip(half, 48, (i) => i / 48);
		// (All the way round, with no ends to fade out at.)
		const rings = strip(Math.PI, 60, (i) => 0.5 + 0.3 * Math.sin((i / 60) * Math.PI * 2));
		for (let i = 0; i < POOL; i++) this.waves.push(this.build(waves));
		for (let i = 0; i < 2; i++) this.rings.push(this.build(rings));
	}

	private build(geometry: THREE.BufferGeometry): Shown {
		const mesh = new THREE.Mesh(geometry, this.material);
		mesh.visible = false;
		mesh.frustumCulled = false;
		mesh.renderOrder = 6;
		mesh.userData.strength = 0;
		this.group.add(mesh);
		// (Turned to the way it goes, and then tipped down.)
		mesh.rotation.order = "YXZ";
		const from = new THREE.Vector3();
		const way = new THREE.Vector3(0, 0, 1);
		return { mesh, age: 0, life: 0, reach: 1, speed: 1, power: 0, height: 1, from, way, down: 0, who: 0, past: false };
	}

	/** How low the roads are where: one that starts out over a road is drawn as much lower as whoever's there. */
	levels: Levels | null = null;

	/** (`feet`: the two of them, for how high the ground is under one who breaks out.) */
	handle(events: readonly SimEvent[], feet: readonly Readonly<{ pos: { y: number } }>[]): void {
		for (const e of events) {
			if (e.type === "hit" && e.move === "clap") {
				for (const w of this.waves) if (w.who === e.attacker) w.past = true;
			}
			if (e.type === "burst") this.ring(e.who, e.point, e.air ? null : (feet[e.who]?.pos.y ?? 0), BROKE_OUT);
			if (e.type === "airJump") this.ring(e.who, e.point, e.point.y, KICKED_OFF);
			if (e.type === "clapLands") {
				const { reach, speed, height, power } = LANDED;
				const far = reach[0] + (reach[1] - reach[0]) * e.strength;
				this.ring(e.who, e.point, e.point.y, { reach: far, speed, height, power: power + e.strength });
				// (And that's as far as it goes as it was.)
				for (const w of this.waves) {
					if (w.who !== e.who || w.down === 0 || w.age >= w.life) continue;
					w.reach = Math.max(0.3, w.age * w.speed);
					w.life = w.age;
				}
			}
			if (e.type !== "clap") continue;
			// One that's free, or else the one furthest gone.
			let w = this.waves.find((x) => !x.mesh.visible);
			if (!w) w = this.waves.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b));
			w.age = 0;
			w.who = e.who;
			w.past = false;
			w.reach = e.reach;
			w.speed = e.speed;
			w.life = e.reach / e.speed;
			w.power = e.power;
			w.height = e.height + BELOW;
			w.from.set(e.point.x, e.point.y, e.point.z);
			w.way.set(e.dirX, 0, e.dirZ);
			w.down = e.down ?? 0;
			w.mesh.rotation.set(w.down, Math.atan2(e.dirX, e.dirZ), 0);
			w.mesh.visible = true;
			this.place(w);
		}
	}

	/** Out from round their feet, at `ground` (or, in the air with none, from round the middle of them). */
	private ring(
		who: 0 | 1,
		at: Readonly<{ x: number; y: number; z: number }>,
		ground: number | null,
		{ reach, speed, height, power }: Readonly<Ring>,
	): void {
		const w = this.rings[who] as Shown;
		w.age = 0;
		w.who = who;
		w.reach = reach;
		w.speed = speed;
		w.life = reach / speed;
		w.power = power;
		w.height = height;
		w.from.set(at.x, (ground ?? at.y - height / 2) + BELOW, at.z);
		w.mesh.visible = true;
		this.place(w);
	}

	/** Move every wave on by `dt` seconds of the game's clock. */
	update(dt: number): void {
		for (const w of [...this.waves, ...this.rings]) {
			if (!w.mesh.visible) continue;
			w.age += dt;
			if (w.age >= w.life + FADE) {
				w.mesh.visible = false;
				continue;
			}
			this.place(w);
		}
	}

	private place(w: Shown): void {
		const out = Math.min(w.reach, Math.max(0.3, w.age * w.speed));
		// (A level one stands on the street; the further down one is aimed, the more it's round its line instead.)
		const steep = Math.sin(w.down);
		const tall = w.height + (DOWN.tall * out - w.height) * steep;
		const under = BELOW + (tall / 2 - BELOW) * steep;
		w.mesh.scale.set(out, tall, out);
		w.mesh.position.copy(w.from).addScaledVector(w.way, -under * steep);
		w.mesh.position.y += (this.levels?.glide(w.from.x, w.from.z) ?? 0) - under * Math.cos(w.down);
		const left = (1 - (1 - CLAP.edge) * (out / w.reach)) * (1 - (1 - DOWN.seen) * steep);
		const fade = w.age <= w.life ? 1 : Math.max(0, 1 - (w.age - w.life) / FADE);
		// (Snaps in over the first few centimetres, so it doesn't start as a blob at the hands.)
		const start = Math.min(1, out / 0.8);
		w.mesh.userData.strength = (0.45 + 0.55 * w.power) * left * fade * start * (w.past ? PAST : 1);
	}

	/** Show (or put away) one of them: for warming up, so its shader is built before a fight. */
	showExtras(on: boolean): void {
		for (const w of [this.waves[0], this.rings[0]]) {
			if (!w || (!on && w.life > 0 && w.age < w.life + FADE)) continue;
			w.mesh.visible = on;
			w.mesh.userData.strength = on ? 0.01 : 0;
		}
	}

	/** Out at once (a new fight). */
	clear(): void {
		for (const w of [...this.waves, ...this.rings]) {
			w.mesh.visible = false;
			w.life = 0;
			w.age = 0;
		}
	}

	dispose(): void {
		for (const w of [this.waves[0], this.rings[0]]) w?.mesh.geometry.dispose();
		this.material.dispose();
	}
}

/**
 * The shape, a metre out and a metre tall (it's scaled to the wave): a strip
 * of an upright cylinder this wide (radians, each side of straight ahead) in
 * so many pieces, leaning back toward its top like a bow wave, once for each
 * ripple. (`along`: how far along it each of its points counts as, 0 to 1.)
 */
function strip(half: number, across: number, along: (i: number) => number): THREE.BufferGeometry {
	const upward = 8;
	const positions: number[] = [];
	const uvs: number[] = [];
	const bright: number[] = [];
	const index: number[] = [];
	for (const [share, level] of RIPPLES) {
		const base = positions.length / 3;
		for (let j = 0; j <= upward; j++) {
			const v = j / upward;
			const r = share * (1 - 0.14 * v * v);
			for (let i = 0; i <= across; i++) {
				const a = -half + (2 * half * i) / across;
				positions.push(Math.sin(a) * r, v, Math.cos(a) * r);
				uvs.push(along(i), v);
				bright.push(level, 0);
			}
		}
		for (let j = 0; j < upward; j++) {
			for (let i = 0; i < across; i++) {
				const a = base + j * (across + 1) + i;
				const b = a + across + 1;
				index.push(a, a + 1, b, a + 1, b + 1, b);
			}
		}
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
	g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
	g.setAttribute("uv1", new THREE.Float32BufferAttribute(bright, 2));
	g.setIndex(index);
	return g;
}
