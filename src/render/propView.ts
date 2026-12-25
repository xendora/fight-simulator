import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
	float,
	materialColor,
	materialMetalness,
	materialRoughness,
	mix,
	positionWorld,
	smoothstep,
	step,
	texture,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { PutBack } from "../anim/kept";
import { Lying, type Terrain } from "../anim/terrain";
import { POLICE } from "../content/police";
import { ALARM, PROP_SPECS, type PropKind, type PropMaterial } from "../content/props";
import type { Getaway } from "../sim/getaway";
import type { Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import { CarBits } from "./carBits";
import { CAR_LAMPS, CarModel, cutaway, fromMaterial, inThing } from "./carModel";
import type { AtTheWheel } from "./crowdView";
import type { Air } from "./dust";
import type { Lighting } from "./effects";
import { JetView } from "./jetView";
import { look } from "./look";
import { INK, inflated, inked } from "./outline";
import { ATLAS_H, ATLAS_W, CELLS, propAtlas } from "./propPaint";
import type { Piece, PropMaterials } from "./propPieces";
import { lampHead, piecesOf } from "./propShapes";
import { big } from "./shadows";
import { applySurface, surfaceNodes } from "./surfaces";
import { BEACONS_AT, BEACONS_TURN, LAMP, LAMPS_AT, type LampHead, lampGlass, SIGNALS } from "./weather";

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
function streetMaterials(gritty: boolean): PropMaterials {
	const sheet = propAtlas(gritty);
	const lampHead = lampGlass();
	const lit = signalled(sheet, gritty ? 0.85 : 1);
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

/** How dark a signal's lens is that isn't lit, as a share of what it is lit; and how high up it has to be to be lit at all (metres: up on its post, and no lower than anybody could carry it). */
const LENS = { dark: 0.09, up: 3 };

/**
 * What's lit from inside: the signals' lenses and a pump's display, their glow the sheet's own colours. Which of a
 * signal's three is lit goes by which corner it's on (`SIGNALS`); knocked down, none of them is.
 */
function signalled(sheet: THREE.Texture, bright: number): THREE.MeshStandardNodeMaterial {
	const m = new THREE.MeshStandardNodeMaterial({ map: sheet, roughness: 0.25 });
	const seen = texture(sheet).rgb;
	const c = CELLS.lit;
	const at = uv()
		.sub(vec2(c.x / ATLAS_W, 1 - (c.y + c.h) / ATLAS_H))
		.div(vec2(c.w / ATLAS_W, c.h / ATLAS_H));
	const same = step(0, positionWorld.x.mul(positionWorld.z));
	const shows = mix(SIGNALS.other, SIGNALS.same, same) as unknown as THREE.Node<"vec3">;
	// (Red, amber, green, a quarter of the cell each, along the top half of it.)
	const lens = at.x.mul(4);
	const which = mix(shows.x, mix(shows.y, shows.z, step(2, lens)), step(1, lens));
	const on = mix(float(1), which.mul(step(LENS.up, positionWorld.y)), step(0.5, at.y));
	m.colorNode = vec4(seen.mul(mix(float(LENS.dark), float(1), on)), 1);
	m.emissiveNode = seen.mul(on).mul(bright);
	return m;
}

interface PropMesh {
	kind: PropKind;
	/** Cars and vans: the model that shows the damage (drawn on its own: each dents its own way). */
	car?: CarModel;
	/** Anything else: the props of its kind drawn together, and which of them it is. */
	batch?: Batch;
	/** What's left standing broken open (a junction box): the same, as they are then. */
	opened?: Batch;
	slot: number;
	/** Where it was drawn this frame (for a lamp's head). */
	placed: THREE.Matrix4;
	/** Hydrants: the water that sprays from where it stood once it's broken off. */
	jet?: JetView;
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
	/** How many of them are there to be drawn, this frame: with none, there's no draw at all. */
	there: number;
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
/** The front wheels of a car that's driven: how long it is between them and the back ones (metres), how far they turn at most (radians), and how quickly. */
const STEERS = { long: 2.6, most: 0.5, quick: 9 };
/** How far over the road the dark of a shaft is drawn (metres), in a look whose road is one painted sheet. */
const SHAFT_UP = 0.012;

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
	/** How lit the street lamps are (0 to 1), which is when a parked car has its side lights on. */
	private hour = 0;
	private readonly at = new THREE.Vector3();
	/** The shafts under the covers that have gone from the road (null: the road's own shader has them). */
	private shafts: THREE.InstancedMesh | null = null;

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
		if (gritty) {
			applySurface(tyre, "rubber", { mapping: "local", tile: 0.5, roughness: [0.72, 0.95], variation: 0.25 });
			tyre.color.setHex(0x161616);
		}
		const materials = streetMaterials(gritty);
		// How many of each kind there are (each kind is drawn together).
		const counts = new Map<PropKind, number>();
		for (let i = 0; i < props.count; i++) {
			const kind = props.def(i).kind;
			if (kind !== "car" && kind !== "van" && kind !== "person") counts.set(kind, (counts.get(kind) ?? 0) + 1);
		}
		const batches = new Map<PropKind, Batch>();
		const opened = new Map<PropKind, Batch>();
		const together = (kind: PropKind, count: number, open: boolean): Batch => {
			const h = PROP_SPECS[kind].half;
			const matrices = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16);
			matrices.setUsage(THREE.DynamicDrawUsage);
			const batch: Batch = { matrices, meshes: [], there: 0 };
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
			for (const piece of merged(piecesOf(kind, h, materials, open))) {
				draw(piece.geo, piece.material, piece.shadow);
				if (piece.ink && inked()) draw(inflated(piece.geo, 0.02), INK, false).name = "outline";
			}
			this.batches.push(batch);
			return batch;
		};
		for (const [kind, count] of counts) {
			batches.set(kind, together(kind, count, false));
			if (PROP_SPECS[kind].shocks) opened.set(kind, together(kind, count, true));
		}
		// (Where a cover's gone from the road, in a look whose road is painted: the dark of the shaft. A disc that faces
		// down, so the ink, which is drawn on the far side of things, is seen from above.)
		const covers = counts.get("cover") ?? 0;
		if (covers > 0 && inked()) {
			const disc = new THREE.CircleGeometry(PROP_SPECS.cover.half.x * 0.94, 20).rotateX(Math.PI / 2);
			this.shafts = new THREE.InstancedMesh(disc, INK, covers);
			this.shafts.name = "shafts";
			this.shafts.frustumCulled = false;
			this.group.add(this.shafts);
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
			const other = opened.get(def.kind);
			const slot = taken.get(def.kind) ?? 0;
			if (batch) taken.set(def.kind, slot + 1);
			const mesh: PropMesh = {
				kind: def.kind,
				slot: batch ? slot : -1,
				placed: new THREE.Matrix4(),
				maxHealth: spec.health,
				...(batch ? { batch } : {}),
				...(other ? { opened: other } : {}),
			};
			// (A bystander in hand or in the air: the crowd draws them, there's nothing to add here.)
			if (def.kind === "car" || def.kind === "van") {
				const from = props.cutFrom(i);
				numbers[i] = from >= 0 ? (numbers[from] as number) : numbered++;
				const car = new CarModel(def.color ?? 0x999999, h, tyre, def.kind === "van", undefined, numbers[i]);
				if (this.carBits) car.attachLoose(this.carBits);
				mesh.car = car;
				this.group.add(car.root);
			} else if (def.kind === "hydrant") {
				// What's left when it's knocked off: the main under it, open. (What lies on the street of it is `Traces`'.)
				mesh.jet = new JetView(def.at.x, def.at.z);
				this.group.add(mesh.jet.mesh);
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
			m.jet?.warm(on);
			if (m.car && !this.props.present(i)) m.car.root.visible = on;
		}
		this.warming = on;
		this.drawn();
	}
	private warming = false;

	/** Only the kinds there's any of just now are drawn (or all of them, warming up). */
	private drawn(): void {
		for (const b of this.batches) for (const m of b.meshes) m.visible = this.warming || b.there > 0;
	}

	/** Can these meshes stand for that fight's props? (The same kinds, in the same order.) */
	fits(props: Props): boolean {
		return props.count === this.meshes.length && this.meshes.every((m, i) => props.def(i).kind === m.kind);
	}

	/** How lit the street lamps are, and with them the cars' side lights (0: as by day, 1: as at night). */
	lamps(level: number): void {
		lampGlass().emissiveIntensity = LAMP.glass * level;
		this.hour = level;
	}

	/** A car's alarm has gone off (see `alarmed`): its lights go on and off for as long as it's heard. */
	alarm(i: number): void {
		if (!this.alarms.has(i)) this.alarms.set(i, ALARM.seconds);
	}

	/** Lights may go on and off (the player can turn it off: see `DevSettings.flashes`). */
	flashes = true;

	/** The cars throw plain shadows (see `CarModel.plainly`). */
	set sparing(on: boolean) {
		if (on === this.spares) return;
		this.spares = on;
		for (const m of this.meshes) m.car?.plainly(on);
	}
	private spares = false;
	/** The cars whose alarms are going, and for how many seconds yet. */
	private readonly alarms = new Map<number, number>();

	/** Is that one of the police's cars, and not the other half of one? */
	private theirs(i: number, car: CarModel): boolean {
		return car.kind === "police" && this.props.cutFrom(i) < 0;
	}

	/** How bright a parked car's lights are: its side lights by night, or its alarm's. */
	private parked(i: number, dt: number): number {
		const left = this.alarms.get(i);
		if (left === undefined) return this.hour;
		if (left <= dt) this.alarms.delete(i);
		else this.alarms.set(i, left - dt);
		// (On for two beats of it and off for two: about once a second.)
		return !this.flashes || Math.floor((ALARM.seconds - left) / (2 * ALARM.beat)) % 2 === 0 ? ALARM.lit : 0;
	}

	/**
	 * Where each street lamp's head is now, and whether it's lit (standing: snapped, it's out), for the light it
	 * pools on the street (`LAMPS_AT`); and the lit ones' heads into `heads`, for whatever else they light. How many
	 * lamps there are, and how many of them are lit.
	 */
	lampsAt(heads: readonly LampHead[]): { lamps: number; lit: number } {
		let k = 0;
		let lit = 0;
		for (const [i, m] of this.meshes.entries()) {
			if (m.kind !== "lamp" || k >= LAMPS_AT.length) continue;
			const on = this.props.present(i) && !this.props.broken(i);
			this.at.copy(lampHead(PROP_SPECS.lamp.half)).applyMatrix4(m.placed);
			(LAMPS_AT[k] as (typeof LAMPS_AT)[number]).value.set(this.at.x, on ? 1 : 0, this.at.z);
			if (on && lit < heads.length) heads[lit++]?.put(this.at);
			k++;
		}
		return { lamps: k, lit };
	}

	/** How far round the lamps on the police's cars have gone (a turn), and how lit each of them is: come up as it starts, down once it's broken. */
	private turned = 0;
	private readonly lit = new Map<number, number>();

	/**
	 * The lamps on one of the police's cars: going slowly round, for as long as they aren't broken, and what they lay on
	 * the street round it (`k`: which of their cars it is).
	 */
	private beacons(i: number, k: number, car: CarModel, dt: number): void {
		const there = this.props.present(i) && !this.props.broken(i) && !car.isCut && !car.dark;
		const was = this.lit.get(i) ?? 0;
		const lit = Math.min(1, Math.max(0, was + (there ? dt : -dt) / POLICE.lit));
		this.lit.set(i, lit);
		const level = lit * lit * (3 - 2 * lit);
		const [x, z] = [Math.sin(this.turned), Math.cos(this.turned)];
		car.beacon.set(x, z, level, this.flashes ? 1 : 0);
		// (The same way out in the street, by how the car lies.)
		const { position: at, quaternion: q } = car.root;
		const way = this.at.set(x, 0, z).applyQuaternion(q);
		const flat = Math.hypot(way.x, way.z) || 1;
		const { value } = BEACONS_AT[k] as (typeof BEACONS_AT)[number];
		if (this.props.present(i)) value.set(at.x, at.z, (way.x / flat) * level, (way.z / flat) * level);
		else value.set(0, 0, 0, 0);
	}

	/** A new fight with the same props: follow it, everything mended; or, where one goes on from another, as dented as it was. */
	rebind(props: Props, goesOn = false): void {
		this.props = props;
		this.steer = 0;
		this.alarms.clear();
		this.lit.clear();
		for (const m of this.meshes) {
			if (!goesOn) m.car?.reset();
			m.jet?.update(false, 0, 0, null, null);
		}
		this.carBits?.reset();
	}

	/** The cars as dented as they are now, to be put back so. */
	asItIs(): PutBack {
		const all = this.meshes.map((m) => m.car?.asItIs());
		return () => {
			for (const back of all) back?.();
		};
	}

	/** What the prop is made of that someone with their feet here is up on (null: they aren't on one). */
	madeUnder(p: Readonly<Vec3>): PropMaterial | null {
		const s = this.props;
		const under = { x: p.x, y: p.y - 0.08, z: p.z };
		for (let i = 0; i < s.count; i++)
			if (s.present(i) && s.distanceTo(i, under) < 0.12) return PROP_SPECS[s.kind(i)].material;
		return null;
	}

	private readonly lying = new Lying();

	/**
	 * Follow the simulation (between its last two ticks), and show each car's damage. `holds`: the two of them, for what
	 * they have in their hands (how low the ground, or a flight of stairs, has each: `down`).
	 */
	update(
		alpha: number,
		dt = 0,
		terrain: Terrain | null = null,
		holds: readonly { readonly drawn: { readonly down?: number } }[] = [],
	): void {
		const s = this.props;
		this.turned = (this.turned + (dt * Math.PI * 2) / POLICE.turn) % (Math.PI * 2);
		BEACONS_TURN.value = this.flashes ? 1 : 0;
		for (const b of this.batches) b.there = 0;
		let police = 0;
		for (const [i, m] of this.meshes.entries()) {
			const present = s.present(i);
			if (m.car) {
				m.car.burning = s.burning(i);
				m.car.update(dt);
				m.car.root.visible = present;
			}
			if (m.jet) {
				const { x, z } = s.def(i).at;
				m.jet.update(!present, terrain?.heightAt(x, z) ?? 0, dt, this.air, this.lighting);
			}
			if (m.kind === "cover" && this.shafts) {
				const { x, z } = s.def(i).at;
				if (s.isSet(i)) m.placed.copy(NOTHING);
				else m.placed.makeTranslation(x, (terrain?.heightAt(x, z) ?? 0) + SHAFT_UP, z);
				this.shafts.setMatrixAt(m.slot, m.placed);
				this.shafts.instanceMatrix.needsUpdate = true;
			}
			if (m.opened) NOTHING.toArray(m.opened.matrices.array, m.slot * 16);
			if (!present) {
				if (m.batch) NOTHING.toArray(m.batch.matrices.array, m.slot * 16);
				if (m.car && this.theirs(i, m.car)) this.beacons(i, police++, m.car, dt);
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
				// Set down onto the ground as it now is.
				const lie = this.lying.of(i, terrain, at, PROP_SPECS[m.kind].half, q, holds[s.heldBy(i)]?.drawn.down);
				at.y += lie.up;
				q.copy(lie.q);
			}
			m.placed.compose(at, q, ONE);
			if (m.batch) {
				const open = m.opened !== undefined && s.broken(i);
				(open ? NOTHING : m.placed).toArray(m.batch.matrices.array, m.slot * 16);
				if (open) m.placed.toArray((m.opened as Batch).matrices.array, m.slot * 16);
				((open && m.opened) || m.batch).there++;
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
			const drives = this.getaway?.car === i ? this.getaway : null;
			car.lamps = drives?.running ? CAR_LAMPS.running : CAR_LAMPS.side * this.parked(i, dt);
			if (drives && !s.broken(i)) {
				// (Its wheels go round as far as it has gone, and turn into a bend a moment ahead of it, as they're turned.)
				const to = Math.max(-STEERS.most, Math.min(STEERS.most, Math.atan(drives.bend * STEERS.long)));
				this.steer += (to - this.steer) * (1 - Math.exp(-STEERS.quick * dt));
				car.turnWheels(drives.gone(alpha) / car.tyre, this.steer);
			}
			// (Cut in two it's battered, not burnt out, unless it had burnt out already: it was sliced, not smashed.)
			car.setDamage(cut && !s.exploded(i) ? 0.5 : s.broken(i) ? 1 : 1 - s.health(i) / m.maxHealth);
			if (this.theirs(i, car)) this.beacons(i, police++, car, dt);
		}
		this.drawn();
		this.carBits?.update(dt, terrain);
		for (const b of this.batches) b.matrices.needsUpdate = true;
	}

	/** The car there's somebody in, if there is one, and how far its front wheels are turned (radians). */
	getaway: Readonly<Getaway> | null = null;
	private steer = 0;

	/** Whoever is at its wheel: where the car's drawn, and in it their seat and the wheel (null: there's nobody). */
	get atTheWheel(): AtTheWheel | null {
		const g = this.getaway;
		const car = g && g.phase !== "empty" ? this.meshes[g.car]?.car : null;
		if (!car?.root.visible) return null;
		car.root.updateMatrixWorld();
		return { car: car.root.matrixWorld, ...car.driver };
	}

	/** What the water of a broken main is lit by: what's in the air (see `relightAir`), and what's near it. */
	air: Readonly<Air> | null = null;
	lighting: Lighting | null = null;

	/** Who draws the smoke of cars that are done for (null: it's balls of it, as in the comic look). */
	set smoking(draws: CarBits["smoking"]) {
		if (this.carBits) this.carBits.smoking = draws;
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
