import {
	abs,
	float,
	floor,
	fract,
	mix,
	normalWorldGeometry,
	positionWorld,
	sin,
	step,
	uniform,
	vec2,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import type { WallDents } from "../anim/wallDents";
import {
	type BuildingUse,
	type ChunkDef,
	type ChunkKind,
	type CityDef,
	SMASH,
	type StructureDef,
} from "../content/city";
import { type Destruction, FITTED, GONE, INTACT, LOOSE } from "../sim/destruction";
import type { Rect } from "../sim/masonry";
import type { Vec3 } from "../sim/vec";
import type { Debris } from "./debris";
import { FLOORS, facade, indoor, PLASTER, paletteOf, SLAB } from "./facade";
import { fractured } from "./fracture";
import { FITTING_TINTS, type FittingPart, fittingTint, furnitureParts, TINTED } from "./furniture";
import { flatGround, surrounds } from "./ground";
import { look } from "./look";
import { plainBeyond, plainSkyline } from "./plain";
import { Dress, rubbleMaterial, type Stuff } from "./rubble";
import { TerrainView } from "./terrainView";
import { WALL_RECESS, WallView } from "./wallView";

/**
 * How much darker a broken piece is than its face, and how far toward the
 * grey of its dust (worn: dusty, so dark brick still reads as rubble in the
 * shade). (The look is chosen after this is loaded: asked for when it's built.)
 */
const broken = () => (look().shading === "pbr" ? { darker: 0.75, dust: 0.32 } : { darker: 0.78, dust: 0 });
const DUST = new THREE.Color(0x8d887d);

/** What a building's walls are, broken open (see `rubble.ts`), by its palette; and what they shed as grit and chips. */
const WALL_STUFF: Record<StructureDef["palette"], Stuff> = {
	brick: "brick",
	concrete: "concrete",
	stucco: "render",
	glass: "glass",
};
const WALL_BITS: Record<StructureDef["palette"], Stuff> = {
	brick: "clay",
	concrete: "concrete",
	stucco: "render",
	glass: "glass",
};
/** What's laid on a building's floors, by what it's for: boards, carpet, tiles, bare concrete. */
const FINISH: Record<BuildingUse, Stuff> = { home: "wood", office: "cloth", shop: "tiles", store: "screed" };
/** A glass front's panes, broken (gritty, comic). */
const GLASS = [0x5f7779, 0x9fd0e0] as const;

/**
 * What a chunk is made of, broken open: the stuff of most of it, and of its
 * face (the first of its pieces: the boards or tiles on a floor, the frame of
 * a glass front); and how thick each is beside the chunk (a floor's finish is
 * a thin layer on its screed; glass comes down as panes).
 */
function madeOf(def: ChunkDef, structure: StructureDef): { stuff: Stuff; skin: Stuff; thin: [number, number] } {
	if (def.kind === "floor") return { stuff: "screed", skin: FINISH[structure.use], thin: [0.3, 1] };
	if (def.kind === "partition") return { stuff: "render", skin: "render", thin: [1, 1] };
	if (def.kind === "column" || def.kind === "roof" || def.kind === "trim") {
		return { stuff: "concrete", skin: "concrete", thin: [1, 1] };
	}
	if (structure.palette === "glass") return { stuff: "glass", skin: "metal", thin: [0.6, 0.15] };
	const wall = WALL_STUFF[structure.palette];
	return { stuff: wall, skin: wall, thin: [1, 1] };
}

/** Roof and trim chunks are told apart a little, like slabs. (Walls aren't: their look runs across the chunks.) */
const RAND_SHADE = [0.96, 1, 1.03, 0.98, 1.01];

/** One chunk of a building, as drawn. */
interface Slot {
	/** Which mesh draws it whole, and which instance in it. */
	mesh: THREE.InstancedMesh;
	index: number;
	chunk: number;
	/** Its colour whole (an instance colour: windows are white, tinted by their material), and as a broken piece. */
	color: THREE.Color;
	broken: THREE.Color;
	/** What it is broken open (see `madeOf`): most of it, its face (the first piece) and that face's colour, and how thick each. */
	stuff: Stuff;
	skin: Stuff;
	skinColor: THREE.Color;
	thin: [number, number];
	/** 0 while untouched; once something next to it has broken away, a number its cracks are drawn from. */
	scar: number;
	/** It has lost what held it up and is about to come down: it hangs a little out of true. */
	sag: boolean;
	/** A floor, a roof: it sags downward. */
	flat: boolean;
	/** Laid in brick (see `BRICK`): it isn't cracked out of true by a break beside it, it loses bricks. */
	laid: boolean;
	/** With bricks out of it: what's left, as last drawn (null: all of it), and the spare instances of its mesh drawing that. */
	rects: readonly Rect[] | null;
	spares: number[];
	/** Part of a window that has been seen to break (its glass thrown). */
	glassGone: boolean;
}

/** Spare instances of a mesh, after its own: free ones, how far up they've been used, and where they start. */
interface Spares {
	free: number[];
	top: number;
	base: number;
}

/** A piece of furniture or a door, as drawn. */
interface Fitting {
	/** The boxes it is made of, and the first of them among the furniture's boxes once it's drawn (-1 until its building is opened). */
	parts: readonly FittingPart[];
	index: number;
	/** The building it's in (an index into `buildings`), and its own colour. */
	home: number;
	tint: number;
	/** A street door: seen from outside, so drawn whether the building has been opened or not. */
	street: boolean;
	chunk: number;
	def: ChunkDef;
	/** It stands on the ground (so it goes down with a crater dug under it). */
	grounded: boolean;
	/** How it was last drawn: in its place, knocked loose, or not at all. */
	shown: number;
}

interface BuildingMeshes {
	structure: StructureDef;
	solid: THREE.InstancedMesh;
	windows: THREE.InstancedMesh;
	/** For each chunk of the building: which mesh, and which instance in it. */
	slots: Slot[];
	box: THREE.Box3;
	/** How far each chunk is cut away so a fighter behind it can be seen: 0 (whole) to 1 (gone). */
	cut: Float32Array;
	/** Some chunk is cut away (so there's easing back to do). */
	cutting: boolean;
	/** Its furniture, and whether what is inside it is drawn yet (see `CityView.open`). */
	fittings: Fitting[];
	open: boolean;
	/** How many of `solid`'s instances are its shell (they come first), and how many there are with its floors and inner walls. */
	shell: number;
	all: number;
	/** Spare instances of `solid` and of `windows` after their own, for what's left of walls with bricks out of them. */
	spares: { solid: Spares; windows: Spares };
}

/** Spare instances a building keeps for each of its walls laid in brick (what's left of one is a few boxes). */
const SPARES_EACH = 4;

/** A chunk that breaks loose is drawn in this many pieces, which come apart as it tumbles. */
const FRAGMENTS = 3;
/** How many shapes of broken piece there are (each piece of a chunk is a different one, and keeps it: see `fractured`). */
const SHAPES = 8;
/** And one more mesh: whole blocks, for chunks coming down together as a section of wall or slab of floor. */
const WHOLE = SHAPES;
/** How far the pieces of a chunk have drifted apart once they've settled, as a share of how far each is from its middle. */
const DRIFT = 0.4;
/** Chunks with their middles this close to one that broke away are left cracked and blackened (metres). */
const SCAR_REACH = 1.5;

/** A steady pseudo-random number in 0..1. */
function steady(n: number): number {
	let h = Math.imul(n | 0, 374761393);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

/**
 * Where along a line (from a point, by a step: 0 at the point, 1 at the end
 * of the step) it enters a box, or 1 if it doesn't before the end. Starting
 * inside the box counts as entering at 0 only if `inside` says so.
 */
function enters(
	from: Readonly<Vec3>,
	dx: number,
	dy: number,
	dz: number,
	cx: number,
	cy: number,
	cz: number,
	hx: number,
	hy: number,
	hz: number,
	inside: boolean,
): number {
	let t0 = Number.NEGATIVE_INFINITY;
	let t1 = Number.POSITIVE_INFINITY;
	const axes = [
		[from.x - cx, dx, hx],
		[from.y - cy, dy, hy],
		[from.z - cz, dz, hz],
	] as const;
	for (const [p, d, h] of axes) {
		if (Math.abs(d) < 1e-9) {
			if (Math.abs(p) > h) return 1;
			continue;
		}
		const u = (-h - p) / d;
		const v = (h - p) / d;
		t0 = Math.max(t0, Math.min(u, v));
		t1 = Math.min(t1, Math.max(u, v));
	}
	if (t1 < t0 || t1 <= 0 || t0 >= 1) return 1;
	return t0 <= 0 ? (inside ? 0 : 1) : t0;
}

/** The skyline's windows (the gritty look): a grid on every face of its towers, and the share of them lit. */
const SKYLINE = { cell: [1.5, 3.2] as const, lit: 0.06, glow: 0.55, warm: 0x7a5e40, cold: 0x50626a };

/** Chunks this close to the line from the camera to a fighter are cut away (metres). */
const CUT_RADIUS = 2.3;
/** How fast a chunk shrinks away or comes back (1/s). */
const CUT_RATE = 12;

/**
 * The city's look: ground, barriers, a skyline beyond, and buildings drawn
 * as instanced chunks that follow the simulation as they break loose.
 */
export class CityView {
	readonly group = new THREE.Group();
	private readonly buildings: BuildingMeshes[] = [];
	private readonly m = new THREE.Matrix4();
	private readonly p = new THREE.Vector3();
	private readonly q = new THREE.Quaternion();
	private readonly qb = new THREE.Quaternion();
	private readonly s = new THREE.Vector3();
	private readonly ray = new THREE.Ray();
	private readonly hidden = new THREE.Matrix4().makeScale(0, 0, 0);
	private readonly part = new THREE.Matrix4();
	private readonly e = new THREE.Euler();
	private readonly tint = new THREE.Color();
	private readonly o = new THREE.Vector3();
	private readonly pf = new THREE.Vector3();
	private readonly qf = new THREE.Quaternion();
	/** Chunks that have broken loose are drawn as rubble: one mesh for each shape of broken piece. */
	private readonly rubble: THREE.InstancedMesh[] = [];
	/**
	 * Told when a window in brickwork breaks: the middle of one of its chunks,
	 * which way its wall runs, and the middle of its building (glass goes out
	 * of the wall, away from it). For throwing its glass.
	 */
	onGlass: ((at: Readonly<Vec3>, alongX: boolean, building: Readonly<{ x: number; z: number }>) => void) | null = null;
	/**
	 * Told when a chunk goes to dust (see SMASH.rubble): where, and how big it was. Straight out of its
	 * wall, or as the section it came down in lands. For the grit and chips of it.
	 */
	onDust: ((at: Readonly<Vec3>, half: Readonly<Vec3>) => void) | null = null;
	/**
	 * Where the bits off what breaks are thrown. Given it, the city throws its own, each in what it's made of
	 * (a chunk gone to dust, a window's glass, furniture knocked loose), and `onDust` and `onGlass` aren't told.
	 */
	debris: Debris | null = null;
	/** What each instance of the rubble's meshes, the loose bricks and the furniture is made of, and its colour (see `rubble.ts`). */
	private readonly rubbleDress: Dress[] = [];
	private readonly brickDress: Dress | null = null;
	private readonly furnitureDress: Dress;
	/** Chunks drawn last frame as part of a section on its way down (one gone the next has gone to dust as it landed). */
	private falling = new Uint8Array(0);
	private readonly dustAt = { x: 0, y: 0, z: 0 };
	/** Which way bits go, and their colour (see `dust`, `glass`, `splinter`). */
	private readonly spray = new THREE.Vector3();
	private readonly bits = new THREE.Color();
	/** A rubble piece's own shade. */
	private readonly shade = new THREE.Color();
	/** Loose bricks (none, without brickwork), each its own colour; and how many were drawn last frame. */
	private readonly bricks: THREE.InstancedMesh | null = null;
	private bricksDrawn = 0;
	/** What's in the rooms: one mesh for each kind of fitting, across the whole city. */
	private readonly fittings: Fitting[] = [];
	/** Every box of every piece of furniture: one mesh of them (see `furnitureParts`). */
	private readonly furniture: THREE.InstancedMesh;
	private readonly turned = new THREE.Quaternion();
	/** The buildings' and the ground's last changes this view has caught up with. */
	private seen = -1;
	private dug = -1;
	/** Each chunk: still part of its building when last looked at (1), or not (0). */
	private whole = new Uint8Array(0);
	/** Seconds this view has been drawn for, and when each chunk broke loose by that clock. */
	private clock = 0;
	private brokeAt = new Float32Array(0);
	/** How many loose chunks of each shape there are this frame, and were drawn last frame. */
	private readonly loose = new Array<number>(SHAPES + 1).fill(0);
	private readonly looseDrawn = new Array<number>(SHAPES + 1).fill(0);

	/** The ground, where it can be dug into craters. */
	readonly ground: TerrainView | null = null;
	readonly wallView: WallView | null = null;

	constructor(
		private readonly city: CityDef,
		private destruction: Destruction,
		private readonly terrain: Terrain | null = null,
		private readonly walls: WallDents | null = null,
	) {
		this.group.name = "city";
		if (walls) {
			this.wallView = new WallView(walls);
			this.group.add(this.wallView.group);
		}
		if (terrain) {
			this.ground = new TerrainView(terrain, city);
			this.group.add(this.ground.group);
		}
		this.buildGround(city);
		this.buildSkyline(city);
		const unit = new THREE.BoxGeometry(1, 1, 1);
		// Furniture first: one mesh of plain boxes for all of it, in the rubble's material (so, its shader program),
		// each box what it's made of: wood, cloth, steel.
		const rubbleMat = rubbleMaterial();
		let boxes = 0;
		for (const structure of city.structures) {
			for (const c of structure.chunks) if (c.fitting) boxes += furnitureParts(c.fitting).length;
		}
		// (One more than there are: the first is never anything, so the mesh is always drawn, whatever is shut.)
		this.furniture = new THREE.InstancedMesh(unit.toNonIndexed(), rubbleMat, boxes + 1);
		this.furnitureDress = new Dress(this.furniture);
		for (let i = 0; i <= boxes; i++) this.furniture.setMatrixAt(i, this.hidden);
		this.furniture.count = 1;
		// (Indoors, under a roof: they take shadow but needn't cast it.)
		this.furniture.receiveShadow = true;
		this.furniture.frustumCulled = false;
		this.group.add(this.furniture);
		let first = 0;
		const { darker, dust } = broken();
		const glassy = GLASS[look().shading === "pbr" ? 0 : 1];
		const roofsPainted = look().shading === "pbr";
		for (const structure of city.structures) {
			const colors = paletteOf(structure.palette);
			const look = facade(structure);
			const kinds = structure.chunks.map((c) => c.kind);
			const nWindows = kinds.filter((k) => k === "window").length;
			const nFittings = kinds.filter((k) => k === "fitting").length;
			// (Walls laid in brick keep spares: see `SPARES_EACH`.)
			const laid = (kind: ChunkKind) =>
				structure.chunks.filter((c, k) => c.kind === kind && destruction.masonry?.laid(first + k)).length;
			const solid = new THREE.InstancedMesh(
				unit,
				look.solid,
				kinds.length - nWindows - nFittings + laid("wall") * SPARES_EACH,
			);
			const windows = new THREE.InstancedMesh(unit, look.windows, Math.max(1, nWindows + laid("window") * SPARES_EACH));
			windows.count = nWindows;
			for (const mesh of [solid, windows]) {
				mesh.castShadow = true;
				mesh.receiveShadow = true;
				mesh.frustumCulled = false;
				this.group.add(mesh);
			}
			const slots: BuildingMeshes["slots"] = [];
			const fittings: Fitting[] = [];
			// (The shell first, then what's inside it: so a building that is shut draws only the first of them.)
			// (A canopy's posts stand outside, in the open: they're its shell.)
			const indoors = (k: ChunkKind) =>
				structure.inside !== null && (k === "floor" || k === "partition" || k === "column");
			const nIndoors = kinds.filter(indoors).length;
			const shell = kinds.length - nWindows - nFittings - nIndoors;
			let ii = shell;
			let si = 0;
			let wi = 0;
			for (const [k, def] of structure.chunks.entries()) {
				if (def.fitting) {
					const fitting: Fitting = {
						parts: furnitureParts(def.fitting),
						index: -1,
						home: this.buildings.length,
						tint: TINTED[def.fitting] ? fittingTint(def.tint ?? 0) : 0xffffff,
						street: def.fitting === "door" && def.tint === FITTING_TINTS.length - 1,
						chunk: first + k,
						def,
						grounded: def.center.y - def.half.y < 0.2,
						shown: 0,
					};
					this.fittings.push(fitting);
					fittings.push(fitting);
					continue;
				}
				const isWindow = def.kind === "window";
				const mesh = isWindow ? windows : solid;
				const index = isWindow ? wi++ : indoors(def.kind) ? ii++ : si++;
				const base = def.kind === "roof" ? colors.roof : def.kind === "trim" ? colors.trim : colors.wall;
				const shade = RAND_SHADE[k % RAND_SHADE.length] as number;
				// (A wall's or a window's look comes from its material, and its instance colour only ever darkens
				// it; the roof and its trim are plain, in a colour of their own: but for the gritty look's, which
				// its material paints too.)
				const plain = (def.kind === "roof" || def.kind === "trim") && !roofsPainted;
				const color = plain ? new THREE.Color(base).multiplyScalar(shade) : new THREE.Color(1, 1, 1);
				// Broken open, a piece shows what it's made of: a little darker and duller than its face.
				// (Indoors: the boards of a floor, the plaster of a wall between rooms, the concrete of a column.)
				const made =
					def.kind === "floor"
						? FLOORS[structure.use].a
						: def.kind === "partition"
							? indoor(PLASTER[0])
							: def.kind === "column"
								? indoor(SLAB)
								: isWindow
									? colors.wall
									: base;
				const what = madeOf(def, structure);
				// (Glass isn't dusty: it's what catches the light among the rubble.)
				const broken =
					what.stuff === "glass"
						? new THREE.Color(glassy).multiplyScalar(shade)
						: new THREE.Color(made).lerp(DUST, dust).multiplyScalar(darker * shade);
				// (Its face: a floor's boards or tiles, a glass front's frame.)
				const skinColor =
					def.kind === "floor"
						? new THREE.Color(FLOORS[structure.use].a).lerp(DUST, dust * 0.5).multiplyScalar(darker * shade)
						: what.skin === "metal"
							? new THREE.Color(colors.trim).multiplyScalar(darker * shade)
							: broken;
				const flat = def.kind === "floor" || def.kind === "roof";
				const slot: Slot = {
					mesh,
					index,
					chunk: first + k,
					color,
					broken,
					stuff: what.stuff,
					skin: what.skin,
					skinColor,
					thin: what.thin,
					scar: 0,
					sag: false,
					flat,
					laid: destruction.masonry?.laid(first + k) ?? false,
					rects: null,
					spares: [],
					glassGone: false,
				};
				slots.push(slot);
				this.place(slot, def, 0);
				mesh.setColorAt(index, color);
			}
			solid.instanceMatrix.needsUpdate = true;
			windows.instanceMatrix.needsUpdate = true;
			for (const mesh of [solid, windows]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
			const box = new THREE.Box3(
				new THREE.Vector3(structure.center.x - structure.size.x / 2, 0, structure.center.z - structure.size.z / 2),
				new THREE.Vector3(
					structure.center.x + structure.size.x / 2,
					structure.height,
					structure.center.z + structure.size.z / 2,
				),
			);
			this.buildings.push({
				structure,
				solid,
				windows,
				slots,
				box,
				cut: new Float32Array(slots.length),
				cutting: false,
				fittings,
				open: false,
				shell,
				all: shell + nIndoors,
				spares: {
					solid: { free: [], top: shell + nIndoors, base: shell + nIndoors },
					windows: { free: [], top: nWindows, base: nWindows },
				},
			});
			first += structure.chunks.length;
		}
		this.shut();
		this.whole = new Uint8Array(first).fill(1);
		this.falling = new Uint8Array(first);
		this.brokeAt = new Float32Array(first);
		// Rubble: the pieces of every loose chunk, whichever building it fell from, in a few shapes.
		// (No two pieces of a chunk are the same shape, so no shape is ever needed more often than there are loose chunks.)
		for (let shape = 0; shape <= SHAPES; shape++) {
			const geometry = shape === WHOLE ? unit.toNonIndexed() : fractured(shape + 1);
			// (Whole blocks: a wall with bricks out of it falls as a few.)
			const room = Math.min(first, SMASH.maxLoose) + 1;
			const mesh = new THREE.InstancedMesh(geometry, rubbleMat, shape === WHOLE ? room * 3 : room);
			this.rubbleDress.push(new Dress(mesh));
			for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, this.hidden);
			// (Always at least one drawn, of no size, so its shader is ready before anything breaks.)
			mesh.count = 1;
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			mesh.frustumCulled = false;
			this.rubble.push(mesh);
			this.group.add(mesh);
		}
		// Loose bricks: plain boxes in the rubble's material (so its shader program), each a shade of the wall's brick,
		// fired clay with crusts of mortar on it.
		if (destruction.brickCount > 0) {
			const bricks = new THREE.InstancedMesh(unit.toNonIndexed(), rubbleMat, destruction.brickCount + 1);
			this.brickDress = new Dress(bricks);
			const brick = paletteOf("brick").wall;
			for (let k = 0; k <= destruction.brickCount; k++) {
				bricks.setMatrixAt(k, this.hidden);
				const roll = steady(k * 29 + 7);
				const shade = roll < 0.1 ? 0.72 : roll > 0.92 ? 1.18 : 0.88 + 0.22 * steady(k * 13 + 1);
				this.brickDress.paint(k, this.tint.setHex(brick).multiplyScalar(shade));
			}
			bricks.count = 1;
			bricks.castShadow = true;
			bricks.receiveShadow = true;
			bricks.frustumCulled = false;
			bricks.name = "bricks";
			this.bricks = bricks;
			this.group.add(bricks);
		}
		// (Spare instances are nothing until they're needed.)
		for (const b of this.buildings) {
			for (let k = b.all; k < b.solid.instanceMatrix.count; k++) b.solid.setMatrixAt(k, this.hidden);
			for (let k = b.spares.windows.base; k < b.windows.instanceMatrix.count; k++)
				b.windows.setMatrixAt(k, this.hidden);
		}
	}

	/**
	 * A wall laid in brick is drawn as what's left of it: its own instance
	 * hidden, and a spare instance for each box of what's left (painted like
	 * the rest of the wall, by where it is, so its bricks are the ones that
	 * were there). Cut away for the side-on camera like any chunk.
	 */
	private placeLaid(b: BuildingMeshes, slot: Slot, cut: number): void {
		const rects = slot.rects as readonly Rect[];
		const mesh = slot.mesh;
		const sp = this.sparesOf(b, slot);
		mesh.setMatrixAt(slot.index, this.hidden);
		while (slot.spares.length < rects.length) {
			const k = sp.free.pop() ?? (sp.top < mesh.instanceMatrix.count ? sp.top++ : -1);
			if (k < 0) break;
			slot.spares.push(k);
			mesh.setColorAt(k, slot.color);
		}
		while (slot.spares.length > rects.length) {
			const k = slot.spares.pop() as number;
			mesh.setMatrixAt(k, this.hidden);
			sp.free.push(k);
		}
		const size = 1 - cut;
		for (const [n, k] of slot.spares.entries()) {
			const r = rects[n] as Rect;
			this.m.compose(
				this.p.set(r.center.x, r.center.y, r.center.z),
				this.q.identity(),
				this.s.set(r.half.x * 2 * size, r.half.y * 2 * size, r.half.z * 2 * size),
			);
			mesh.setMatrixAt(k, this.m);
		}
		if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		mesh.instanceMatrix.needsUpdate = true;
		if (mesh === b.windows) b.windows.count = b.spares.windows.top;
		else if (b.open) b.solid.count = Math.max(b.all, b.spares.solid.top);
	}

	/** The spare instances of the mesh a chunk is drawn in. */
	private sparesOf(b: BuildingMeshes, slot: Slot): Spares {
		return slot.mesh === b.windows ? b.spares.windows : b.spares.solid;
	}

	/** A wall laid in brick that's gone altogether, or whole again (a new fight): its spare instances go back. */
	private releaseLaid(b: BuildingMeshes, slot: Slot): void {
		const sp = this.sparesOf(b, slot);
		for (const k of slot.spares) {
			slot.mesh.setMatrixAt(k, this.hidden);
			sp.free.push(k);
		}
		slot.spares.length = 0;
		slot.rects = null;
		slot.mesh.instanceMatrix.needsUpdate = true;
	}

	/** Walls laid in brick that have lost bricks since they were last drawn: drawn as what's left of them. */
	private relay(b: BuildingMeshes): void {
		const d = this.destruction;
		for (const [k, slot] of b.slots.entries()) {
			if (!slot.laid) continue;
			if (!slot.glassGone && d.masonry?.paneBroken(slot.chunk)) {
				// A window broken: its glass thrown, out of the wall the way the wall looks.
				slot.glassGone = true;
				const def = d.def(slot.chunk);
				this.glass(def, b.structure.center);
			}
			const rects = d.state(slot.chunk) === INTACT ? d.parts(slot.chunk) : null;
			if (rects === slot.rects) continue;
			if (!rects) {
				this.releaseLaid(b, slot);
				continue;
			}
			slot.rects = rects;
			this.open(b);
			this.placeLaid(b, slot, b.cut[k] as number);
		}
	}

	/** Loose bricks follow the simulation (between its last two ticks), lying in a crater if that's where they fell. */
	private layBricks(alpha: number): void {
		const mesh = this.bricks;
		if (!mesh) return;
		const d = this.destruction;
		let n = 0;
		for (let k = 0; k < d.brickCount; k++) {
			const i = d.brickFirst + k;
			if (d.state(i) !== LOOSE) continue;
			const o = i * 7;
			const now = d.now;
			const was = d.before;
			const lerp = (j: number) => (was[o + j] as number) + ((now[o + j] as number) - (was[o + j] as number)) * alpha;
			this.p.set(lerp(0), lerp(1), lerp(2));
			const h = d.def(i).half;
			if (this.terrain) this.p.y += this.terrain.settle(this.p.x, this.p.z, this.p.y - h.y);
			this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
			this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
			this.q.slerp(this.qb, alpha);
			this.m.compose(this.p, this.q, this.s.set(h.x * 2, h.y * 2, h.z * 2));
			// (Each slot keeps its colour: a brick is the same brick wherever it lies.)
			mesh.setMatrixAt(k, this.m);
			this.brickDress?.set(k, "clay", h.x * 2, h.y * 2, h.z * 2);
			n = k + 1;
		}
		for (let k = 0; k < Math.max(n, this.bricksDrawn); k++) {
			if (d.state(d.brickFirst + k) !== LOOSE) mesh.setMatrixAt(k, this.hidden);
		}
		if (n === 0 && this.bricksDrawn === 0) return;
		this.bricksDrawn = n;
		mesh.count = Math.max(1, n);
		mesh.instanceMatrix.needsUpdate = true;
	}

	/**
	 * Put a chunk in its place in its building, cut away for the camera by
	 * `cut` (0: whole, 1: gone). One left cracked by a break beside it sits a
	 * little shrunk and askew, so the edge of a hole is ragged and split.
	 */
	private place(slot: Slot, def: { center: Vec3; half: Vec3 }, cut: number): void {
		let size = 1 - cut;
		let drop = 0;
		this.q.identity();
		if (slot.scar > 0) {
			const r = (n: number) => steady(slot.scar * 13 + n) - 0.5;
			size *= 0.93 + 0.06 * r(0);
			// (With nothing under it any more, it hangs further out of true; a floor sags.)
			const lean = slot.sag ? 0.2 : 0.1;
			this.q.setFromEuler(this.e.set(r(1) * lean, r(2) * (slot.flat ? 0.03 : lean), r(3) * lean));
			if (slot.sag) drop = slot.flat ? 0.07 + 0.08 * (r(4) + 0.5) : 0.03;
		}
		this.m.compose(
			this.p.set(def.center.x, def.center.y - drop, def.center.z),
			this.q,
			this.s.set(def.half.x * 2 * size, def.half.y * 2 * size, def.half.z * 2 * size),
		);
		slot.mesh.setMatrixAt(slot.index, this.m);
	}

	/** A chunk has just broken away: the ones still standing next to it are left cracked and blackened. */
	private scarRound(b: BuildingMeshes, gone: Slot): void {
		const d = this.destruction;
		const from = d.def(gone.chunk).center;
		for (const [k, slot] of b.slots.entries()) {
			// (Brickwork shows its break brick by brick: it isn't knocked out of true.)
			if (slot.scar > 0 || slot.laid || d.state(slot.chunk) !== INTACT) continue;
			const def = d.def(slot.chunk);
			const c = def.center;
			if (Math.hypot(c.x - from.x, c.y - from.y, c.z - from.z) > SCAR_REACH) continue;
			slot.scar = slot.chunk + 1;
			this.place(slot, def, b.cut[k] as number);
			slot.mesh.setColorAt(slot.index, this.tint.copy(slot.color).multiplyScalar(0.55 + 0.25 * steady(slot.scar)));
			if (slot.mesh.instanceColor) slot.mesh.instanceColor.needsUpdate = true;
			slot.mesh.instanceMatrix.needsUpdate = true;
		}
	}

	/**
	 * A chunk that has lost its support and hasn't yet come down is drawn
	 * cracked and hanging out of true: the wall over a hole leans, the floor
	 * with its walls gone sags, for the moment before it goes.
	 */
	private hang(b: BuildingMeshes): void {
		const d = this.destruction;
		let changed = false;
		for (const [k, slot] of b.slots.entries()) {
			if (slot.sag || d.state(slot.chunk) !== INTACT || !d.failing(slot.chunk)) continue;
			slot.sag = true;
			if (slot.scar === 0) slot.scar = slot.chunk + 1;
			if (slot.rects) this.placeLaid(b, slot, b.cut[k] as number);
			else this.place(slot, d.def(slot.chunk), b.cut[k] as number);
			slot.mesh.setColorAt(slot.index, this.tint.copy(slot.color).multiplyScalar(0.6 + 0.2 * steady(slot.scar)));
			changed = true;
		}
		if (!changed) return;
		for (const mesh of [b.solid, b.windows]) {
			mesh.instanceMatrix.needsUpdate = true;
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		}
	}

	/**
	 * Every building shut: only its shell is drawn, and of all the furniture
	 * only the street doors. What is in a building can't be seen until it is
	 * opened, so it isn't drawn until then: `open` gives each piece of
	 * furniture its place in its mesh, and draws the floors and inner walls.
	 * (Nothing is made for it. The meshes are there, and drawn, from the start.)
	 */
	private shut(): void {
		this.furniture.count = 1;
		for (const f of this.fittings) {
			f.index = -1;
			f.shown = 0;
		}
		for (const b of this.buildings) {
			b.open = false;
			b.solid.count = b.shell;
		}
		for (const f of this.fittings) if (f.street) this.draw(f);
	}

	/** A building has a hole in it, its door is off, or the camera is in it: its furniture is drawn from now on. */
	private open(b: BuildingMeshes): void {
		if (b.open) return;
		b.open = true;
		b.solid.count = Math.max(b.all, b.spares.solid.top);
		for (const f of b.fittings) this.draw(f);
	}

	private draw(f: Fitting): void {
		if (f.index >= 0) return;
		f.index = this.furniture.count;
		this.furniture.count += f.parts.length;
		const h = f.def.half;
		const along = (f.def.turn ?? 0) % 2 === 0;
		for (const [k, part] of f.parts.entries()) {
			this.furnitureDress.paint(f.index + k, this.tint.setHex(f.tint).multiply(part.color));
			// (What it's made of, at its size: the fitting's, times the part's share of it.)
			this.s.setFromMatrixScale(part.place);
			const sx = this.s.x * (along ? h.x : h.z) * 2;
			this.furnitureDress.set(f.index + k, part.made, sx, this.s.y * h.y * 2, this.s.z * (along ? h.z : h.x) * 2);
		}
		if (this.furniture.instanceColor) this.furniture.instanceColor.needsUpdate = true;
		this.stand(f);
	}

	/** Stand a fitting where it belongs in its room (down in a crater, if one has been dug under it). */
	private stand(f: Fitting): void {
		if (f.index < 0) return;
		const c = f.def.center;
		const h = f.def.half;
		const turn = f.def.turn ?? 0;
		const along = turn % 2 === 0;
		let y = c.y;
		if (f.grounded && this.terrain) y += this.terrain.settle(c.x, c.z, c.y - h.y);
		this.m.compose(
			this.p.set(c.x, y, c.z),
			this.q.setFromAxisAngle(this.o.set(0, 1, 0), (turn * Math.PI) / 2),
			this.s.set((along ? h.x : h.z) * 2, h.y * 2, (along ? h.z : h.x) * 2),
		);
		this.put(f, this.m);
		f.shown = 0;
	}

	/** Each of a fitting's boxes, with the fitting as a whole at `whole`. */
	private put(f: Fitting, whole: THREE.Matrix4): void {
		for (const [k, part] of f.parts.entries()) {
			this.furniture.setMatrixAt(f.index + k, this.part.multiplyMatrices(whole, part.place));
		}
		this.furniture.instanceMatrix.needsUpdate = true;
	}

	/** Furniture follows the simulation: standing where it was put, flying and tumbling once knocked, gone once it's flattened or cleared. */
	private furnish(alpha: number): void {
		const d = this.destruction;
		const dug = this.terrain ? this.terrain.version : 0;
		const redig = dug !== this.dug;
		this.dug = dug;
		for (const f of this.fittings) {
			const state = d.state(f.chunk);
			if (state === FITTED) {
				if (f.shown !== 0 || (redig && f.grounded)) this.stand(f);
				continue;
			}
			// (Knocked or flattened: a door off its hinges, or something reached it. The building is open.)
			if (f.index < 0 || !(this.buildings[f.home] as BuildingMeshes).open) {
				this.open(this.buildings[f.home] as BuildingMeshes);
			}
			// (Just now: bits of it fly.)
			if (f.shown === 0) this.splinter(f);
			if (state === GONE) {
				if (f.shown === 2) continue;
				this.put(f, this.hidden);
				f.shown = 2;
				continue;
			}
			const o = f.chunk * 7;
			const now = d.now;
			const was = d.before;
			const lerp = (k: number) => (was[o + k] as number) + ((now[o + k] as number) - (was[o + k] as number)) * alpha;
			const h = f.def.half;
			const turn = f.def.turn ?? 0;
			const along = turn % 2 === 0;
			this.p.set(lerp(0), lerp(1), lerp(2));
			if (this.terrain) this.p.y += this.terrain.settle(this.p.x, this.p.z, this.p.y - 0.45);
			this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
			this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
			this.q.slerp(this.qb, alpha);
			this.q.multiply(this.turned.setFromAxisAngle(this.o.set(0, 1, 0), (turn * Math.PI) / 2));
			this.m.compose(this.p, this.q, this.s.set((along ? h.x : h.z) * 2, h.y * 2, (along ? h.z : h.x) * 2));
			this.put(f, this.m);
			f.shown = 1;
		}
	}

	/** What a building at (or by) a point is made of, as a colour: for the bits that fly off it. */
	colorAt(point: Readonly<Vec3>, out: THREE.Color): THREE.Color {
		for (const b of this.buildings) {
			if (b.box.distanceToPoint(this.p.set(point.x, Math.min(point.y, b.box.max.y), point.z)) < 2.5) {
				return out.setHex(paletteOf(b.structure.palette).wall).multiplyScalar(0.8);
			}
		}
		return out.setHex(0x9a968f);
	}

	/** What a building at (or by) a point is made of, for the bits that fly off it (see `rubble.ts`). */
	stuffAt(point: Readonly<Vec3>): Stuff {
		for (const b of this.buildings) {
			if (b.box.distanceToPoint(this.p.set(point.x, Math.min(point.y, b.box.max.y), point.z)) < 2.5) {
				return WALL_BITS[b.structure.palette];
			}
		}
		return "concrete";
	}

	/** A window broken (`def`, one of its chunks): its glass, out of the wall away from the building, to the street. */
	private glass(def: ChunkDef, building: Readonly<{ x: number; z: number }>): void {
		const at = def.center;
		const alongX = def.half.x > def.half.z;
		if (!this.debris) {
			this.onGlass?.(at, alongX, building);
			return;
		}
		const out = alongX ? Math.sign(at.z - building.z) || 1 : Math.sign(at.x - building.x) || 1;
		this.spray.set(alongX ? 0 : out * 0.7, 0.1, alongX ? out * 0.7 : 0);
		this.bits.setHex(look().shading === "pbr" ? 0x7c8f92 : 0x9fd0e0);
		this.debris.burst(at, this.spray, 12, 3.5, 0.06, this.bits, 1, "glass");
	}

	/**
	 * A chunk gone to dust (see SMASH.rubble): its grit and a few chips fall
	 * where it was, in what it's made of (so a wall coming down leaves a spread
	 * of fine stuff about its rubble, as one does), and a little of its face.
	 */
	private dust(slot: Slot, at: Readonly<Vec3>, half: Readonly<Vec3>): void {
		if (!this.debris) {
			this.onDust?.(at, half);
			return;
		}
		// (By how much there was of it: a piece of wall, a metre square and half a metre thick, is half a cubic metre.)
		const much = Math.min(1.6, (8 * half.x * half.y * half.z) / 0.5);
		const still = this.spray.set(0, 0, 0);
		// (Brick breaks into pieces of brick, not into bits of wall.)
		const stuff = slot.stuff === "brick" ? "clay" : slot.stuff;
		this.bits.copy(slot.broken);
		this.debris.burst(at, still, Math.round(2 + 7 * much), 1.4, 0.12, this.bits, 0, stuff);
		this.debris.burst(at, still, Math.round(2 + 6 * much), 1.1, 0.05, this.bits.multiplyScalar(1.15), 0, stuff);
		if (slot.skin !== slot.stuff) {
			this.bits.copy(slot.skinColor);
			this.debris.burst(at, still, Math.round(1 + 4 * much), 1.2, 0.1, this.bits, 0, slot.skin);
		}
	}

	/** A piece of furniture knocked loose or flattened: bits of what it's made of (splinters, scraps of cloth) fly off it. */
	private splinter(f: Fitting): void {
		if (!this.debris) return;
		const h = f.def.half;
		const much = Math.min(1.5, (8 * h.x * h.y * h.z) / 0.4);
		const seen: Stuff[] = [];
		for (const part of f.parts) {
			if (seen.includes(part.made)) continue;
			seen.push(part.made);
			this.bits.setHex(f.tint).multiply(part.color);
			const long = part.made === "wood" || part.made === "metal" ? 1 : 0;
			this.debris.burst(
				f.def.center,
				this.spray.set(0, 0.3, 0),
				Math.round(3 + 8 * much),
				2.5,
				0.08,
				this.bits,
				long,
				part.made,
			);
			if (seen.length === 2) break;
		}
	}

	/**
	 * How much of the straight line from one point to another is clear of
	 * standing walls: 1 for all of it, less for the share of the way to the
	 * first chunk still in its building, or to the wall round the block.
	 * (Holes are holes: what's broken away is no longer in the way.) The
	 * camera keeps to the near side of walls by this.
	 */
	clearTo(from: Readonly<Vec3>, to: Readonly<Vec3>): number {
		const d = this.destruction;
		const dx = to.x - from.x;
		const dy = to.y - from.y;
		const dz = to.z - from.z;
		let clear = 1;
		// The walls round the block are in the way too, and to any height: the camera stays inside them
		// (from outside, looking over the top, a wall hides whoever is stood against it).
		for (const w of this.city.blocks) {
			if (w.kind !== "wall") continue;
			const c = w.center;
			clear = Math.min(clear, enters(from, dx, dy, dz, c.x, c.y, c.z, w.half.x, 1000, w.half.z, false));
		}
		for (const b of this.buildings) {
			const lo = b.box.min;
			const hi = b.box.max;
			const cx = (lo.x + hi.x) / 2;
			const cy = (lo.y + hi.y) / 2;
			const cz = (lo.z + hi.z) / 2;
			if (
				enters(from, dx, dy, dz, cx, cy, cz, (hi.x - lo.x) / 2, (hi.y - lo.y) / 2, (hi.z - lo.z) / 2, true) >= clear
			) {
				continue;
			}
			for (const slot of b.slots) {
				if (d.state(slot.chunk) !== INTACT) continue;
				// (A wall with bricks out of it: what's left of it.)
				for (const box of (slot.laid && d.parts(slot.chunk)) || [d.def(slot.chunk)]) {
					const c = box.center;
					const h = box.half;
					clear = Math.min(clear, enters(from, dx, dy, dz, c.x, c.y, c.z, h.x, h.y, h.z, false));
				}
			}
		}
		return clear;
	}

	/** Can this stand for that city? (The same buildings, chunk for chunk.) */
	fits(city: CityDef): boolean {
		const a = this.city.structures;
		const b = city.structures;
		return (
			city.name === this.city.name &&
			city.halfSize === this.city.halfSize &&
			city.brickwork === this.city.brickwork &&
			a.length === b.length &&
			a.every((s, i) => {
				const o = b[i] as StructureDef;
				return s.name === o.name && s.chunks.length === o.chunks.length && s.height === o.height;
			})
		);
	}

	/**
	 * How many chunks aren't drawn whole and in their place in the building
	 * (broken loose, cleared away, or cut away for the camera). For tests.
	 */
	displaced(): number {
		let n = 0;
		for (const b of this.buildings) {
			for (const slot of b.slots) {
				const def = this.destruction.def(slot.chunk);
				slot.mesh.getMatrixAt(slot.index, this.m);
				this.m.decompose(this.p, this.q, this.s);
				const moved = Math.hypot(this.p.x - def.center.x, this.p.y - def.center.y, this.p.z - def.center.z) > 0.01;
				if (moved || Math.abs(this.s.x - def.half.x * 2) > 0.01 || Math.abs(this.q.w) < 0.999) n++;
			}
		}
		for (const f of this.fittings) if (f.shown !== 0) n++;
		return n;
	}

	/** A new fight in the same city: follow it, every building whole again. */
	rebind(destruction: Destruction): void {
		this.destruction = destruction;
		for (const b of this.buildings) {
			for (const slot of b.slots) {
				slot.scar = 0;
				slot.sag = false;
				slot.glassGone = false;
				if (slot.laid) this.releaseLaid(b, slot);
				this.place(slot, destruction.def(slot.chunk), 0);
				slot.mesh.setColorAt(slot.index, slot.color);
			}
			b.cut.fill(0);
			b.cutting = false;
			for (const sp of [b.spares.solid, b.spares.windows]) {
				sp.free.length = 0;
				sp.top = sp.base;
			}
			b.windows.count = b.spares.windows.base;
			for (const mesh of [b.solid, b.windows]) {
				mesh.instanceMatrix.needsUpdate = true;
				if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
			}
		}
		this.whole.fill(1);
		this.falling.fill(0);
		this.brokeAt.fill(0);
		this.seen = -1;
		if (this.bricks) {
			for (let k = 0; k < this.bricksDrawn; k++) this.bricks.setMatrixAt(k, this.hidden);
			this.bricks.count = 1;
			this.bricks.instanceMatrix.needsUpdate = true;
			this.bricksDrawn = 0;
		}
		this.shut();
	}

	/**
	 * Follow the simulation: loose chunks move (between the last two ticks),
	 * cleared ones vanish. A building between the camera and any of
	 * `fighters` is cut open so they stay in view. (Only the side-on view
	 * asks for that, of the fight on the title screen: the view from behind
	 * the player passes none, keeps out of buildings itself, and leaves them
	 * whole.)
	 */
	update(alpha: number, camera: THREE.Camera, fighters: readonly Vec3[], dt: number): void {
		this.ground?.update();
		this.wallView?.update();
		this.clock += dt;
		const d = this.destruction;
		const loose = this.loose.fill(0);
		const changed = d.version !== this.seen;
		this.seen = d.version;
		// A building is opened by a hole in it, by the camera being in it, or by being cut open for the side-on view.
		for (const b of this.buildings) {
			if (b.open) continue;
			if (b.cutting || b.box.distanceToPoint(camera.position) < 1) this.open(b);
			else if (changed) {
				for (const slot of b.slots) {
					if (d.state(slot.chunk) === INTACT && !(slot.laid && d.parts(slot.chunk))) continue;
					this.open(b);
					break;
				}
			}
		}
		this.furnish(alpha);
		this.layBricks(alpha);
		for (const b of this.buildings) {
			if (changed) {
				this.relay(b);
				this.hang(b);
			}
			let touched = false;
			for (const slot of b.slots) {
				const state = d.state(slot.chunk);
				if (state === INTACT) continue;
				if (this.whole[slot.chunk]) {
					this.whole[slot.chunk] = 0;
					this.brokeAt[slot.chunk] = this.clock;
					this.scarRound(b, slot);
					const def = d.def(slot.chunk);
					// (A window: its glass thrown, as it goes. Laid in brick, it was thrown as the pane broke.)
					if (def.kind === "window" && !slot.laid) this.glass(def, b.structure.center);
					// (Gone to dust as it broke: its grit and chips, where it was.)
					if (state === GONE) this.dust(slot, def.center, def.half);
				}
				touched = true;
				// Out of the wall it isn't a neat block any more: it's drawn as rubble (below), or not at all.
				slot.mesh.setMatrixAt(slot.index, this.hidden);
				if (state === GONE) {
					if (this.falling[slot.chunk]) {
						// (Part of a section, gone to dust as it landed: its grit and chips, where it landed.)
						this.falling[slot.chunk] = 0;
						const o = slot.chunk * 7;
						this.dustAt.x = d.now[o] as number;
						this.dustAt.y = d.now[o + 1] as number;
						this.dustAt.z = d.now[o + 2] as number;
						this.dust(slot, this.dustAt, d.def(slot.chunk).half);
					}
					continue;
				}
				const o = slot.chunk * 7;
				const now = d.now;
				const was = d.before;
				const def = d.def(slot.chunk);
				// (Whole, while it's part of a section; once loose, the lump of rubble it left.)
				const size = d.size(slot.chunk);
				const lerp = (k: number) => (was[o + k] as number) + ((now[o + k] as number) - (was[o + k] as number)) * alpha;
				this.p.set(lerp(0), lerp(1), lerp(2));
				// (Rubble lies on the ground as it is: down in a crater, if that's where it fell. However it lies, its
				// underside is about this far below its middle.)
				const under = 0.9 * Math.max(size.x, size.y, size.z);
				if (this.terrain) this.p.y += this.terrain.settle(this.p.x, this.p.z, this.p.y - under);
				this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
				this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
				this.q.slerp(this.qb, alpha);
				if (d.joined(slot.chunk)) {
					// Still part of the section it came away as: a whole block of it (or, a wall with bricks out of it,
					// what's left of it), until that lands and breaks up.
					this.brokeAt[slot.chunk] = this.clock;
					this.falling[slot.chunk] = 1;
					const mesh = this.rubble[WHOLE] as THREE.InstancedMesh;
					for (const box of (slot.laid && d.parts(slot.chunk)) || [def]) {
						const n = loose[WHOLE] as number;
						if (n >= mesh.instanceMatrix.count) break;
						loose[WHOLE] = n + 1;
						// (Where it is in the chunk, turned and carried as the chunk is.)
						this.o
							.set(box.center.x - def.center.x, box.center.y - def.center.y, box.center.z - def.center.z)
							.applyQuaternion(this.q)
							.add(this.p);
						this.m.compose(this.o, this.q, this.s.set(box.half.x * 2, box.half.y * 2, box.half.z * 2));
						mesh.setMatrixAt(n, this.m);
						const dress = this.rubbleDress[WHOLE] as Dress;
						dress.paint(n, slot.broken);
						dress.set(n, slot.stuff, this.s.x, this.s.y, this.s.z);
					}
					continue;
				}
				this.falling[slot.chunk] = 0;
				this.shatter(slot, size, 1 - Math.exp(-4 * (this.clock - (this.brokeAt[slot.chunk] as number))));
			}
			if (touched) {
				b.solid.instanceMatrix.needsUpdate = true;
				b.windows.instanceMatrix.needsUpdate = true;
			}
			this.cutAway(b, camera, fighters, dt);
		}
		for (const [shape, mesh] of this.rubble.entries()) {
			const n = loose[shape] as number;
			if (n === 0 && this.looseDrawn[shape] === 0) continue;
			if (n === 0) mesh.setMatrixAt(0, this.hidden);
			this.looseDrawn[shape] = n;
			mesh.count = Math.max(1, n);
			mesh.instanceMatrix.needsUpdate = true;
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		}
	}

	/**
	 * Draw a loose chunk (at `p`, turned by `q`) as the pieces it broke into:
	 * split once across each of its two longer sides, at places of its own.
	 * The pieces tumble together, as the one body they are in the simulation,
	 * and work `apart` (0 to 1) from each other as they go, so what lands is a
	 * few lumps of rubble lying askew and not a block.
	 */
	private shatter(slot: Slot, half: Readonly<Vec3>, apart: number): void {
		const size = [half.x * 2, half.y * 2, half.z * 2] as const;
		const thin = size[0] <= size[1] && size[0] <= size[2] ? 0 : size[1] <= size[2] ? 1 : 2;
		const a = (thin + 1) % 3;
		const b = (thin + 2) % 3;
		const r = (n: number) => steady(slot.chunk * 7 + n);
		const cutA = 0.32 + 0.36 * r(1);
		const cutB = 0.32 + 0.36 * r(2);
		for (let j = 0; j < FRAGMENTS; j++) {
			// One piece is everything to one side of the first break; the other two share the rest.
			const a0 = j === 0 ? 0 : cutA;
			const a1 = j === 0 ? cutA : 1;
			const b0 = j === 2 ? cutB : 0;
			const b1 = j === 0 ? 1 : j === 1 ? cutB : 1;
			const at = [0, 0, 0];
			at[a] = ((a0 + a1) / 2 - 0.5) * (size[a] as number) * (1 + DRIFT * apart);
			at[b] = ((b0 + b1) / 2 - 0.5) * (size[b] as number) * (1 + DRIFT * apart);
			at[thin] = (r(10 + j) - 0.5) * 0.24 * apart;
			this.pf.copy(this.p).add(this.o.set(at[0] as number, at[1] as number, at[2] as number).applyQuaternion(this.q));
			const turn = 0.6 * apart;
			this.qf
				.setFromEuler(this.e.set((r(20 + j) - 0.5) * turn, (r(30 + j) - 0.5) * turn, (r(40 + j) - 0.5) * turn))
				.premultiply(this.q);
			const scale = [0, 0, 0];
			scale[a] = (a1 - a0) * (size[a] as number);
			scale[b] = (b1 - b0) * (size[b] as number);
			// (Its face, the first piece, may be thinner than the rest: a floor's boards. Glass is a pane.)
			scale[thin] = (size[thin] as number) * slot.thin[j === 0 ? 0 : 1];
			this.m.compose(this.pf, this.qf, this.s.set(scale[0] as number, scale[1] as number, scale[2] as number));
			const shape = (slot.chunk + j) % SHAPES;
			const mesh = this.rubble[shape] as THREE.InstancedMesh;
			const n = this.loose[shape] as number;
			this.loose[shape] = n + 1;
			mesh.setMatrixAt(n, this.m);
			// (Each piece a shade of its own, and some dustier than others: broken stone is never one even grey.
			// Glass isn't dusty.)
			const stuff = j === 0 ? slot.skin : slot.stuff;
			this.shade.copy(j === 0 ? slot.skinColor : slot.broken).multiplyScalar(0.8 + 0.4 * r(50 + j));
			if (broken().dust > 0 && stuff !== "glass") this.shade.lerp(DUST, 0.35 * r(60 + j) ** 2);
			const dress = this.rubbleDress[shape] as Dress;
			dress.paint(n, this.shade);
			dress.set(n, stuff, this.s.x, this.s.y, this.s.z);
		}
	}

	/**
	 * A building between the camera and a fighter is cut away just where it
	 * hides them: the chunks along that line of sight shrink out of the way,
	 * and the rest of the building (and any hole smashed through it) stays.
	 */
	private cutAway(b: BuildingMeshes, camera: THREE.Camera, fighters: readonly Vec3[], dt: number): void {
		const d = this.destruction;
		const cam = camera.position;
		// The lines of sight this building is actually in the way of.
		const lines: { dx: number; dy: number; dz: number; len: number }[] = [];
		for (const f of fighters) {
			this.ray.origin.copy(cam);
			this.ray.direction.set(f.x, f.y, f.z).sub(cam);
			const len = this.ray.direction.length();
			this.ray.direction.normalize();
			const hit = this.ray.intersectBox(b.box, this.p);
			if (hit !== null && hit.distanceTo(cam) < len - 0.3) {
				lines.push({ dx: this.ray.direction.x, dy: this.ray.direction.y, dz: this.ray.direction.z, len });
			}
		}
		if (lines.length === 0 && !b.cutting) return;
		const ease = 1 - Math.exp(-CUT_RATE * dt);
		let any = false;
		let changed = false;
		for (const [k, slot] of b.slots.entries()) {
			if (d.state(slot.chunk) !== INTACT) continue;
			const def = d.def(slot.chunk);
			let want = 0;
			for (const l of lines) {
				const ox = def.center.x - cam.x;
				const oy = def.center.y - cam.y;
				const oz = def.center.z - cam.z;
				const t = ox * l.dx + oy * l.dy + oz * l.dz;
				// Only what's in front of the fighter, not behind them.
				if (t < 0 || t > l.len + 0.4) continue;
				const off = Math.hypot(ox - l.dx * t, oy - l.dy * t, oz - l.dz * t);
				const reach = CUT_RADIUS + Math.max(def.half.x, def.half.y, def.half.z) * 0.5;
				if (off < reach) want = 1;
			}
			const was = b.cut[k] as number;
			if (was === want) {
				if (want > 0) any = true;
				continue;
			}
			let now = was + (want - was) * ease;
			if (Math.abs(now - want) < 0.02) now = want;
			b.cut[k] = now;
			if (now > 0) any = true;
			if (slot.rects) this.placeLaid(b, slot, now);
			else this.place(slot, def, now);
			changed = true;
		}
		b.cutting = any;
		if (changed) {
			b.solid.instanceMatrix.needsUpdate = true;
			b.windows.instanceMatrix.needsUpdate = true;
		}
	}

	/** The ground (when it isn't a terrain that craters), what lies beyond the block, and the boundary walls. */
	private buildGround(city: CityDef): void {
		if (city.open) {
			for (const o of plainBeyond(this.terrain?.half ?? 0)) this.group.add(o);
			return;
		}
		if (!this.ground) this.group.add(flatGround(city));
		for (const o of surrounds(city, this.walls ? WALL_RECESS / 2 : 0)) this.group.add(o);
	}

	/** Tall blocks out past the barriers, fading into the haze. */
	private buildSkyline(city: CityDef): void {
		if (city.open) {
			this.group.add(plainSkyline());
			return;
		}
		if (look().shading === "pbr") {
			this.buildDarkSkyline(city);
			return;
		}
		const geo = new THREE.BoxGeometry(1, 1, 1);
		const mat = new THREE.MeshStandardMaterial({ color: 0x8b98a8, roughness: 0.9 });
		const count = 64;
		const mesh = new THREE.InstancedMesh(geo, mat, count);
		let seed = 11;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		const color = new THREE.Color();
		for (let i = 0; i < count; i++) {
			const angle = (i / count) * Math.PI * 2 + rand() * 0.05;
			const r = city.halfSize + 14 + rand() * 40;
			const w = 6 + rand() * 10;
			const h = 14 + rand() * 50;
			this.m.compose(
				this.p.set(Math.cos(angle) * r, h / 2, Math.sin(angle) * r),
				this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -angle),
				this.s.set(w, h, 6 + rand() * 8),
			);
			mesh.setMatrixAt(i, this.m);
			mesh.setColorAt(i, color.setHSL(0.58, 0.08, 0.45 + rand() * 0.2));
		}
		this.group.add(mesh);
	}

	/**
	 * The skyline in the gritty look: dark towers in the haze, taller and more
	 * varied (some stepped back toward the top), with a few windows lit. The
	 * windows are worked out in the shader from where a point is on its face,
	 * so it's one program and nothing painted.
	 */
	private buildDarkSkyline(city: CityDef): void {
		const towers = 72;
		const tops = 28;
		const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
		const n = normalWorldGeometry;
		const upright = float(1).sub(step(0.5, abs(n.y)));
		// Along a face (whichever way it turns), and up it, in window cells.
		const along = positionWorld.x.mul(n.z).sub(positionWorld.z.mul(n.x));
		const cellSize = uniform(new THREE.Vector2(SKYLINE.cell[0], SKYLINE.cell[1]));
		const at = vec2(along, positionWorld.y).div(cellSize);
		const id = floor(at);
		const inCell = fract(at);
		const pane = step(0.3, inCell.x)
			.mul(step(inCell.x, 0.7))
			.mul(step(0.35, inCell.y))
			.mul(step(inCell.y, 0.75))
			.mul(upright)
			.mul(step(4, positionWorld.y));
		const roll = fract(
			sin(id.x.mul(12.9898).add(id.y.mul(78.233)).add(n.x.mul(4.1)).add(n.z.mul(7.3))).mul(43758.5453),
		);
		const lit = step(float(1).sub(uniform(SKYLINE.lit)), roll).mul(pane);
		const warmth = step(0.45, fract(roll.mul(97.31)));
		const light = mix(uniform(new THREE.Color(SKYLINE.cold)), uniform(new THREE.Color(SKYLINE.warm)), warmth);
		// (Unlit windows are a little darker and glossier than the wall round them.)
		mat.colorNode = vec3(float(1).sub(pane.mul(0.3)));
		mat.roughnessNode = mix(float(0.92), float(0.35), pane);
		mat.emissiveNode = light.mul(lit).mul(uniform(SKYLINE.glow));
		const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, towers + tops);
		let seed = 23;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		const color = new THREE.Color();
		const yAxis = new THREE.Vector3(0, 1, 0);
		let k = 0;
		const put = (x: number, y: number, z: number, angle: number, w: number, h: number, d: number) => {
			this.m.compose(this.p.set(x, y, z), this.q.setFromAxisAngle(yAxis, angle), this.s.set(w, h, d));
			mesh.setMatrixAt(k, this.m);
			mesh.setColorAt(k, color.setHSL(0.5 + rand() * 0.08, 0.05 + rand() * 0.04, 0.1 + rand() * 0.07));
			k++;
		};
		for (let i = 0; i < towers; i++) {
			const angle = (i / towers) * Math.PI * 2 + rand() * 0.06;
			// (Every third one further back, so the ring reads as a city rather than a fence.)
			const r = city.halfSize + 14 + rand() * 30 + (i % 3 === 0 ? 22 : 0);
			const w = 6 + rand() * 12;
			const h = 18 + rand() * rand() * 70 + (i % 3 === 0 ? 14 : 0);
			const d = 6 + rand() * 10;
			const x = Math.cos(angle) * r;
			const z = Math.sin(angle) * r;
			put(x, h / 2, z, -angle, w, h, d);
			if (k < towers + tops && i % 5 !== 1 && h > 34 && rand() > 0.35) {
				// A narrower block stepped back on top.
				const th = 6 + rand() * 18;
				put(x, h + th / 2, z, -angle, w * (0.45 + rand() * 0.3), th, d * (0.5 + rand() * 0.3));
			}
		}
		mesh.count = k;
		this.group.add(mesh);
	}
}
