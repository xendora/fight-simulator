import * as THREE from "three/webgpu";
import { FIGURE, type KeepOut, LimpBodies, POINT } from "../anim/limp";
import type { Terrain } from "../anim/terrain";
import { slogansFor } from "../content/slogans";
import { CROWD, type Crowd, type Person, SHADE } from "../sim/crowd";
import { bodyMaterial } from "./heroRig";
import { look, muted } from "./look";
import { applySurface } from "./surfaces";

/** Everyone is drawn (they're part of the fight: any of them can be picked up): the street's people, and those at windows. */
const MAX_CROWD = CROWD.count + CROWD.peepers;
/** Banners held up at once (there are rarely more people with one than this). */
const MAX_BANNERS = 30;
/** A banner's cloth, metres; and the size of one slogan on the sheet they're all painted on, pixels. */
const BANNER = { width: 1.34, height: 0.5, cellW: 512, cellH: 192, columns: 4, sheet: 2048 };

const SHIRTS = [0xd9534f, 0x3f7fbf, 0xe0a030, 0x4f9d69, 0x8e6bbf, 0xe8e4da, 0x2f3640, 0xd27d9b, 0x3aa6a0, 0xb5651d];
const TROUSERS = [0x2c3e50, 0x3b3b45, 0x5d4a3a, 0x1f2a44, 0x6b7280, 0x40513b];
const SKINS = [0xf1c9a5, 0xd9a07a, 0xb97a56, 0x8d5a3b, 0x6b4226];
/** The gritty look's street clothes: dark jackets, denim, greys, olive, a few faded colours (used as they are). */
const GRITTY_SHIRTS = [
	0x2a2c2e, 0x3a4048, 0x4b5560, 0x55574f, 0x4a5038, 0x5d4a3a, 0x6e6a62, 0x7a3b33, 0x3d5566, 0x8a7a5a, 0x1f2326,
	0x6b5c4b,
];
const GRITTY_TROUSERS = [0x2b3442, 0x34404f, 0x232527, 0x4a463c, 0x3b352d, 0x55524a];
/** A banner's paint in the gritty look: the cloth's colours muted, the lettering off-white. */
const GRITTY_BANNER = { mute: 0.9, light: "#cdc6b2", dark: "#18191b" };

/** One body part, drawn for everybody at once: where it hangs from, and how long it is. */
interface Part {
	mesh: THREE.InstancedMesh;
	/** Its joint, in the body (metres, standard size): a limb swings about this. */
	pivot: THREE.Vector3;
	/** How far its middle hangs below the joint. */
	drop: number;
}

/** A hero, as far as a banner is concerned: their name and colours. */
export interface Side {
	name: string;
	primary: number;
	accent: number;
}

interface Banner {
	cloth: THREE.Mesh;
	uv: THREE.BufferAttribute;
	/** Whose it is (their place in the crowd), or -1 when it's spare. */
	owner: number;
}

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

/** What the crowd's drawing needs from the rest of the frame. */
export interface CrowdFrame {
	/** Where the fist is that has someone by the neck (their place in the crowd), if a fighter has them. */
	grip?: (k: number) => Readonly<{ x: number; y: number; z: number }> | null;
	/** Keeps limp bodies out of walls, cars and the rest. */
	keepOut?: KeepOut;
}

/**
 * The crowd, drawn: simple people (a body, a head, two arms, two legs), each
 * part one instanced mesh for the whole crowd, so they cost a handful of
 * draw calls however many there are. They stride as they walk, stand and
 * crane to watch a fight, cheer, hold banners up for their fighter, lean
 * out of windows, and throw their arms up as they run.
 *
 * Knocked off their feet, thrown, held up by the neck or lying dead, they
 * go limp (`LimpBodies`): the simulation says where the body is, and their
 * head, arms and legs trail and flop from it, and lie however they land.
 * Someone who gets up eases from where they lay back into their stride.
 *
 * Every slogan is painted once, on one sheet; a banner is a strip of cloth
 * showing its owner's part of it. Nothing is made while a fight is on.
 */
