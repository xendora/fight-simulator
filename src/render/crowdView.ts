import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import { slogansFor } from "../content/slogans";
import { CROWD, type Crowd, type Person } from "../sim/crowd";
import { toonRamp } from "./heroRig";

/** Everyone is drawn (they're part of the fight: any of them can be picked up): the street's people, and those at windows. */
const MAX_CROWD = CROWD.count + CROWD.peepers;
/** Banners held up at once (there are rarely more people with one than this). */
const MAX_BANNERS = 30;
/** A banner's cloth, metres; and the size of one slogan on the sheet they're all painted on, pixels. */
const BANNER = { width: 1.34, height: 0.5, cellW: 512, cellH: 192, columns: 4, sheet: 2048 };

const SHIRTS = [0xd9534f, 0x3f7fbf, 0xe0a030, 0x4f9d69, 0x8e6bbf, 0xe8e4da, 0x2f3640, 0xd27d9b, 0x3aa6a0, 0xb5651d];
const TROUSERS = [0x2c3e50, 0x3b3b45, 0x5d4a3a, 0x1f2a44, 0x6b7280, 0x40513b];
const SKINS = [0xf1c9a5, 0xd9a07a, 0xb97a56, 0x8d5a3b, 0x6b4226];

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

/**
 * The crowd, drawn: simple people (a body, a head, two arms, two legs), each
 * part one instanced mesh for the whole crowd, so they cost a handful of
 * draw calls however many there are. They stride as they walk, stand and
 * crane to watch a fight, cheer, hold banners up for their fighter, lean
 * out of windows, throw their arms up as they run, and sprawl when they're
 * knocked down.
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

	constructor() {
		this.group.name = "crowd";
		const material = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: toonRamp() });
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
		const cloth = new THREE.MeshBasicMaterial({ map: this.sheet });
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
		g.lineJoin = "round";
		for (const [side, hero] of sides.entries()) {
			const slogans = slogansFor(hero.name);
			for (let n = 0; n < CROWD.slogans; n++) {
				const cell = side * CROWD.slogans + n;
				const x = (cell % BANNER.columns) * BANNER.cellW;
				const y = Math.floor(cell / BANNER.columns) * BANNER.cellH;
				// The cloth: the hero's colour (every other one the other way about), a stitched edge.
				const flip = n % 3 === 1;
				g.fillStyle = hex(flip ? hero.accent : hero.primary);
				g.fillRect(x, y, BANNER.cellW, BANNER.cellH);
				g.strokeStyle = hex(flip ? hero.primary : hero.accent);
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
				g.strokeStyle = "#14161b";
				g.strokeText(text, 0, 0);
				g.fillStyle = flip ? "#14161b" : "#fff8e7";
				if (flip) {
					g.strokeStyle = "#fff8e7";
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
		for (const b of this.banners) {
			b.owner = -1;
			b.cloth.visible = false;
		}
		if (!crowd) return;
		this.paint(sides);
		let next = 0;
		for (const [i, p] of crowd.people.entries()) {
			if (i >= MAX_CROWD) break;
			const pick = (from: number[], salt: number) => from[(p.look + salt * 7) % from.length] as number;
			// (Those on a side wear its colour, more often than not.)
			const side = sides[p.fan];
			const shirt = side && p.look % 3 !== 0 ? side.primary : pick(SHIRTS, 0);
			this.torso.mesh.setColorAt(i, this.color.setHex(shirt));
			this.head.mesh.setColorAt(i, this.color.setHex(pick(SKINS, 1)));
			for (const l of this.legs) l.mesh.setColorAt(i, this.color.setHex(pick(TROUSERS, 2)));
			// (Sleeves: half of them wear long ones.)
			for (const a of this.arms) a.mesh.setColorAt(i, this.color.setHex(p.look % 2 ? shirt : pick(SKINS, 1)));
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
	 * @param dt seconds since the last frame (for what sways and waves by itself)
	 */
	update(terrain: Terrain | null = null, dt = 1 / 60): void {
		const crowd = this.crowd;
		if (!crowd) return;
		this.time += dt;
		const n = Math.min(crowd.people.length, MAX_CROWD);
		for (let i = 0; i < n; i++) {
			const p = crowd.people[i] as Person;
			const onStreet = p.mood !== "held" && p.mood !== "peep";
			this.pose(i, p, terrain && onStreet ? terrain.settle(p.x, p.z, p.y) : 0);
		}
		for (const part of [this.torso, this.head, ...this.legs, ...this.arms]) {
			part.mesh.count = n;
			part.mesh.instanceMatrix.needsUpdate = true;
		}
		this.placeBanners(terrain);
	}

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

	/** @param ground how far the ground under them is from flat (they stand on it) */
	private pose(i: number, p: Person, ground: number): void {
		const running = p.mood === "flee";
		const held = p.mood === "held";
		const peeping = p.mood === "peep";
		const fallen = p.mood === "fly" || p.mood === "down" || p.mood === "dead" || held;
		// Stood watching: feet together. (A stride only moves on when they do, so it would freeze mid-step.)
		const stood = peeping || (p.mood === "watch" && p.settled && Math.hypot(p.vx, p.vz) < 0.1);
		const cheering = p.cheer > 0 && !fallen && !running;
		const t = this.time + i * 1.7;
		const swing = fallen || stood ? 0 : Math.sin(p.stride) * (running ? 0.95 : 0.5);
		// The whole body: where they stand, the way they face, tipped over if they've been knocked down
		// (lifted a little as they go over, so they lie on the ground and not in it); at a window,
		// leant out over the sill from the hips.
		this.e.set(peeping ? p.lean * 0.36 : p.tumble, p.heading, stood ? Math.sin(t * 0.9) * 0.025 : 0, "YXZ");
		this.q.setFromEuler(this.e);
		const hop = cheering && !peeping ? Math.abs(Math.sin(t * 9)) * 0.1 : 0;
		const bob = fallen || stood ? hop : Math.abs(Math.cos(p.stride)) * (running ? 0.07 : 0.03);
		// (Ducked back inside, there's nothing of them to see.)
		const size = peeping && p.lean < 0.02 ? 0 : p.scale;
		this.root.compose(
			this.v.set(p.x, p.y + ground + Math.sin(p.tumble) * 0.2 + bob, p.z),
			this.q,
			this.s.set(size, size, size),
		);
		this.place(this.torso, i, running ? 0.25 : 0, 0);
		this.place(this.head, i, 0, 0);
		// (In someone's hands, or thrown: kicking.)
		const kick = held ? Math.sin(p.stride) * 0.7 : 0;
		this.place(this.legs[0], i, fallen ? 0.35 + kick : swing, 0);
		this.place(this.legs[1], i, fallen ? -0.3 - kick : -swing, 0);
		// Arms: swinging against the legs; thrown up and waving when running for it; flung wide when down.
		let up = running ? Math.PI - 0.5 : fallen ? 2.5 : 0;
		let wave = running ? Math.sin(p.stride * 1.7) * 0.35 : 0;
		let out = fallen ? 0.9 : running ? 0.25 : 0.06;
		let left = up + (running ? wave : -swing * 0.8);
		let right = up + (running ? -wave : swing * 0.8);
		if (!fallen && !running) {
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
		this.place(this.arms[0], i, left, out);
		this.place(this.arms[1], i, right, -out);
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
