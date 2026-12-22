import * as THREE from "three/webgpu";
import { FIGURE, type KeepOut, LimpBodies, POINT } from "../anim/limp";
import type { Terrain } from "../anim/terrain";
import { slogansFor } from "../content/slogans";
import { CROWD, type Crowd, type Person, SHADE } from "../sim/crowd";
import {
	BODY,
	forearm,
	HAIRS,
	type Hair,
	hair,
	hand,
	head,
	shin,
	shoe,
	thigh,
	torso,
	upperArm,
	WEARS,
	type Wear,
} from "./crowdBodies";
import { addFabricAttributes, fabricMaterial, type Look, setFabric } from "./crowdMaterial";
import { type Outfit, outfit, shadeOutfit } from "./crowdWardrobe";
import { bodyMaterial } from "./heroRig";
import { look, muted } from "./look";
import { applySurface } from "./surfaces";

/**
 * Everyone is drawn (they're part of the fight: any of them can be picked up): the street's people, those at
 * windows, and any shades (a survival wave's, with the street's people about).
 */
const MAX_CROWD = CROWD.count + CROWD.peepers + 16;
/** Banners held up at once (there are rarely more people with one than this). */
const MAX_BANNERS = 30;
/** A banner's cloth, metres; and the size of one slogan on the sheet they're all painted on, pixels. */
const BANNER = { width: 1.34, height: 0.5, cellW: 512, cellH: 192, columns: 4, sheet: 2048 };

const SHIRTS = [0xd9534f, 0x3f7fbf, 0xe0a030, 0x4f9d69, 0x8e6bbf, 0xe8e4da, 0x2f3640, 0xd27d9b, 0x3aa6a0, 0xb5651d];
const TROUSERS = [0x2c3e50, 0x3b3b45, 0x5d4a3a, 0x1f2a44, 0x6b7280, 0x40513b];
const SKINS = [0xf1c9a5, 0xd9a07a, 0xb97a56, 0x8d5a3b, 0x6b4226];
const HAIR_COLOURS = [0x2a1c14, 0x14100c, 0x3a2a1c, 0x8a5a2b, 0xb08a4a, 0x6b6560, 0x1c1a1a];
/** What people wear, by how often: most a shirt or a jacket, some a coat, a dress or a hoodie. */
const WEAR_ODDS: readonly Wear[] = ["shirt", "shirt", "jacket", "jacket", "coat", "dress", "hoodie", "shirt", "jacket"];
/** And on their heads: hair, mostly; a cap or a beanie on some; nothing on a few. */
const HAIR_ODDS: readonly (Hair | null)[] = ["short", "short", "long", "short", "cap", "long", "beanie", null, "short"];
const SHOES = [0x1c1a18, 0x3a2a1c, 0x2a2c2e, 0xd8d4c8, 0x4a2a20];
/** A banner's paint in the gritty look: the cloth's colours muted, the lettering off-white. */
const GRITTY_BANNER = { mute: 0.9, light: "#cdc6b2", dark: "#18191b" };

/** What somebody is wearing this fight, and their place in the meshes for it (-1: nothing on their head). */
interface Dressed {
	wear: Wear;
	torso: number;
	hair: Hair | null;
	hairAt: number;
}

/** Where every joint of somebody is (in the world), and which way their body faces. */
interface Joints {
	pelvis: THREE.Vector3;
	neck: THREE.Vector3;
	head: THREE.Vector3;
	/** Left (+x of the body), up its spine, and forward. */
	side: THREE.Vector3;
	spine: THREE.Vector3;
	forward: THREE.Vector3;
	/** Left then right. */
	shoulder: [THREE.Vector3, THREE.Vector3];
	elbow: [THREE.Vector3, THREE.Vector3];
	wrist: [THREE.Vector3, THREE.Vector3];
	hip: [THREE.Vector3, THREE.Vector3];
	knee: [THREE.Vector3, THREE.Vector3];
	ankle: [THREE.Vector3, THREE.Vector3];
}