export class CrowdView {
	readonly group = new THREE.Group();
	private crowd: Crowd | null = null;
	private readonly torso: Part;
	private readonly head: Part;
	private readonly legs: [Part, Part];
	private readonly arms: [Part, Part];
	private readonly banners: Banner[] = [];
	private readonly poles: THREE.InstancedMesh;
	private readonly sheet: THREE.CanvasTexture;
	/** The colour of any shades (see `Crowd.summon`). */
	shadeOf = 0x2a0a0c;
	/** The heroes the sheet is painted for (it's painted again only when they change). */
	private painted = "";
	private time = 0;
	private readonly root = new THREE.Matrix4();
	private readonly local = new THREE.Matrix4();
	private readonly m = new THREE.Matrix4();
	private readonly q = new THREE.Quaternion();
	private readonly e = new THREE.Euler();
	private readonly v = new THREE.Vector3();
	private readonly s = new THREE.Vector3();
	private readonly color = new THREE.Color();
	/** Everybody's limp body (in use only while they're off their feet). */
	private readonly limp = new LimpBodies(MAX_CROWD);
	/** The pose just worked out for somebody: how far each part swings, and their arms spread. */
	private readonly swing = { torso: 0, legL: 0, legR: 0, armL: 0, armR: 0, out: 0 };
	/** That pose as the seven points of a limp body, and their left. */
	private readonly joints = new Float32Array(21);
	private readonly left = new THREE.Vector3();
	private readonly a = new THREE.Vector3();
	private readonly b = new THREE.Vector3();
	private readonly c = new THREE.Vector3();
	private readonly x = new THREE.Vector3();
	private readonly y = new THREE.Vector3();
	private readonly z = new THREE.Vector3();
	private readonly pin = { x: 0, y: 0, z: 0 };
	private readonly holder = { x: 0, z: 0 };

