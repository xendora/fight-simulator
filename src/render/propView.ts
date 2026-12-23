import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { float, materialColor, materialMetalness, materialRoughness, mix, smoothstep, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { TERRAIN, type Terrain } from "../anim/terrain";
import { PROP_SPECS, type PropKind, type PropMaterial } from "../content/props";
import type { Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import { CarBits } from "./carBits";
import { CarModel, cutaway, fromMaterial, inThing } from "./carModel";
import { look } from "./look";
import { INK, inflated, inked } from "./outline";
import { propAtlas } from "./propPaint";
import { lampHead, type Piece, type PropMaterials, piecesOf } from "./propShapes";
import { big } from "./shadows";
import { applySurface, surfaceNodes } from "./surfaces";
import { LAMP, LAMPS_AT } from "./weather";

type F = THREE.Node<"float">;

/** The nodes of the gritty look's painted metal and its wood, each built once and shared (one shader each). */
interface Finish {
	color: THREE.Node<"vec4">;
	roughness: F;
	metalness?: F;
	normal: THREE.Node<"vec3">;
}
let paintedNodes: Finish | null = null;
let woodNodes: Finish | null = null;

/**
 * Painted metal left out in the street (the gritty look): the paint faded,
 * chipped and scratched, rust coming through in blotches, along the deepest
 * scratches and up from the ground, and grime round the foot. What differs
 * between kinds of prop is in the material's own values (colour, roughness,
 * metalness) and `userData.weather`: x how rusted (0..1), y how grimy at
 * the foot (0..1), z how high rust and grime climb (m), w how faded the
 * paint is (0..1).
 */
function paintedMetal(): Finish {
	if (paintedNodes) return paintedNodes;
	const paint = surfaceNodes("paint", {
		mapping: "object",
		tile: 0.9,
		relief: 0.6,
		roughness: [0, 1],
		variation: 0.22,
		cavity: 0.35,
	});
	const rust = surfaceNodes("rust", {
		mapping: "object",
		tile: 0.6,
		relief: 1,
		roughness: [0.75, 1],
		variation: 0.45,
		cavity: 0.5,
	});
	// The rust's own tile laid far larger: where the paint has failed.
	const blot = surfaceNodes("rust", { mapping: "object", tile: 2.1, roughness: [0, 1] }).detail;
	const w = fromMaterial("weather", new THREE.Vector4(0.2, 0.5, 0.5, 0.2));
	const low = float(1).sub(smoothstep(0, w.z, inThing.y));
	const failing = smoothstep(0.4, 0.6, blot.z).mul(0.6).add(paint.detail.y.mul(0.25)).add(low.mul(0.3));
	const rusted = smoothstep(float(1).sub(w.x), float(1.08).sub(w.x), failing);
	const faded = mix(materialColor.rgb, vec3(0.12, 0.12, 0.115), w.w.mul(blot.y.mul(0.5).add(0.5)));
	const metal = mix(faded.mul(paint.color), vec3(0.15, 0.06, 0.028).mul(rust.color), rusted);
	const grime = low.mul(w.y).mul(blot.z.mul(1.2).add(0.3).min(1));
	const dust = vec3(0.075, 0.068, 0.055);
	paintedNodes = {
		color: vec4(mix(metal, dust.mul(paint.color), grime.mul(0.75)), 1),
		roughness: mix(materialRoughness.mul(paint.detail.y.mul(0.6).add(0.7)), rust.roughness, rusted)
			.add(grime.mul(0.3))
			.min(1),
		metalness: materialMetalness.mul(float(1).sub(rusted)).mul(float(1).sub(grime)),
		normal: mix(paint.normal, rust.normal, rusted).normalize(),
	};
	return paintedNodes;
}

/** Weathered wood (the gritty look): the material's map and colour, grained and checked. */
function weatheredWood(): Finish {
	if (woodNodes) return woodNodes;
	const wood = surfaceNodes("wood", {
		mapping: "object",
		// (A wide grain, gently raised: weathered boards, not stripes.)
		tile: 2,
		relief: 0.45,
		roughness: [0.72, 0.95],
		// (Gently: the boards' own grain and wear are painted on the sheet.)
		variation: 0.15,
		cavity: 0.45,
	});
	woodNodes = { color: vec4(materialColor.rgb.mul(wood.color), 1), roughness: wood.roughness, normal: wood.normal };
	return woodNodes;
}

/** A material that takes on one of the finishes above. */
function finished<T extends THREE.MeshStandardNodeMaterial>(m: T, f: Finish): T {
	m.colorNode = f.color;
	m.roughnessNode = f.roughness;
	if (f.metalness) m.metalnessNode = f.metalness;
	m.normalNode = f.normal;
	return m;
}

/** Painted metal, weathered (see `paintedMetal`), its colours from the sheet. */
function painted(
	sheet: THREE.Texture,
	roughness: number,
	metalness: number,
	weather: [rust: number, grime: number, climbs: number, faded: number],
): THREE.MeshStandardNodeMaterial {
	const m = finished(new THREE.MeshStandardNodeMaterial({ map: sheet, roughness, metalness }), paintedMetal());
	m.userData.weather = new THREE.Vector4(...weather);
	return m;
}

/**
 * The street furniture's materials, in the look's own kind. Every one reads
 * the one sheet (`propAtlas`) through its map, which is where a thing's
 * colours and markings come from: so the painted ones differ only in their
 * values, and are one shader between them.
 */
function streetMaterials(gritty: boolean, lampHead: THREE.Material): PropMaterials {
	const sheet = propAtlas(gritty);
	// Lit from inside: the signals' lenses and a pump's display, their glow the sheet's own colours.
	const lit = new THREE.MeshStandardMaterial({
		map: sheet,
		emissive: 0xffffff,
		emissiveMap: sheet,
		emissiveIntensity: gritty ? 0.85 : 1,
		roughness: 0.25,
	});
	if (!gritty) {
		const plain = (roughness: number, metalness = 0) =>
			new THREE.MeshStandardMaterial({ map: sheet, roughness, metalness });
		return {
			wood: plain(0.85),
			concrete: plain(0.95),
			metal: plain(0.5, 0.5),
			bin: plain(0.6, 0.3),
			drum: plain(0.5, 0.4),
			hydrant: plain(0.5, 0.3),
			cabinet: plain(0.4, 0.2),
			lit,
			lampHead,
		};
	}
	// Worn by the street: weathered wood, cast concrete, and painted metal going to rust.
	// (Each finish's nodes are shared, so every painted thing is one shader, and every wooden one another.)
	const concrete = new THREE.MeshStandardNodeMaterial({ map: sheet, metalness: 0 });
	applySurface(concrete, "concrete", {
		mapping: "object",
		tile: 1.6,
		roughness: [0.78, 1],
		variation: 0.3,
		cavity: 0.4,
	});
	return {
		wood: finished(new THREE.MeshStandardNodeMaterial({ map: sheet }), weatheredWood()),
		concrete,
		metal: painted(sheet, 0.6, 0.3, [0.2, 0.6, 0.7, 0.1]),
		bin: painted(sheet, 0.55, 0.15, [0.1, 0.9, 0.6, 0.15]),
		drum: painted(sheet, 0.5, 0.25, [0.3, 0.75, 0.45, 0.2]),
		hydrant: painted(sheet, 0.45, 0.2, [0.25, 0.85, 0.35, 0.15]),
		cabinet: painted(sheet, 0.35, 0.15, [0.04, 0.55, 0.3, 0.05]),
		lit,
		lampHead,
	};
}

/** How bright a street lamp's head is by day. */
const LAMP_DAY = 1.2;

interface PropMesh {
	kind: PropKind;
	/** Cars and vans: the model that shows the damage (drawn on its own: each dents its own way). */
	car?: CarModel;
	/** Anything else: the props of its kind drawn together, and which of them it is. */
	batch?: Batch;
	slot: number;
	/** Where it was drawn this frame (for a lamp's head). */
	placed: THREE.Matrix4;
	/** Hydrants: the water that sprays from where it stood once it's broken off. */
	jet?: THREE.Group;
	maxHealth: number;
}

/**
 * Every prop of one kind, drawn together: a mesh for each material its pieces
 * are in, instanced, all of them reading one matrix a prop (`matrices`). A
 * prop that isn't there is drawn at no size. So the street is a couple of
 * dozen draws, where a mesh a piece was some two hundred (and as many again
 * for the shadows and the ink).
 */
interface Batch {
	matrices: THREE.InstancedBufferAttribute;
	meshes: THREE.InstancedMesh[];
}

/**
 * A kind's pieces as few shapes as can be: those in the same material (and
 * casting a shadow and inked alike) made one.
 */
function merged(pieces: readonly Piece[]): Piece[] {
	const groups = new Map<string, Piece[]>();
	const ids = new Map<THREE.Material, number>();
	for (const p of pieces) {
		if (!ids.has(p.material)) ids.set(p.material, ids.size);
		// (Whether it's inked only splits a material in a look that inks: otherwise it's a draw for nothing.)
		const key = `${ids.get(p.material)}:${p.shadow}:${p.ink && inked()}`;
		const list = groups.get(key) ?? [];
		list.push(p);
		groups.set(key, list);
	}
	return [...groups.values()].map((list) => {
		const first = list[0] as Piece;
		// (All indexed or none: an extruded shape is made without an index.)
		const flat = list.some((p) => p.geo.index === null);
		const geos = list.map((p) => (flat && p.geo.index ? p.geo.toNonIndexed() : p.geo));
		const geo = geos.length === 1 ? (geos[0] as THREE.BufferGeometry) : mergeGeometries(geos);
		return { ...first, geo };
	});
}

/** A matrix that draws a prop at no size: one that isn't there. */
const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);
const ONE = new THREE.Vector3(1, 1, 1);

/**
 * Street props, built from simple shapes and following the simulation.
 * Cars show their damage (see `CarModel`); smashed barriers and crates
 * disappear (with a burst from the effects).
 */
export class PropView {
	readonly group = new THREE.Group();
	private readonly meshes: PropMesh[] = [];
	private readonly batches: Batch[] = [];
	/** What's come off the cars, and their smoke (null where there isn't a car). */
	private readonly carBits: CarBits | null = null;
	private readonly q = new THREE.Quaternion();
	private readonly qb = new THREE.Quaternion();
	private readonly p = new THREE.Vector3();
	private time = 0;
	/** The street lamps' heads (lit brighter at night: see `lamps`). */
	private readonly lampHead = new THREE.MeshStandardMaterial({
		color: 0xfff4c2,
		emissive: 0xffe9a0,
		emissiveIntensity: LAMP_DAY,
	});
	private readonly at = new THREE.Vector3();

	constructor(private props: Props) {
		this.group.name = "props";
		const gritty = look().shading === "pbr";
		// (Both sides, as a car's paint: a tyre cut through is solid rubber.)
		const tyre = cutaway(
			new THREE.MeshStandardNodeMaterial({
				color: 0x18181a,
				roughness: 0.9,
				side: THREE.DoubleSide,
				shadowSide: THREE.BackSide,
			}),
		);
		const water = new THREE.MeshBasicMaterial({
			color: gritty ? 0x93a6ad : 0xcfeaff,
			transparent: true,
			opacity: gritty ? 0.45 : 0.6,
			depthWrite: false,
			side: THREE.DoubleSide,
		});
		if (gritty) {
			applySurface(tyre, "rubber", { mapping: "local", tile: 0.5, roughness: [0.72, 0.95], variation: 0.25 });
			tyre.color.setHex(0x161616);
		}
		const materials = streetMaterials(gritty, this.lampHead);
		// How many of each kind there are (each kind is drawn together).
		const counts = new Map<PropKind, number>();
		for (let i = 0; i < props.count; i++) {
			const kind = props.def(i).kind;
			if (kind !== "car" && kind !== "van" && kind !== "person") counts.set(kind, (counts.get(kind) ?? 0) + 1);
		}
		const batches = new Map<PropKind, Batch>();
		for (const [kind, count] of counts) {
			const h = PROP_SPECS[kind].half;
			const matrices = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16);
			matrices.setUsage(THREE.DynamicDrawUsage);
			const batch: Batch = { matrices, meshes: [] };
			const draw = (geo: THREE.BufferGeometry, material: THREE.Material, shadow: boolean) => {
				const mesh = new THREE.InstancedMesh(geo, material, count);
				mesh.instanceMatrix = matrices;
				mesh.castShadow = shadow;
				big(mesh);
				mesh.receiveShadow = material !== INK;
				// (They're all over the street, and move: a bounding sphere would have to be worked out every frame.)
				mesh.frustumCulled = false;
				// Where the prop's middle is, up from the ground under it (for the grime and rust: see `inThing`).
				mesh.userData.offset = new THREE.Vector3(0, h.y, 0);
				batch.meshes.push(mesh);
				this.group.add(mesh);
				return mesh;
			};
			for (const piece of merged(piecesOf(kind, h, materials))) {
				draw(piece.geo, piece.material, piece.shadow);
				if (piece.ink && inked()) draw(inflated(piece.geo, 0.02), INK, false).name = "outline";
			}
			batches.set(kind, batch);
			this.batches.push(batch);
		}
		const cars = Array.from({ length: props.count }, (_, i) => props.def(i).kind).some(
			(k) => k === "car" || k === "van",
		);
		if (cars) {
			this.carBits = new CarBits();
			this.group.add(this.carBits.group);
		}
		const taken = new Map<PropKind, number>();
		// Each car has a number of its own, and the slot for its other half (should it be cut in two) has the same.
		const numbers: number[] = [];
		let numbered = 0;
		for (let i = 0; i < props.count; i++) {
			const def = props.def(i);
			const spec = PROP_SPECS[def.kind];
			const h = spec.half;
			const batch = batches.get(def.kind);
			const slot = taken.get(def.kind) ?? 0;
			if (batch) taken.set(def.kind, slot + 1);
			const mesh: PropMesh = {
				kind: def.kind,
				slot: batch ? slot : -1,
				placed: new THREE.Matrix4(),
				maxHealth: spec.health,
				...(batch ? { batch } : {}),
			};
			// (A bystander in hand or in the air: the crowd draws them, there's nothing to add here.)
			if (def.kind === "car" || def.kind === "van") {
				const other = props.cutFrom(i);
				numbers[i] = other >= 0 ? (numbers[other] as number) : numbered++;
				const car = new CarModel(def.color ?? 0x999999, h, tyre, def.kind === "van", undefined, numbers[i]);
				if (this.carBits) car.attachLoose(this.carBits);
				mesh.car = car;
				this.group.add(car.root);
			} else if (def.kind === "hydrant") {
				// What's left when it's knocked off: a column of water, and the spray falling round it.
				const jet = new THREE.Group();
				const column = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.1, 3.4, 12, 1, true), water);
				column.position.y = 1.7;
				const spray = new THREE.Mesh(new THREE.SphereGeometry(0.9, 12, 8), water);
				spray.scale.set(1, 0.45, 1);
				spray.position.y = 3.4;
				jet.add(column, spray);
				// (The gritty look's street has the water lying on it: see `Traces`.)
				if (!gritty) {
					const pool = new THREE.Mesh(new THREE.CircleGeometry(1.9, 24), water);
					pool.rotation.x = -Math.PI / 2;
					pool.position.y = 0.02;
					jet.add(pool);
				}
				jet.position.set(def.at.x, 0, def.at.z);
				jet.visible = false;
				this.group.add(jet);
				mesh.jet = jet;
			}
			this.meshes.push(mesh);
		}
	}

	/**
	 * Show (or put away) what's only seen once something breaks: the hydrants'
	 * spray, the other halves of cars cut in two, and what comes off cars. For
	 * warming up.
	 */
	showExtras(on: boolean): void {
		this.carBits?.showExtras(on);
		for (const [i, m] of this.meshes.entries()) {
			if (m.jet) m.jet.visible = on;
			if (m.car && !this.props.present(i)) m.car.root.visible = on;
		}
	}

	/** Can these meshes stand for that fight's props? (The same kinds, in the same order.) */
	fits(props: Props): boolean {
		return props.count === this.meshes.length && this.meshes.every((m, i) => props.def(i).kind === m.kind);
	}

	/** How lit the street lamps are (0: as by day, 1: as at night). */
	lamps(level: number): void {
		this.lampHead.emissiveIntensity = LAMP_DAY * (1 + (LAMP.head - 1) * level);
	}

	/**
	 * Where each street lamp's head is now, and whether it's lit (standing: snapped, it's out), for the light it
	 * pools on the street (`LAMPS_AT`); and the lit ones' heads into `heads`, for whatever else they light. How many
	 * of those there are.
	 */
	lampsAt(heads: readonly THREE.Vector3[]): number {
		let k = 0;
		let lit = 0;
		for (const [i, m] of this.meshes.entries()) {
			if (m.kind !== "lamp" || k >= LAMPS_AT.length) continue;
			const on = this.props.present(i) && !this.props.broken(i);
			this.at.copy(lampHead(PROP_SPECS.lamp.half)).applyMatrix4(m.placed);
			(LAMPS_AT[k] as (typeof LAMPS_AT)[number]).value.set(this.at.x, on ? 1 : 0, this.at.z);
			if (on && lit < heads.length) (heads[lit++] as THREE.Vector3).copy(this.at);
			k++;
		}
		return lit;
	}

	/** A new fight with the same props: follow it, everything mended. */
	rebind(props: Props): void {
		this.props = props;
		for (const m of this.meshes) {
			m.car?.reset();
			if (m.jet) m.jet.visible = false;
		}
		this.carBits?.reset();
		this.time = 0;
	}

	/** What the prop is made of that someone with their feet here is up on (null: they aren't on one). */
	madeUnder(p: Readonly<Vec3>): PropMaterial | null {
		const s = this.props;
		const under = { x: p.x, y: p.y - 0.08, z: p.z };
		for (let i = 0; i < s.count; i++)
			if (s.present(i) && s.distanceTo(i, under) < 0.12) return PROP_SPECS[s.kind(i)].material;
		return null;
	}

	/** Follow the simulation (between its last two ticks), and show each car's damage. */
	update(alpha: number, dt = 0, terrain: Terrain | null = null): void {
		const s = this.props;
		this.time += dt;
		for (const [i, m] of this.meshes.entries()) {
			const present = s.present(i);
			if (m.car) {
				m.car.burning = s.burning(i);
				m.car.update(dt);
				m.car.root.visible = present;
			}
			if (m.jet) {
				// The main sprays on (pulsing) once the hydrant has gone.
				m.jet.visible = !present;
				if (terrain) m.jet.position.y = terrain.heightAt(m.jet.position.x, m.jet.position.z);
				const pulse = 1 + 0.08 * Math.sin(this.time * 23 + i) + 0.05 * Math.sin(this.time * 37);
				m.jet.scale.set(1, pulse, 1);
			}
			if (!present) {
				if (m.batch) NOTHING.toArray(m.batch.matrices.array, m.slot * 16);
				continue;
			}
			if (!m.batch && !m.car) continue;
			const o = i * 7;
			const was = s.before;
			const now = s.now;
			const lerp = (k: number) => (was[o + k] as number) + ((now[o + k] as number) - (was[o + k] as number)) * alpha;
			const at = this.p.set(lerp(0), lerp(1), lerp(2));
			this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
			this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
			const q = this.q.slerp(this.qb, alpha);
			if (terrain) {
				// Set down onto the ground as it now is: resting on the highest of it under them
				// (a car straddles a crater, it doesn't sink into its lip).
				const half = PROP_SPECS[m.kind].half;
				const base = at.y - half.y;
				if (base < TERRAIN.settleBelow) {
					const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
					const top = terrain.highestUnder(at.x, at.z, half.x, half.z, yaw);
					at.y += top * (1 - Math.max(0, base) / TERRAIN.settleBelow);
				}
			}
			m.placed.compose(at, q, ONE);
			if (m.batch) {
				m.placed.toArray(m.batch.matrices.array, m.slot * 16);
				continue;
			}
			const car = m.car as CarModel;
			car.root.position.copy(at);
			car.root.quaternion.copy(q);
			// Cut in two: only its own part is drawn, and the part cut off it starts out looking as it did.
			const cut = s.cutOf(i);
			const from = this.meshes[s.cutFrom(i)]?.car;
			if (cut && !car.isCut && from) car.copyDamage(from);
			car.setCut(cut);
			car.place();
			// (Cut in two it's battered, not burnt out, unless it had burnt out already: it was sliced, not smashed.)
			car.setDamage(cut && !s.exploded(i) ? 0.5 : s.broken(i) ? 1 : 1 - s.health(i) / m.maxHealth);
		}
		this.carBits?.update(dt, terrain);
		for (const b of this.batches) b.matrices.needsUpdate = true;
	}

	/** A hit on a car: a dent where it landed. */
	dent(i: number, at: Vec3, strength: number): void {
		this.meshes[i]?.car?.dent(at, strength);
	}

	/** How damaged a car looks, 0 to 1 (for tests and the dev tools). */
	damageOf(i: number): number {
		return this.meshes[i]?.car?.damage ?? 0;
	}
}