const v3 = () => new THREE.Vector3();
const newJoints = (): Joints => ({
	pelvis: v3(),
	neck: v3(),
	head: v3(),
	side: v3(),
	spine: v3(),
	forward: v3(),
	shoulder: [v3(), v3()],
	elbow: [v3(), v3()],
	wrist: [v3(), v3()],
	hip: [v3(), v3()],
	knee: [v3(), v3()],
	ankle: [v3(), v3()],
});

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
 * The crowd, drawn: people with joints (shoulders, elbows, knees), hands,
 * shoes, a head with a face, hair, and clothes of their own (a shirt, a
 * jacket, a coat, a dress, a hoodie: see `crowdBodies`). Each part is one
 * instanced mesh for the whole crowd (each kind of clothes and hair one for
 * those wearing it), so they cost a few draw calls however many there are. They stride as they walk, stand and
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
	private readonly torsos = new Map<Wear, THREE.InstancedMesh>();
	private readonly heads: THREE.InstancedMesh;
	private readonly hairs = new Map<Hair, THREE.InstancedMesh>();
	/** Arms and legs, two to a person (left at 2i, right at 2i + 1). */
	private readonly uppers: THREE.InstancedMesh;
	private readonly fores: THREE.InstancedMesh;
	private readonly hands: THREE.InstancedMesh;
	private readonly thighs: THREE.InstancedMesh;
	private readonly shins: THREE.InstancedMesh;
	private readonly shoes: THREE.InstancedMesh;
	/** What each person is wearing this fight. */
	private readonly dressed: Dressed[] = [];
	/** Where someone's joints are, just worked out. */
	private readonly at = newJoints();
	private readonly banners: Banner[] = [];
	private readonly poles: THREE.InstancedMesh;
	private readonly sheet: THREE.CanvasTexture;
	/** The colour of any shades (see `Crowd.summon`). */
	shadeOf = 0x2a0a0c;
	/** The heroes the sheet is painted for (it's painted again only when they change). */
	private painted = "";
	/** Whether they're drawn in what they're made of (the gritty look), or in flat colours. */
	private readonly gritty: boolean;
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
	/** The pose just worked out for somebody: how far each part swings, their arms spread, and elbows and knees bent. */
	private readonly swing = {
		torso: 0,
		legL: 0,
		legR: 0,
		armL: 0,
		armR: 0,
		out: 0,
		elbowL: 0.2,
		elbowR: 0.2,
		kneeL: 0.05,
		kneeR: 0.05,
	};
	/** That pose as the seven points of a limp body, and their left. */
	private readonly joints = new Float32Array(21);
	private readonly left = new THREE.Vector3();
	private readonly c = new THREE.Vector3();
	private readonly x = new THREE.Vector3();
	private readonly y = new THREE.Vector3();
	private readonly z = new THREE.Vector3();
	private readonly pin = { x: 0, y: 0, z: 0 };
	private readonly holder = { x: 0, z: 0 };

	constructor() {
		this.group.name = "crowd";
		// One material for every part. In the comic look, white: each person's colours are instance colours. In the
		// gritty look, what each part of each person is made of (cloth, leather, skin, hair...) and its colours are
		// attributes of its instance (`crowdMaterial`).
		const gritty = look().shading === "pbr";
		this.gritty = gritty;
		const material = gritty ? fabricMaterial() : bodyMaterial(0xffffff, { roughness: 0.8, mute: 0 });
		const part = (geo: THREE.BufferGeometry, count: number): THREE.InstancedMesh => {
			if (gritty) addFabricAttributes(geo, count);
			const mesh = new THREE.InstancedMesh(geo, material, count);
			mesh.castShadow = true;
			mesh.frustumCulled = false;
			mesh.count = 0;
			this.group.add(mesh);
			return mesh;
		};
		for (const w of WEARS) this.torsos.set(w, part(torso(w), MAX_CROWD));
		this.heads = part(head(), MAX_CROWD);
		for (const h of HAIRS) this.hairs.set(h, part(hair(h), MAX_CROWD));
		this.uppers = part(upperArm(), MAX_CROWD * 2);
		this.fores = part(forearm(), MAX_CROWD * 2);
		this.hands = part(hand(), MAX_CROWD * 2);
		this.thighs = part(thigh(), MAX_CROWD * 2);
		this.shins = part(shin(), MAX_CROWD * 2);
		this.shoes = part(shoe(), MAX_CROWD * 2);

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
		// What everybody's wearing (by their look: the same each time they're seen), and their places for it.
		const wearing = new Map<Wear, number>(WEARS.map((w) => [w, 0]));
		const onHeads = new Map<Hair, number>(HAIRS.map((h) => [h, 0]));
		this.dressed.length = 0;
		for (const [i, p] of crowd.people.entries()) {
			if (i >= MAX_CROWD) break;
			const shade = p.shade >= 0;
			const wear = shade ? "shirt" : (WEAR_ODDS[p.look % WEAR_ODDS.length] as Wear);
			const top = shade ? null : (HAIR_ODDS[Math.floor(p.look / 7) % HAIR_ODDS.length] ?? null);
			const slot = wearing.get(wear) as number;
			wearing.set(wear, slot + 1);
			const hairAt = top ? (onHeads.get(top) as number) : -1;
			if (top) onHeads.set(top, hairAt + 1);
			this.dressed.push({ wear, torso: slot, hair: top, hairAt });
		}
		for (const [w, n] of wearing) (this.torsos.get(w) as THREE.InstancedMesh).count = n;
		for (const [h, n] of onHeads) (this.hairs.get(h) as THREE.InstancedMesh).count = n;
		let next = 0;
		for (const [i, p] of crowd.people.entries()) {
			if (i >= MAX_CROWD) break;
			const d = this.dressed[i] as Dressed;
			// (Those on a side wear its colour, more often than not.)
			const side = sides[p.fan];
			if (this.gritty) {
				const tone = p.shade >= 0 ? this.shadeTone(p) : null;
				this.dress(i, d, tone ? shadeOutfit(tone) : outfit(p.look, d.wear, d.hair, side));
			} else if (p.shade >= 0) {
				// A shade: all of it the colour of whoever calls it up, each a little lighter or darker.
				const tone = this.shadeTone(p);
				(this.torsos.get(d.wear) as THREE.InstancedMesh).setColorAt(d.torso, tone);
				this.heads.setColorAt(i, tone);
				for (const limb of [this.uppers, this.fores, this.hands, this.thighs, this.shins, this.shoes]) {
					limb.setColorAt(i * 2, tone);
					limb.setColorAt(i * 2 + 1, tone);
				}
			} else this.colour(i, p, d, side);
			if (p.shade >= 0) continue;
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
		for (const mesh of this.meshes()) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
	}

	/** A shade's colour: whoever calls it up's, each a little lighter or darker. */
	private shadeTone(p: Person): THREE.Color {
		return this.color.setHex(this.shadeOf).multiplyScalar(0.75 + 0.3 * ((p.look % 17) / 17));
	}

	/** Somebody's colours, in the comic look: flat. */
	private colour(i: number, p: Person, d: Dressed, side: Side | undefined): void {
		const pick = (from: number[], salt: number) => from[(p.look + salt * 7) % from.length] as number;
		const shirt = side && p.look % 3 !== 0 ? muted(side.primary, 1.2) : pick(SHIRTS, 0);
		const trousers = pick(TROUSERS, 2);
		const skin = muted(pick(SKINS, 1), 0.25);
		const hairColour = muted(pick(HAIR_COLOURS, 3), 0.2);
		const shoeColour = muted(pick(SHOES, 4), 0.3);
		(this.torsos.get(d.wear) as THREE.InstancedMesh).setColorAt(d.torso, this.color.setHex(shirt));
		this.heads.setColorAt(i, this.color.setHex(skin));
		// (A cap or a beanie is cloth: their shirt's colour, darker, or the trousers'.)
		const onHead = d.hair === "cap" || d.hair === "beanie" ? (p.look % 2 ? trousers : shirt) : hairColour;
		if (d.hair) (this.hairs.get(d.hair) as THREE.InstancedMesh).setColorAt(d.hairAt, this.color.setHex(onHead));
		// (Sleeves: half of those in a shirt wear short ones. Under a dress, bare legs.)
		const long = d.wear !== "shirt" || p.look % 2 === 1;
		const legs = d.wear === "dress" ? skin : trousers;
		for (const k of [i * 2, i * 2 + 1]) {
			this.uppers.setColorAt(k, this.color.setHex(shirt));
			this.fores.setColorAt(k, this.color.setHex(long ? shirt : skin));
			this.hands.setColorAt(k, this.color.setHex(skin));
			this.thighs.setColorAt(k, this.color.setHex(legs));
			this.shins.setColorAt(k, this.color.setHex(legs));
			this.shoes.setColorAt(k, this.color.setHex(shoeColour));
		}
	}

	/** Somebody's every part made of what they're wearing (the gritty look). */
	private dress(i: number, d: Dressed, o: Outfit): void {
		setFabric(this.torsos.get(d.wear) as THREE.InstancedMesh, d.torso, o.top);
		setFabric(this.heads, i, o.face);
		if (d.hair && o.hair) setFabric(this.hairs.get(d.hair) as THREE.InstancedMesh, d.hairAt, o.hair);
		const both = (mesh: THREE.InstancedMesh, l: Look) => {
			setFabric(mesh, i * 2, l);
			setFabric(mesh, i * 2 + 1, l);
		};
		both(this.uppers, o.sleeve);
		both(this.fores, o.fore);
		both(this.hands, o.hand);
		both(this.thighs, o.legs);
		both(this.shins, o.legs);
		both(this.shoes, o.shoe);
	}

	/** Every mesh a person is drawn with. */
	private meshes(): THREE.InstancedMesh[] {
		return [
			...this.torsos.values(),
			this.heads,
			...this.hairs.values(),
			this.uppers,
			this.fores,
			this.hands,
			this.thighs,
			this.shins,
			this.shoes,
		];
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
		this.heads.count = n;
		for (const limb of [this.uppers, this.fores, this.hands, this.thighs, this.shins, this.shoes]) limb.count = n * 2;
		for (const mesh of this.meshes()) mesh.instanceMatrix.needsUpdate = true;
		this.placeBanners(terrain);
	}

	/** Nothing of them to be seen. */
	private vanish(i: number): void {
		this.m.makeScale(0, 0, 0);
		const d = this.dressed[i];
		if (d) {
			this.torsos.get(d.wear)?.setMatrixAt(d.torso, this.m);
			if (d.hair) this.hairs.get(d.hair)?.setMatrixAt(d.hairAt, this.m);
		}
		this.heads.setMatrixAt(i, this.m);
		for (const limb of [this.uppers, this.fores, this.hands, this.thighs, this.shins, this.shoes]) {
			limb.setMatrixAt(i * 2, this.m);
			limb.setMatrixAt(i * 2 + 1, this.m);
		}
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
		const j = this.standing(this.at);
		const put = (k: number, v: THREE.Vector3) => {
			this.joints[k * 3] = v.x;
			this.joints[k * 3 + 1] = v.y;
			this.joints[k * 3 + 2] = v.z;
		};
		put(POINT.pelvis, j.pelvis);
		put(POINT.neck, j.neck);
		put(POINT.head, j.head);
		put(POINT.handL, j.wrist[0]);
		put(POINT.handR, j.wrist[1]);
		put(POINT.footL, j.ankle[0]);
		put(POINT.footR, j.ankle[1]);
		this.left.copy(j.side);
	}

	/**
	 * Draw somebody from their limp body: its seven points, the shoulders and hips from where the body lies, and
	 * each elbow and knee where the arm or leg, its two parts their own lengths, bends to reach its end (an elbow
	 * back, a knee forward).
	 */
	private sprawl(i: number, s: number): void {
		const limp = this.limp;
		const j = this.at;
		const point = (k: number, out: THREE.Vector3) => out.fromArray(limp.points, (i * 7 + k) * 3);
		point(POINT.pelvis, j.pelvis);
		point(POINT.neck, j.neck);
		point(POINT.head, j.head);
		j.spine.subVectors(j.neck, j.pelvis);
		if (j.spine.lengthSq() < 1e-8) j.spine.set(0, 1, 0);
		j.spine.normalize();
		j.side.fromArray(limp.side, i * 3);
		j.side.addScaledVector(j.spine, -j.side.dot(j.spine));
		if (j.side.lengthSq() < 1e-6) j.side.set(j.spine.z, 0, -j.spine.x);
		if (j.side.lengthSq() < 1e-6) j.side.set(1, 0, 0);
		j.side.normalize();
		j.forward.crossVectors(j.side, j.spine);
		for (const k of [0, 1] as const) {
			const sign = k === 0 ? 1 : -1;
			j.shoulder[k]
				.copy(j.neck)
				.addScaledVector(j.spine, -FIGURE.shoulderDrop * s)
				.addScaledVector(j.side, sign * BODY.shoulderX * s);
			j.hip[k].copy(j.pelvis).addScaledVector(j.side, sign * FIGURE.hipHalf * s);
			point(k === 0 ? POINT.handL : POINT.handR, j.wrist[k]);
			point(k === 0 ? POINT.footL : POINT.footR, j.ankle[k]);
			bend(j.shoulder[k], j.wrist[k], BODY.upperArm * s, BODY.forearm * s, this.y.copy(j.forward).negate(), j.elbow[k]);
			bend(j.hip[k], j.ankle[k], BODY.thigh * s, BODY.shin * s, j.forward, j.knee[k]);
		}
		this.draw(i, j, s);
	}

	/**
	 * Somebody's joints as they stand (see `pose`): the body where `root` has it (its upper half leant by the
	 * torso's swing), each arm and leg swung and its elbow or knee bent as `swing` says.
	 */
	private standing(j: Joints): Joints {
		const w = this.swing;
		const lean = w.torso;
		const r = this.root;
		// (In the body's own frame first: x its left, y up, z forward.)
		const up = this.y.set(0, Math.cos(lean), Math.sin(lean));
		j.pelvis.set(0, FIGURE.hip, 0);
		j.neck.copy(j.pelvis).addScaledVector(up, FIGURE.spine);
		j.head.copy(j.neck).addScaledVector(up, FIGURE.neck);
		const leant = this.q.setFromAxisAngle(this.x.set(1, 0, 0), lean);
		const arms = [
			[w.armL, w.out, w.elbowL],
			[w.armR, -w.out, w.elbowR],
		] as const;
		const legs = [
			[w.legL, w.kneeL],
			[w.legR, w.kneeR],
		] as const;
		for (const k of [0, 1] as const) {
			const sign = k === 0 ? 1 : -1;
			const [swing, out, elbow] = arms[k];
			j.shoulder[k]
				.copy(j.neck)
				.addScaledVector(up, -FIGURE.shoulderDrop)
				.add(this.z.set(sign * BODY.shoulderX, 0, 0).applyQuaternion(leant));
			const upper = this.z
				.set(0, -1, 0)
				.applyEuler(this.e.set(-swing, 0, out, "XYZ"))
				.applyQuaternion(leant);
			j.elbow[k].copy(j.shoulder[k]).addScaledVector(upper, BODY.upperArm);
			const fore = this.z
				.set(0, -1, 0)
				.applyEuler(this.e.set(-(swing + elbow), 0, out * 0.6, "XYZ"))
				.applyQuaternion(leant);
			j.wrist[k].copy(j.elbow[k]).addScaledVector(fore, BODY.forearm);
			const [stride, knee] = legs[k];
			j.hip[k].set(sign * FIGURE.hipHalf, FIGURE.hip, 0);
			const thigh = this.z.set(0, -1, 0).applyEuler(this.e.set(-stride, 0, 0, "XYZ"));
			j.knee[k].copy(j.hip[k]).addScaledVector(thigh, BODY.thigh);
			const shin = this.z.set(0, -1, 0).applyEuler(this.e.set(-(stride - knee), 0, 0, "XYZ"));
			j.ankle[k].copy(j.knee[k]).addScaledVector(shin, BODY.shin);
		}
		// Into the world.
		for (const v of [j.pelvis, j.neck, j.head, ...j.shoulder, ...j.elbow, ...j.wrist, ...j.hip, ...j.knee, ...j.ankle])
			v.applyMatrix4(r);
		j.side.set(1, 0, 0).transformDirection(r);
		j.spine.copy(up).transformDirection(r);
		j.forward.crossVectors(j.side, j.spine);
		return j;
	}

	/** Lay somebody's every part where their joints say (`s`: their size). */
	private draw(i: number, j: Joints, s: number): void {
		const d = this.dressed[i] as Dressed;
		// The torso from the pelvis up the spine (as long as the spine is just now), the head on the neck.
		this.basis(j.side, j.spine, j.forward, j.pelvis, s, j.neck.distanceTo(j.pelvis) / (FIGURE.spine * s));
		this.torsos.get(d.wear)?.setMatrixAt(d.torso, this.m);
		this.basis(j.side, j.spine, j.forward, j.neck, s, 1);
		this.heads.setMatrixAt(i, this.m);
		if (d.hair) this.hairs.get(d.hair)?.setMatrixAt(d.hairAt, this.m);
		for (const k of [0, 1] as const) {
			const at = i * 2 + k;
			this.limb(this.uppers, at, j.shoulder[k], j.elbow[k], j.side, s, BODY.upperArm);
			this.limb(this.fores, at, j.elbow[k], j.wrist[k], j.side, s, BODY.forearm);
			// The hand, on from the forearm.
			this.limb(this.hands, at, j.wrist[k], this.c.copy(j.wrist[k]).sub(j.elbow[k]).add(j.wrist[k]), j.side, s, 0);
			this.limb(this.thighs, at, j.hip[k], j.knee[k], j.side, s, BODY.thigh);
			this.limb(this.shins, at, j.knee[k], j.ankle[k], j.side, s, BODY.shin);
			// The shoe: up the shin from the ankle, its toe the way they face.
			const upShin = this.y.subVectors(j.knee[k], j.ankle[k]);
			if (upShin.lengthSq() < 1e-8) upShin.copy(j.spine);
			upShin.normalize();
			this.z.copy(j.forward).addScaledVector(upShin, -j.forward.dot(upShin));
			if (this.z.lengthSq() < 1e-6) this.z.copy(j.spine);
			this.z.normalize();
			this.x.crossVectors(upShin, this.z);
			this.basis(this.x, upShin, this.z, j.ankle[k], s, 1);
			this.shoes.setMatrixAt(at, this.m);
		}
	}

	/** `this.m`: these axes (scaled by `s`, the second by `stretch` too), at `at`. */
	private basis(
		x: THREE.Vector3,
		y: THREE.Vector3,
		z: THREE.Vector3,
		at: THREE.Vector3,
		s: number,
		stretch: number,
	): void {
		this.m.makeBasis(x, y, z);
		this.m.scale(this.s.set(s, s * stretch, s));
		this.m.setPosition(at);
	}

	/**
	 * A limb hung from its joint `from`, its length toward `to` (stretched to reach it, a little either way, if it
	 * was made `length` long; a hand, `length` 0, as it is).
	 */
	private limb(
		mesh: THREE.InstancedMesh,
		at: number,
		from: THREE.Vector3,
		to: THREE.Vector3,
		side: THREE.Vector3,
		s: number,
		length: number,
	): void {
		const up = this.y.subVectors(from, to);
		const far = up.length();
		if (far < 1e-6) up.set(0, 1, 0);
		else up.multiplyScalar(1 / far);
		this.x.copy(side).addScaledVector(up, -side.dot(up));
		if (this.x.lengthSq() < 1e-6) this.x.set(up.z, 0, -up.x);
		if (this.x.lengthSq() < 1e-6) this.x.set(1, 0, 0);
		this.x.normalize();
		this.z.crossVectors(this.x, up);
		const stretch = length > 0 ? Math.min(1.3, Math.max(0.8, far / (length * s))) : 1;
		this.basis(this.x, up, this.z, from, s, stretch);
		mesh.setMatrixAt(at, this.m);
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
		// Elbows: a little bent, as anyone's are; more with the arm forward in a stride; a run's, well bent.
		let elbowL = running ? 1.25 : 0.22 + 0.35 * Math.max(0, left);
		let elbowR = running ? 1.25 : 0.22 + 0.35 * Math.max(0, right);
		if (!running) {
			if (p.banner > 0.03) {
				// Holding a banner up: arms overhead and apart.
				const rise = p.banner * p.banner * (3 - 2 * p.banner);
				left = right = (Math.PI - 0.3) * rise + (cheering ? Math.sin(t * 13) * 0.12 : 0);
				out = 0.06 + 0.5 * rise;
				elbowL = elbowR = 0.25 + 0.15 * rise;
			} else if (cheering) {
				// A cheer: both arms up, pumping.
				up = Math.PI - 0.45;
				wave = Math.sin(t * 11) * 0.35;
				left = up + wave;
				right = up - wave;
				out = 0.3;
				elbowL = elbowR = 0.55;
			} else if (peeping) {
				// Elbows on the sill.
				left = right = 1.15 * p.lean;
				out = 0.2;
				elbowL = elbowR = 0.3 + 1.1 * p.lean;
			} else if (stood && p.look % 3 === 0) {
				// Filming it: one hand held up in front of them.
				left = 1.25 + Math.sin(t * 1.3) * 0.05;
				elbowL = 1.0;
			} else if (stood && p.look % 3 === 1) {
				// A hand to the face: can't look, can't not.
				right = 1.1;
				out = 0.12;
				elbowR = 1.9;
			}
		}
		const w = this.swing;
		// (Leant forward into a run.)
		w.torso = running ? 0.25 : 0;
		w.legL = swing;
		w.legR = -swing;
		w.armL = left;
		w.armR = right;
		w.out = out;
		w.elbowL = elbowL;
		w.elbowR = elbowR;
		// Knees: the one behind bent in a stride, more in a run, both a little as they stand.
		const knee = running ? 1.5 : 0.85;
		w.kneeL = 0.06 + Math.max(0, -swing) * knee + (running ? 0.2 : 0);
		w.kneeR = 0.06 + Math.max(0, swing) * knee + (running ? 0.2 : 0);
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
		// (Fists up, ready: elbows bent; running, as anyone's are.)
		w.elbowL = w.elbowR = running ? 1.2 : 0.9;
		w.kneeL = 0.08 + Math.max(0, -stride) * 1.3;
		w.kneeR = 0.08 + Math.max(0, stride) * 1.3;
		if (p.swing > 0) {
			// A blow: the arm back, and round.
			const u = 1 - p.swing / SHADE.swing;
			const out = u < 0.45 ? -0.5 * (u / 0.45) : -0.5 + 2.2 * Math.min(1, (u - 0.45) / 0.2);
			if (p.look % 2) {
				w.armR = out;
				w.elbowR = 0.3;
			} else {
				w.armL = out;
				w.elbowL = 0.3;
			}
			w.out = 0.1;
		}
	}

	/** Draw somebody as they were just posed. */
	private stand(i: number): void {
		const size = this.s.setFromMatrixScale(this.root).x;
		this.draw(i, this.standing(this.at), size);
	}
}

/**
 * Where the middle joint of a limb goes (into `out`): its two parts `a` and `b` long, from `from` to `to`, bent the
 * way `toward` says (as far as it's across the limb). Out of reach, it's on the line between them.
 */
function bend(
	from: THREE.Vector3,
	to: THREE.Vector3,
	a: number,
	b: number,
	toward: THREE.Vector3,
	out: THREE.Vector3,
): THREE.Vector3 {
	out.subVectors(to, from);
	const d = out.length();
	if (d < 1e-6) return out.copy(from).addScaledVector(toward, a);
	out.multiplyScalar(1 / d);
	const reach = Math.min(d, a + b - 1e-4);
	// (How far along the line the joint is, and how far off it.)
	const along = (reach * reach + a * a - b * b) / (2 * reach);
	const off = Math.sqrt(Math.max(0, a * a - along * along));
	const bx = toward.x - out.x * toward.dot(out);
	const by = toward.y - out.y * toward.dot(out);
	const bz = toward.z - out.z * toward.dot(out);
	const bl = Math.hypot(bx, by, bz);
	const k = bl > 1e-6 ? off / bl : 0;
	return out.set(from.x + out.x * along + bx * k, from.y + out.y * along + by * k, from.z + out.z * along + bz * k);
}
