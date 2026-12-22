import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { float, materialColor, materialMetalness, materialRoughness, mix, smoothstep, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { TERRAIN, type Terrain } from "../anim/terrain";
import { PROP_SPECS, type PropKind } from "../content/props";
import type { Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import { CarModel, cutaway, fromMaterial, inThing } from "./carModel";
import { look, muted } from "./look";
import { INK, inflated, inked } from "./outline";
import { applySurface, surfaceNodes } from "./surfaces";
import { LAMP, LAMPS_AT } from "./weather";

/**
 * Planks for crates, drawn once. In the gritty look they're weathered
 * grey-brown and stand upright, as the wood's grain does.
 */
function crateTexture(gritty: boolean): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = 128;
	canvas.height = 128;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	g.fillStyle = gritty ? "#8a8070" : "#b5874f";
	g.fillRect(0, 0, 128, 128);
	g.strokeStyle = gritty ? "#4a4238" : "#7a5530";
	g.lineWidth = 3;
	for (let k = 0; k <= 128; k += 32) {
		g.beginPath();
		if (gritty) {
			g.moveTo(k, 0);
			g.lineTo(k, 128);
		} else {
			g.moveTo(0, k);
			g.lineTo(128, k);
		}
		g.stroke();
	}
	if (gritty) g.strokeStyle = "#6b6153";
	g.lineWidth = 10;
	g.strokeRect(5, 5, 118, 118);
	g.beginPath();
	g.moveTo(10, 10);
	g.lineTo(118, 118);
	g.stroke();
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

/** A tiny texture of one colour (so a plain wooden thing shares the crates' shader, which reads a map). */
function plainTexture(color: string): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = 4;
	canvas.height = 4;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	g.fillStyle = color;
	g.fillRect(0, 0, 4, 4);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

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
		variation: 0.3,
		cavity: 0.55,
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

/** Painted metal, weathered (see `paintedMetal`). */
function painted(
	color: number,
	roughness: number,
	metalness: number,
	weather: [rust: number, grime: number, climbs: number, faded: number],
): THREE.MeshStandardNodeMaterial {
	const m = finished(new THREE.MeshStandardNodeMaterial({ color, roughness, metalness }), paintedMetal());
	m.userData.weather = new THREE.Vector4(...weather);
	return m;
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

/** One piece of a prop: its shape where it sits in the prop, what it's made of, and whether it casts a shadow and is inked. */
interface Piece {
	geo: THREE.BufferGeometry;
	material: THREE.Material;
	shadow: boolean;
	ink: boolean;
}

/** The materials props are made of (the look's own: see the constructor). */
interface PropMaterials {
	crate: THREE.Material;
	concrete: THREE.Material;
	metal: THREE.Material;
	light: THREE.Material;
	wood: THREE.Material;
	binGreen: THREE.Material;
	drumRed: THREE.Material;
	hazard: THREE.Material;
	hydrantRed: THREE.Material;
	lamps: THREE.Material[];
	lampHead: THREE.Material;
}

/** Where a street lamp's head is in the lamp (`h`: its half-size). */
function lampHead(h: Vec3): THREE.Vector3 {
	return new THREE.Vector3(0, h.y - 0.18, 0.82);
}

/** A shape set into a prop: moved to `at`, turned by `turn` first. */
function placed(geo: THREE.BufferGeometry, at: [number, number, number], turn?: THREE.Euler): THREE.BufferGeometry {
	if (turn) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(turn));
	geo.translate(at[0], at[1], at[2]);
	return geo;
}

/** The pieces of a prop of this kind (`h`: its half-size), each where it sits in the prop. */
function piecesOf(kind: PropKind, h: Vec3, m: PropMaterials): Piece[] {
	const out: Piece[] = [];
	// (Most pieces cast a shadow and are inked; the lit ones and the drum's bands are neither, or only cast one.)
	const add = (geo: THREE.BufferGeometry, material: THREE.Material, shadow = true, ink = true) =>
		out.push({ geo, material, shadow, ink });
	if (kind === "lamp") {
		add(new THREE.CylinderGeometry(0.06, 0.1, h.y * 2, 10), m.metal);
		add(placed(new THREE.BoxGeometry(0.06, 0.06, 0.9), [0, h.y - 0.1, 0.42]), m.metal);
		const head = lampHead(h);
		add(placed(new THREE.BoxGeometry(0.28, 0.12, 0.4), [head.x, head.y, head.z]), m.lampHead);
	} else if (kind === "barrier") {
		// The sloped profile of a concrete road barrier.
		const shape = new THREE.Shape();
		shape.moveTo(-h.z, -h.y);
		shape.lineTo(h.z, -h.y);
		shape.lineTo(h.z * 0.55, -h.y * 0.45);
		shape.lineTo(h.z * 0.32, h.y);
		shape.lineTo(-h.z * 0.32, h.y);
		shape.lineTo(-h.z * 0.55, -h.y * 0.45);
		shape.closePath();
		const geo = new THREE.ExtrudeGeometry(shape, { depth: h.x * 2, bevelEnabled: false });
		geo.translate(0, 0, -h.x);
		geo.rotateY(Math.PI / 2);
		add(geo, m.concrete);
	} else if (kind === "light") {
		// A traffic light: a post with its three lamps facing the street.
		add(new THREE.CylinderGeometry(0.07, 0.11, h.y * 2, 10), m.metal);
		add(placed(new THREE.BoxGeometry(0.34, 0.95, 0.26), [0, h.y - 0.5, 0.2]), m.metal);
		for (const [k, lamp] of m.lamps.entries())
			add(placed(new THREE.SphereGeometry(0.09, 10, 8), [0, h.y - 0.22 - k * 0.28, 0.34]), lamp, false, false);
	} else if (kind === "bin") {
		// (A shade short of the rim's top, so the two tops don't fight.)
		add(placed(new THREE.CylinderGeometry(h.x, h.x * 0.85, h.y * 2 - 0.02, 12), [0, -0.01, 0]), m.binGreen);
		add(placed(new THREE.CylinderGeometry(h.x * 1.08, h.x * 1.08, 0.08, 12), [0, h.y - 0.04, 0]), m.metal);
	} else if (kind === "barrel") {
		add(new THREE.CylinderGeometry(h.x, h.x, h.y * 2, 14), m.drumRed);
		for (const y of [-0.5, 0.5])
			add(placed(new THREE.CylinderGeometry(h.x * 1.04, h.x * 1.04, 0.1, 14), [0, y * h.y, 0]), m.hazard, true, false);
	} else if (kind === "hydrant") {
		add(placed(new THREE.CylinderGeometry(0.13, 0.17, h.y * 1.6, 10), [0, -h.y * 0.2, 0]), m.hydrantRed);
		add(placed(new THREE.SphereGeometry(0.15, 10, 8), [0, h.y * 0.62, 0]), m.hydrantRed);
		add(
			placed(new THREE.CylinderGeometry(0.06, 0.06, 0.42, 8), [0, h.y * 0.15, 0], new THREE.Euler(0, 0, Math.PI / 2)),
			m.metal,
		);
	} else if (kind === "pump") {
		// A petrol pump: a red cabinet on a concrete plinth, a lit display on each face, a band of hazard
		// yellow, a hose holstered on each side, and a cap on top. (In the materials the street has already.)
		const plinth = 0.14;
		add(placed(new THREE.BoxGeometry(h.x * 2, plinth, h.z * 2), [0, -h.y + plinth / 2, 0]), m.concrete);
		const body = h.y * 2 - plinth - 0.16;
		add(placed(new THREE.BoxGeometry(h.x * 1.8, body, h.z * 1.7), [0, -h.y + plinth + body / 2, 0]), m.drumRed);
		add(placed(new THREE.BoxGeometry(h.x * 1.84, 0.12, h.z * 1.74), [0, -h.y + plinth + body * 0.32, 0]), m.hazard);
		add(placed(new THREE.BoxGeometry(h.x * 2, 0.16, h.z * 2), [0, h.y - 0.08, 0]), m.metal);
		for (const side of [-1, 1]) {
			const screen = new THREE.BoxGeometry(h.x * 1.1, 0.3, 0.02);
			add(placed(screen, [0, h.y * 0.42, side * (h.z * 0.85 + 0.01)]), m.light, false, false);
			// The nozzle in its holster, and the hose hanging from it in a loop.
			add(placed(new THREE.BoxGeometry(0.06, 0.2, 0.08), [side * h.x * 0.92, h.y * 0.1, 0]), m.metal);
			const hose = new THREE.TorusGeometry(0.2, 0.025, 6, 14, Math.PI);
			add(placed(hose, [side * h.x * 0.92, -h.y * 0.12, 0], new THREE.Euler(0, Math.PI / 2, Math.PI)), m.metal);
		}
	} else if (kind === "bench") {
		add(placed(new THREE.BoxGeometry(h.x * 2, 0.08, h.z * 1.7), [0, 0.02, 0]), m.wood);
		add(placed(new THREE.BoxGeometry(h.x * 2, 0.36, 0.07), [0, h.y - 0.2, -h.z + 0.04]), m.wood);
		for (const x of [-0.7, 0.7])
			add(placed(new THREE.BoxGeometry(0.08, h.y, h.z * 1.6), [x * h.x, -h.y / 2, 0]), m.metal);
	} else {
		add(new THREE.BoxGeometry(h.x * 2, h.y * 2, h.z * 2), m.crate);
	}
	return out;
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
		const key = `${ids.get(p.material)}:${p.shadow}:${p.ink}`;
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
		let crate: THREE.Material = new THREE.MeshStandardMaterial({ map: crateTexture(false), roughness: 0.85 });
		let concrete: THREE.Material = new THREE.MeshStandardMaterial({ color: 0xb9b5ac, roughness: 0.95 });
		let metal: THREE.Material = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.5, metalness: 0.6 });
		// (Both sides, as a car's paint: a tyre cut through is solid rubber.)
		const tyre = cutaway(
			new THREE.MeshStandardNodeMaterial({
				color: 0x18181a,
				roughness: 0.9,
				side: THREE.DoubleSide,
				shadowSide: THREE.BackSide,
			}),
		);
		const light = new THREE.MeshStandardMaterial({ color: 0xfff4c2, emissive: 0xffe9a0, emissiveIntensity: 1.2 });
		let wood: THREE.Material = new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.8 });
		let binGreen: THREE.Material = new THREE.MeshStandardMaterial({ color: 0x2f5d43, roughness: 0.6, metalness: 0.3 });
		let drumRed: THREE.Material = new THREE.MeshStandardMaterial({ color: 0xc23a2b, roughness: 0.5, metalness: 0.4 });
		let hazard: THREE.Material = new THREE.MeshStandardMaterial({ color: 0xf2c21a, roughness: 0.6 });
		let hydrantRed: THREE.Material = new THREE.MeshStandardMaterial({
			color: 0xd0342c,
			roughness: 0.5,
			metalness: 0.3,
		});
		let lamps = [0xff3b30, 0xffb02e, 0x34c759].map(
			(c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.9 }),
		);
		const water = new THREE.MeshBasicMaterial({
			color: gritty ? 0x93a6ad : 0xcfeaff,
			transparent: true,
			opacity: gritty ? 0.45 : 0.6,
			depthWrite: false,
			side: THREE.DoubleSide,
		});
		if (gritty) {
			// Worn by the street: weathered wood, cast concrete, rubber, and painted metal going to rust.
			// (Each finish's nodes are shared, so every painted thing is one shader, and every wooden one another.)
			crate = finished(new THREE.MeshStandardNodeMaterial({ map: crateTexture(true) }), weatheredWood());
			wood = finished(new THREE.MeshStandardNodeMaterial({ map: plainTexture("#6e6356") }), weatheredWood());
			concrete = new THREE.MeshStandardNodeMaterial({ color: muted(0xb9b5ac, 1.2), metalness: 0 });
			applySurface(concrete as THREE.MeshStandardNodeMaterial, "concrete", {
				mapping: "object",
				tile: 1.6,
				roughness: [0.78, 1],
				variation: 0.4,
				cavity: 0.55,
			});
			applySurface(tyre, "rubber", { mapping: "local", tile: 0.5, roughness: [0.72, 0.95], variation: 0.25 });
			tyre.color.setHex(0x161616);
			metal = painted(0x2b2e31, 0.65, 0.25, [0.22, 0.6, 0.7, 0.15]);
			binGreen = painted(0x3d5444, 0.62, 0.15, [0.12, 0.95, 0.6, 0.3]);
			drumRed = painted(0x7e3326, 0.55, 0.2, [0.45, 0.75, 0.45, 0.4]);
			hazard = painted(0x6f5f33, 0.65, 0.1, [0.3, 0.85, 0.45, 0.4]);
			hydrantRed = painted(0x83302a, 0.5, 0.2, [0.35, 0.85, 0.35, 0.3]);
			// The signals still glow into the bloom, the red the dimmest.
			lamps = [
				[0xd8382c, 0.6],
				[0xe0a032, 0.75],
				[0x3fae5e, 0.75],
			].map(([c, k]) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: k }));
		}
		const materials: PropMaterials = {
			crate,
			concrete,
			metal,
			light,
			wood,
			binGreen,
			drumRed,
			hazard,
			hydrantRed,
			lamps,
			lampHead: this.lampHead,
		};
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
		const taken = new Map<PropKind, number>();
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
				const car = new CarModel(def.color ?? 0x999999, h, tyre, def.kind === "van");
				car.attachLoose(this.group);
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
				const pool = new THREE.Mesh(new THREE.CircleGeometry(1.9, 24), water);
				pool.rotation.x = -Math.PI / 2;
				pool.position.y = 0.02;
				jet.add(column, spray, pool);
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
	 * spray, and the other halves of cars cut in two. For warming up.
	 */
	showExtras(on: boolean): void {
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
		this.time = 0;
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