	constructor() {
		this.group.name = "crowd";
		// (White: each person's colours are instance colours, muted in the gritty look where they're picked.
		// One material for every part: in the gritty look, woven cloth.)
		const material = bodyMaterial(0xffffff, {
			roughness: 0.8,
			mute: 0,
			surface: { kind: "cloth", tile: 7, roughness: [0.7, 0.95], relief: 0.3, variation: 0.3, cavity: 0.3 },
		});
		const gritty = look().shading === "pbr";
		const part = (geo: THREE.BufferGeometry, pivot: [number, number, number], drop: number): Part => {
			const mesh = new THREE.InstancedMesh(geo, material, MAX_CROWD);
			mesh.castShadow = true;
			mesh.frustumCulled = false;
			mesh.count = 0;
			this.group.add(mesh);
			return { mesh, pivot: new THREE.Vector3(...pivot), drop };
		};
		this.torso = part(new THREE.CapsuleGeometry(0.17, 0.4, 3, 10), [0, 1.12, 0], 0);
		this.head = part(new THREE.SphereGeometry(0.125, 12, 9), [0, 1.57, 0], 0);
		const leg = () => new THREE.CapsuleGeometry(0.075, 0.62, 3, 8);
		const arm = () => new THREE.CapsuleGeometry(0.055, 0.44, 3, 8);
		this.legs = [part(leg(), [0.09, 0.84, 0], 0.4), part(leg(), [-0.09, 0.84, 0], 0.4)];
		this.arms = [part(arm(), [0.24, 1.36, 0], 0.27), part(arm(), [-0.24, 1.36, 0], 0.27)];

		// Banners: every slogan on one sheet, and a strip of cloth for each banner that shows its part of it.
		const canvas = document.createElement("canvas");
		canvas.width = BANNER.sheet;
		canvas.height = BANNER.sheet;
		this.sheet = new THREE.CanvasTexture(canvas);
		this.sheet.colorSpace = THREE.SRGBColorSpace;
		this.sheet.anisotropy = 4;
		// (Comic: flat, as painted. Gritty: lit cloth, one material for every banner.)
		let cloth: THREE.Material;
		if (gritty) {
			const lit = new THREE.MeshStandardNodeMaterial({ map: this.sheet, roughness: 0.85, metalness: 0 });
			// (A banner's texture coordinates are the sheet's: about 5.35 m of cloth to one across it.)
			applySurface(lit, "cloth", {
				mapping: "uv",
				tile: 5.35 * 4,
				roughness: [0.72, 0.95],
				relief: 0.4,
				variation: 0.3,
			});
			cloth = lit;
		} else {
			cloth = new THREE.MeshBasicMaterial({ map: this.sheet });
		}
		const w = BANNER.width / 2;
		const h = BANNER.height;
		for (let i = 0; i < MAX_BANNERS; i++) {
			const geo = new THREE.BufferGeometry();
			// Two faces, back to back, so it reads the right way round from either side.
			geo.setAttribute(
				"position",
				new THREE.BufferAttribute(
					new Float32Array([-w, 0, 0, w, 0, 0, w, h, 0, -w, h, 0, w, 0, 0, -w, 0, 0, -w, h, 0, w, h, 0]),
					3,
				),
			);
			// (Facing out of each side, for the light.)
			geo.setAttribute(
				"normal",
				new THREE.BufferAttribute(
					new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]),
					3,
				),
			);
			const uv = new THREE.BufferAttribute(new Float32Array(16), 2);
			uv.setUsage(THREE.DynamicDrawUsage);
			geo.setAttribute("uv", uv);
			geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
			const mesh = new THREE.Mesh(geo, cloth);
			mesh.frustumCulled = false;
			mesh.visible = false;
			mesh.matrixAutoUpdate = false;
			this.group.add(mesh);
			this.banners.push({ cloth: mesh, uv, owner: -1 });
		}
		// Their poles: two a banner, all one mesh.
		this.poles = new THREE.InstancedMesh(
			new THREE.CylinderGeometry(0.016, 0.016, 1, 6),
			new THREE.MeshStandardMaterial({ color: 0x6b5236, roughness: 0.8 }),
			MAX_BANNERS * 2,
		);
		this.m.makeScale(0, 0, 0);
		for (let i = 0; i < MAX_BANNERS * 2; i++) this.poles.setMatrixAt(i, this.m);
		this.poles.frustumCulled = false;
		this.poles.castShadow = true;
		this.group.add(this.poles);
	}

	/** Paint every slogan of both heroes onto the sheet: each on cloth of its hero's colours. */
	private paint(sides: readonly Side[]): void {
		const key = sides.map((s) => `${s.name}:${s.primary}:${s.accent}`).join("|");
		if (key === this.painted) return;
		this.painted = key;
		const g = (this.sheet.image as HTMLCanvasElement).getContext("2d") as CanvasRenderingContext2D;
		g.clearRect(0, 0, BANNER.sheet, BANNER.sheet);
		g.textAlign = "center";
		g.textBaseline = "middle";
		const gritty = look().shading === "pbr";
		const tint = (c: number) => (gritty ? muted(c, GRITTY_BANNER.mute) : c);
		const light = gritty ? GRITTY_BANNER.light : "#fff8e7";
		const dark = gritty ? GRITTY_BANNER.dark : "#14161b";
		g.lineJoin = "round";
		for (const [side, hero] of sides.entries()) {
			const slogans = slogansFor(hero.name);
			for (let n = 0; n < CROWD.slogans; n++) {
				const cell = side * CROWD.slogans + n;
				const x = (cell % BANNER.columns) * BANNER.cellW;
				const y = Math.floor(cell / BANNER.columns) * BANNER.cellH;
				// The cloth: the hero's colour (every other one the other way about), a stitched edge.
				const flip = n % 3 === 1;
				g.fillStyle = hex(tint(flip ? hero.accent : hero.primary));
				g.fillRect(x, y, BANNER.cellW, BANNER.cellH);
				g.strokeStyle = hex(tint(flip ? hero.primary : hero.accent));
				g.lineWidth = 10;
				g.strokeRect(x + 9, y + 9, BANNER.cellW - 18, BANNER.cellH - 18);
				// The words: as big as fits, hand-painted and not quite straight.
				const text = slogans[n % slogans.length] as string;
				let size = 92;
				g.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
				const fit = (BANNER.cellW - 56) / g.measureText(text).width;
				if (fit < 1) size = Math.floor(size * fit);
				g.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
				g.save();
				g.translate(x + BANNER.cellW / 2, y + BANNER.cellH / 2 + 4);
				g.rotate(((n % 5) - 2) * 0.012);
				g.lineWidth = Math.max(5, size * 0.12);
				g.strokeStyle = dark;
				g.strokeText(text, 0, 0);
				g.fillStyle = flip ? dark : light;
				if (flip) {
					g.strokeStyle = light;
					g.strokeText(text, 0, 0);
				}
				g.fillText(text, 0, 0);
				g.restore();
			}
		}
		this.sheet.needsUpdate = true;
	}

	/**
	 * Draw this crowd from now on (a new fight's). Their clothes are theirs
	 * for the fight, and so are their banners: `sides` are the two heroes
	 * they might be for.
	 */
	bind(crowd: Crowd | null, sides: readonly Side[] = []): void {
		this.crowd = crowd;
		this.group.visible = crowd !== null;
		this.limp.reset();
		for (const b of this.banners) {
			b.owner = -1;
			b.cloth.visible = false;
		}
		if (!crowd) return;
		this.paint(sides);
		let next = 0;
		for (const [i, p] of crowd.people.entries()) {
			if (i >= MAX_CROWD) break;
			if (p.shade >= 0) {
				// A shade: all of it the colour of whoever calls it up, each a little lighter or darker.
				const whose = this.shadeOf;
				const tone = this.color.setHex(whose).multiplyScalar(0.75 + 0.3 * ((p.look % 17) / 17));
				for (const part of [this.torso, this.head, ...this.legs, ...this.arms]) part.mesh.setColorAt(i, tone);
				continue;
			}
			const pick = (from: number[], salt: number) => from[(p.look + salt * 7) % from.length] as number;
			// (Those on a side wear its colour, more often than not.)
			const side = sides[p.fan];
			// (In the gritty look, street clothes of its own; a fan's shirt is their hero's colour, muted.)
			const gritty = look().shading === "pbr";
			const shirt =
				side && p.look % 3 !== 0 ? muted(side.primary, 1.2) : gritty ? pick(GRITTY_SHIRTS, 0) : pick(SHIRTS, 0);
			const trousers = gritty ? pick(GRITTY_TROUSERS, 2) : pick(TROUSERS, 2);
			const skin = muted(pick(SKINS, 1), 0.25);
			this.torso.mesh.setColorAt(i, this.color.setHex(shirt));
			this.head.mesh.setColorAt(i, this.color.setHex(skin));
			for (const l of this.legs) l.mesh.setColorAt(i, this.color.setHex(trousers));
			// (Sleeves: half of them wear long ones.)
			for (const a of this.arms) a.mesh.setColorAt(i, this.color.setHex(p.look % 2 ? shirt : skin));
			// Whoever's on a side has a banner (as far as the banners go round).
			const banner = side ? this.banners[next] : undefined;
			if (banner && p.perch < 0) {
				next++;
				banner.owner = i;
				const cell = p.fan * CROWD.slogans + (p.slogan % CROWD.slogans);
				const u0 = ((cell % BANNER.columns) * BANNER.cellW) / BANNER.sheet;
				const u1 = u0 + BANNER.cellW / BANNER.sheet;
				const v1 = 1 - (Math.floor(cell / BANNER.columns) * BANNER.cellH) / BANNER.sheet;
				const v0 = v1 - BANNER.cellH / BANNER.sheet;
				// (The second face is the first seen from behind: its left is the other's right.)
				banner.uv.array.set([u0, v0, u1, v0, u1, v1, u0, v1, u0, v0, u1, v0, u1, v1, u0, v1]);
				banner.uv.needsUpdate = true;
			}
		}
		for (const part of [this.torso, this.head, ...this.legs, ...this.arms]) {
			if (part.mesh.instanceColor) part.mesh.instanceColor.needsUpdate = true;
		}
	}

	/** Show every banner (or put away the ones not held up): for warming up. */
	showExtras(on: boolean): void {
		for (const b of this.banners) if (on) b.cloth.visible = true;
		if (!on) this.placeBanners(null);
	}

	/** How many banners are up (for tests). */
	get bannersUp(): number {
		return this.banners.filter((b) => b.cloth.visible).length;
	}

	/**
	 * Pose everybody as they are now.
	 * @param dt seconds since the last frame (for what sways and waves by itself, and for limp bodies)
	 */
	update(terrain: Terrain | null = null, dt = 1 / 60, frame: Readonly<CrowdFrame> = {}): void {
		const crowd = this.crowd;
		if (!crowd) return;
		this.time += dt;
		const n = Math.min(crowd.people.length, MAX_CROWD);
		const ground = terrain ? (x: number, z: number) => terrain.heightAt(x, z) : undefined;
		for (let i = 0; i < n; i++) {
			const p = crowd.people[i] as Person;
			if (p.mood === "away" || (p.shade >= 0 && p.left < 0)) {
				// (A shade that isn't there.)
				if (this.limp.active(i)) this.limp.end(i);
				this.vanish(i);
				continue;
			}
			const onStreet = p.mood !== "held" && p.mood !== "peep";
			this.pose(i, p, terrain && onStreet ? terrain.settle(p.x, p.z, p.y) : 0);
			const limp = p.mood === "fly" || p.mood === "down" || p.mood === "dead" || p.mood === "held";
			if (!limp && !this.limp.active(i)) {
				this.stand(i);
				continue;
			}
			this.jointsOf();
			if (!limp) {
				// Getting up: from where they lay into their stride.
				if (this.limp.rise(i, this.joints, this.left, dt)) {
					this.stand(i);
					continue;
				}
			} else {
				if (!this.limp.active(i)) this.limp.begin(i, this.joints, this.left, { x: p.vx, y: p.vy, z: p.vz }, p.scale);
				this.flop(i, p, dt, frame, ground);
			}
			this.sprawl(i, p.scale);
		}
		for (const part of [this.torso, this.head, ...this.legs, ...this.arms]) {
			part.mesh.count = n;
			part.mesh.instanceMatrix.needsUpdate = true;
		}
		this.placeBanners(terrain);
	}

	/** Nothing of them to be seen. */
	private vanish(i: number): void {
		this.m.makeScale(0, 0, 0);
		for (const part of [this.torso, this.head, ...this.legs, ...this.arms]) part.mesh.setMatrixAt(i, this.m);
	}

	/** Is somebody limp just now (for tests)? */
	isLimp(i: number): boolean {
		return this.limp.active(i);
	}

	/** A limp body, a frame on: held where the simulation has it, the rest of it following. */
	private flop(
		i: number,
		p: Person,
		dt: number,
		frame: Readonly<CrowdFrame>,
		ground: ((x: number, z: number) => number) | undefined,
	): void {
		const s = p.scale;
		const pin = this.pin;
		pin.x = p.x;
		pin.z = p.z;
		if (p.mood === "held" && p.gripped) {
			// In a fist, by the neck: they hang from it, clutch at the arm and kick.
			const fist = frame.grip?.(i);
			pin.y = p.y + (FIGURE.hip + FIGURE.spine) * s;
			if (fist) {
				pin.x = fist.x;
				pin.y = fist.y;
				pin.z = fist.z;
			}
			this.holder.x = Math.sin(p.heading);
			this.holder.z = Math.cos(p.heading);
			this.limp.step(i, dt, { pin: "neck", at: pin, ground, keepOut: frame.keepOut, holder: this.holder });
			return;
		}
		// Dead, and come to rest: there they lie.
		if (p.mood === "dead" && this.limp.atRest(i)) return;
		if (p.mood === "held") {
			// Thrown: the simulation has their middle.
			pin.y = p.y + 0.85;
		} else {
			// In the air or on the ground: their hips come down from standing height as they go over.
			const over = Math.min(1, p.tumble / (Math.PI / 2));
			const lift = FIGURE.hip + ((FIGURE.radius[POINT.pelvis] as number) - FIGURE.hip) * over;
			pin.y = p.y + lift * s + (ground ? ground(p.x, p.z) : 0);
		}
		this.limp.step(i, dt, { pin: "pelvis", at: pin, ground, keepOut: frame.keepOut });
	}

	/** The pose just worked out (see `pose`), as the seven points of a limp body. */
	private jointsOf(): void {
		const w = this.swing;
		const put = (k: number, v: THREE.Vector3) => {
			this.joints[k * 3] = v.x;
			this.joints[k * 3 + 1] = v.y;
			this.joints[k * 3 + 2] = v.z;
		};
		/** The far end of a part hung from its joint (or, `up`, a point that far above the joint). */
		const end = (part: Part, swing: number, out: number, length: number) => {
			this.e.set(-swing, 0, out, "XYZ");
			this.q.setFromEuler(this.e);
			return this.v.set(0, -length, 0).applyQuaternion(this.q).add(part.pivot).applyMatrix4(this.root);
		};
		const hipToChest = this.torso.pivot.y - FIGURE.hip;
		put(POINT.pelvis, end(this.torso, w.torso, 0, hipToChest));
		put(POINT.neck, end(this.torso, w.torso, 0, hipToChest - FIGURE.spine));
		put(POINT.head, this.v.copy(this.head.pivot).applyMatrix4(this.root));
		put(POINT.handL, end(this.arms[0], w.armL, w.out, FIGURE.arm));
		put(POINT.handR, end(this.arms[1], w.armR, -w.out, FIGURE.arm));
		put(POINT.footL, end(this.legs[0], w.legL, 0, FIGURE.leg));
		put(POINT.footR, end(this.legs[1], w.legR, 0, FIGURE.leg));
		this.left.setFromMatrixColumn(this.root, 0).normalize();
	}

	/** Draw somebody from their limp body: each part laid between the points it joins. */
	private sprawl(i: number, s: number): void {
		const limp = this.limp;
		const side = this.left.fromArray(limp.side, i * 3);
		const at = (k: number, out: THREE.Vector3) => out.fromArray(limp.points, (i * 7 + k) * 3);
		/** A part with its length along `up`, its middle at `middle`. */
		const lay = (part: Part, middle: THREE.Vector3, up: THREE.Vector3) => {
			this.y.copy(up);
			this.x.copy(side).addScaledVector(this.y, -side.dot(this.y));
			if (this.x.lengthSq() < 1e-6) this.x.set(this.y.z, 0, -this.y.x);
			if (this.x.lengthSq() < 1e-6) this.x.set(1, 0, 0);
			this.x.normalize();
			this.z.crossVectors(this.x, this.y);
			this.m.makeBasis(this.x, this.y, this.z);
			this.m.scale(this.s.set(s, s, s));
			this.m.setPosition(middle);
			part.mesh.setMatrixAt(i, this.m);
		};
		const pelvis = at(POINT.pelvis, this.a);
		const neck = at(POINT.neck, this.b);
		const spine = this.c.subVectors(neck, pelvis).normalize();
		const u = this.v.copy(spine);
		lay(this.torso, this.c.copy(pelvis).addScaledVector(u, (this.torso.pivot.y - FIGURE.hip) * s), u);
		lay(this.head, at(POINT.head, this.c), u);
		for (const [k, part, root, along, aside] of [
			[POINT.handL, this.arms[0], neck, -FIGURE.shoulderDrop, FIGURE.shoulder],
			[POINT.handR, this.arms[1], neck, -FIGURE.shoulderDrop, -FIGURE.shoulder],
			[POINT.footL, this.legs[0], pelvis, 0, FIGURE.hipHalf],
			[POINT.footR, this.legs[1], pelvis, 0, -FIGURE.hipHalf],
		] as const) {
			// (From where it joins the body to its end.)
			const joint = this.c
				.copy(root)
				.addScaledVector(u, along * s)
				.addScaledVector(side, aside * s);
			const tip = at(k, this.z);
			const up = this.y.subVectors(joint, tip);
			const middle = joint.add(tip).multiplyScalar(0.5);
			if (up.lengthSq() < 1e-8) up.set(0, 1, 0);
			lay(part, middle, this.e3.copy(up).normalize());
		}
	}

	private readonly e3 = new THREE.Vector3();

	/** Each banner over its owner's head, as far up as they've got it; put away when it's down. */
	private placeBanners(terrain: Terrain | null): void {
		const crowd = this.crowd;
		for (const [k, b] of this.banners.entries()) {
			const p = crowd?.people[b.owner];
			const up = p ? p.banner : 0;
			b.cloth.visible = up > 0.03;
			if (!p || up <= 0.03) {
				this.m.makeScale(0, 0, 0);
				this.poles.setMatrixAt(k * 2, this.m);
				this.poles.setMatrixAt(k * 2 + 1, this.m);
				continue;
			}
			const rise = up * up * (3 - 2 * up);
			const ground = terrain ? terrain.settle(p.x, p.z, p.y) : 0;
			// Waved a little all the time, and shaken when they cheer.
			const cheer = p.cheer > 0 ? 1 : 0;
			const sway = Math.sin(this.time * 2.1 + b.owner) * 0.07 + cheer * Math.sin(this.time * 13 + b.owner) * 0.12;
			const hop = cheer * Math.abs(Math.sin(this.time * 9 + b.owner)) * 0.12;
			const hands = (1.2 + 0.62 * rise) * p.scale;
			const foot = hands + (0.18 + 0.3 * rise) * p.scale;
			this.e.set(0, p.heading, sway, "YXZ");
			this.q.setFromEuler(this.e);
			this.root.compose(this.v.set(p.x, p.y + ground + hop, p.z), this.q, this.s.set(p.scale, p.scale, p.scale));
			this.local.compose(
				this.v.set(0, foot / p.scale, 0.12),
				this.q.identity(),
				this.s.set(1, Math.max(0.05, rise), 1),
			);
			b.cloth.matrix.multiplyMatrices(this.root, this.local);
			b.cloth.matrixWorldNeedsUpdate = true;
			// The poles: from the hands to the top of the cloth, one at each end.
			const top = foot / p.scale + BANNER.height * rise;
			const from = hands / p.scale - 0.12;
			for (const side of [0, 1]) {
				this.local.compose(
					this.v.set((side ? -1 : 1) * (BANNER.width / 2 - 0.02), (top + from) / 2, 0.12),
					this.q,
					this.s.set(1, top - from, 1),
				);
				this.m.multiplyMatrices(this.root, this.local);
				this.poles.setMatrixAt(k * 2 + side, this.m);
			}
		}
		this.poles.instanceMatrix.needsUpdate = true;
	}

	/**
	 * Work out how somebody stands: where their whole body is (`root`) and
	 * how each part swings (`swing`). Drawn by `stand`; a limp body starts
	 * from it, and someone getting up eases back into it.
	 * @param ground how far the ground under them is from flat (they stand on it)
	 */
	private pose(i: number, p: Person, ground: number): void {
		if (p.shade >= 0) {
			this.poseShade(i, p, ground);
			return;
		}
		const running = p.mood === "flee";
		const peeping = p.mood === "peep";
		// Stood watching: feet together. (A stride only moves on when they do, so it would freeze mid-step.)
		const stood = peeping || (p.mood === "watch" && p.settled && Math.hypot(p.vx, p.vz) < 0.1);
		const cheering = p.cheer > 0 && !running;
		const t = this.time + i * 1.7;
		const swing = stood ? 0 : Math.sin(p.stride) * (running ? 0.95 : 0.5);
		// The whole body: where they stand, the way they face, tipped over if they're getting up from the
		// ground (lifted a little as they go over, so they lie on it and not in it); at a window, leant
		// out over the sill from the hips.
		this.e.set(peeping ? p.lean * 0.36 : p.tumble, p.heading, stood ? Math.sin(t * 0.9) * 0.025 : 0, "YXZ");
		this.q.setFromEuler(this.e);
		const hop = cheering && !peeping ? Math.abs(Math.sin(t * 9)) * 0.1 : 0;
		const bob = stood ? hop : Math.abs(Math.cos(p.stride)) * (running ? 0.07 : 0.03);
		// (Ducked back inside, there's nothing of them to see.)
		const size = peeping && p.lean < 0.02 ? 0 : p.scale;
		this.root.compose(
			this.v.set(p.x, p.y + ground + Math.sin(p.tumble) * 0.2 + bob, p.z),
			this.q,
			this.s.set(size, size, size),
		);
		// Arms: swinging against the legs; thrown up and waving when running for it.
		let up = running ? Math.PI - 0.5 : 0;
		let wave = running ? Math.sin(p.stride * 1.7) * 0.35 : 0;
		let out = running ? 0.25 : 0.06;
		let left = up + (running ? wave : -swing * 0.8);
		let right = up + (running ? -wave : swing * 0.8);
		if (!running) {
			if (p.banner > 0.03) {
				// Holding a banner up: arms overhead and apart.
				const rise = p.banner * p.banner * (3 - 2 * p.banner);
				left = right = (Math.PI - 0.3) * rise + (cheering ? Math.sin(t * 13) * 0.12 : 0);
				out = 0.06 + 0.5 * rise;
			} else if (cheering) {
				// A cheer: both arms up, pumping.
				up = Math.PI - 0.45;
				wave = Math.sin(t * 11) * 0.35;
				left = up + wave;
				right = up - wave;
				out = 0.3;
			} else if (peeping) {
				// Elbows on the sill.
				left = right = 1.15 * p.lean;
				out = 0.2;
			} else if (stood && p.look % 3 === 0) {
				// Filming it: one hand held up in front of them.
				left = 1.75 + Math.sin(t * 1.3) * 0.05;
			} else if (stood && p.look % 3 === 1) {
				// A hand to the face: can't look, can't not.
				right = 2.3;
				out = 0.32;
			}
		}
		const w = this.swing;
		w.torso = running ? 0.25 : 0;
		w.legL = swing;
		w.legR = -swing;
		w.armL = left;
		w.armR = right;
		w.out = out;
	}

	/** A shade: stood ready in the ranks, running flat out, or throwing a blow. */
	private poseShade(i: number, p: Person, ground: number): void {
		const speed = Math.hypot(p.vx, p.vz);
		const running = p.mood === "rush" && speed > 3;
		const t = this.time + i * 1.7;
		// (Run leaning into it; stood, a little sway.)
		const lean = running ? 0.42 : 0.1;
		this.e.set(lean + p.tumble, p.heading, running ? 0 : Math.sin(t * 1.4) * 0.03, "YXZ");
		this.q.setFromEuler(this.e);
		const bob = running ? Math.abs(Math.cos(p.stride)) * 0.08 : 0;
		this.root.compose(
			this.v.set(p.x, p.y + ground + Math.sin(p.tumble) * 0.2 + bob, p.z),
			this.q,
			this.s.set(p.scale, p.scale, p.scale),
		);
		const stride = running ? Math.sin(p.stride) * 1.05 : 0.22;
		const w = this.swing;
		w.torso = 0;
		w.legL = stride;
		w.legR = -stride;
		w.armL = running ? -stride * 1.1 + 0.3 : 0.9 + Math.sin(t * 2) * 0.06;
		w.armR = running ? stride * 1.1 + 0.3 : 0.7 - Math.sin(t * 2) * 0.06;
		w.out = 0.14;
		if (p.swing > 0) {
			// A blow: the arm back, and round.
			const u = 1 - p.swing / SHADE.swing;
			const out = u < 0.45 ? -0.5 * (u / 0.45) : -0.5 + 2.2 * Math.min(1, (u - 0.45) / 0.2);
			if (p.look % 2) w.armR = out;
			else w.armL = out;
			w.out = 0.1;
		}
	}

	/** Draw somebody as they were just posed. */
	private stand(i: number): void {
		const w = this.swing;
		this.place(this.torso, i, w.torso, 0);
		this.place(this.head, i, 0, 0);
		this.place(this.legs[0], i, w.legL, 0);
		this.place(this.legs[1], i, w.legR, 0);
		this.place(this.arms[0], i, w.armL, w.out);
		this.place(this.arms[1], i, w.armR, -w.out);
	}

	/** One part of one person: hung from its joint, swung forward by `swing` and outward by `out` (radians). */
	private place(part: Part, i: number, swing: number, out: number): void {
		this.e.set(-swing, 0, out, "XYZ");
		this.q.setFromEuler(this.e);
		this.local.compose(part.pivot, this.q, this.s.set(1, 1, 1));
		this.m.makeTranslation(0, -part.drop, 0);
		this.local.multiply(this.m);
		this.m.multiplyMatrices(this.root, this.local);
		part.mesh.setMatrixAt(i, this.m);
	}
}
