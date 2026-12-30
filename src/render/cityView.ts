import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import type { WallDents } from "../anim/wallDents";
import {
	type BuildingUse,
	type ChunkDef,
	type ChunkKind,
	type CityDef,
	madeFrom,
	SMASH,
	STREET_DOOR,
	type StructureDef,
	tallest,
} from "../content/city";
import type { CloudKind } from "../content/dust";
import { isOutside, OUTSIDE } from "../content/outside";
import { type Destruction, FITTED, GONE, INTACT, LOOSE } from "../sim/destruction";
import type { Rect } from "../sim/masonry";
import type { Vec3 } from "../sim/vec";
import { coloursOf, FLOORS, indoor, PLASTER, paletteOf, SLAB } from "./buildingColours";
import { CanopyLights } from "./canopyLights";
import type { Debris } from "./debris";
import { walled } from "./ear";
import type { Dusty } from "./effects";
import { facade } from "./facade";
import { fractured } from "./fracture";
import { type FittingPart, fittingParts, fittingTint, partColour, TINTED, wreckParts } from "./furniture";
import { barriers, flatGround, surrounds } from "./ground";
import { InPicture } from "./inPicture";
import { Panes } from "./panes";
import { plainBeyond, plainSkyline } from "./plain";
import { type Lie, lieOf, neighbours, type Piece, ragged, setBack, setsBack } from "./ragged";
import { Rest } from "./rest";
import { layRooms } from "./roomLight";
import { Dress, rubbleMaterial, type Stuff } from "./rubble";
import { big, drawnFor } from "./shadows";
import { FAR_CITY } from "./sky";
import { skyline } from "./skyline";
import { stands } from "./stands";
import { TerrainView } from "./terrainView";
import { changed } from "./uploads";
import { WALL_RECESS, WallView } from "./wallView";
import type { LampHead } from "./weather";
import { layMirror } from "./wetMirror";
import { windowBlock, windowTurn } from "./windowBlock";

/**
 * How much darker a broken piece is than its face, and how far toward the
 * grey of its dust (worn: dusty, so dark brick still reads as rubble in the
 * shade). (The look is chosen after this is loaded: asked for when it's built.)
 */
const BROKEN = { darker: 0.75, dust: 0.32 };
const DUST = new THREE.Color(0x8d887d);

/** What a building's walls are, broken open (see `rubble.ts`), by its palette; and what they shed as grit and chips. */
const WALL_STUFF: Record<StructureDef["palette"], Stuff> = {
	brick: "brick",
	concrete: "concrete",
	stucco: "render",
	glass: "glass",
	steel: "metal",
};
const WALL_BITS: Record<StructureDef["palette"], Stuff> = {
	brick: "clay",
	concrete: "concrete",
	stucco: "render",
	glass: "glass",
	steel: "paint",
};
/** What's laid on a building's floors, by what it's for: boards, carpet, tiles, bare concrete. */
const FINISH: Record<BuildingUse, Stuff> = { home: "wood", office: "cloth", shop: "tiles", store: "screed" };
/** A glass front's panes, broken. */
const GLASS = 0x5f7779;
/** Steel, where its paint has gone. */
const BARE = 0x5c6064;

/**
 * What a chunk is made of, broken open: the stuff of most of it, and of its
 * face (the first of its pieces: the boards or tiles on a floor, the frame of
 * a glass front, the paint on steel); and how thick each is beside the chunk
 * (a floor's finish is a thin layer on its screed; glass comes down as panes,
 * and steel as torn sheets).
 */
function madeOf(def: ChunkDef, structure: StructureDef): { stuff: Stuff; skin: Stuff; thin: [number, number] } {
	if (def.kind === "floor") return { stuff: "screed", skin: FINISH[structure.use], thin: [0.3, 1] };
	if (def.kind === "partition") return { stuff: "render", skin: "render", thin: [1, 1] };
	if (structure.palette === "steel") return { stuff: "metal", skin: "paint", thin: [0.4, 0.25] };
	if (def.kind === "column" || def.kind === "roof" || def.kind === "trim" || def.kind === "stair") {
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
	/** Which mesh draws it whole, and which instance in it; and where that mesh's blocks were built. */
	mesh: THREE.InstancedMesh;
	rest: Rest;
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
	/** Which of its sides have nothing beside them any more (see `SIDE` in `ragged.ts`), and how dark that has left it (1: not). */
	open: number;
	shade: number;
	/** It has lost what held it up and is about to come down: it hangs a little out of true. */
	sag: boolean;
	/** Part of a post that's cracked, and drawn so. */
	post: boolean;
	/** Which way it lies, and which way its outer face looks, through it. (A floor, a roof, lies flat: it sags downward.) */
	lie: Lie;
	out: 1 | -1;
	/** A window that's set back: how its block's turned to look out of its wall, and its size that way round. */
	turn: THREE.Quaternion | null;
	size: THREE.Vector3;
	/** A floor, or a wall between rooms: which way it's thinnest, for its material to know its broken ends by (see `Rest`). */
	inner: Lie["n"] | null;
	/** Laid in brick (see `BRICK`): a break beside it leaves it as it is, but for the bricks it takes; and what's left of those. */
	laid: boolean;
	parts: readonly Rect[] | null;
	/** With a gap beside it, or bricks out of it: what's left, as last drawn (null: all of it), and the instances drawing that. */
	pieces: readonly Piece[] | null;
	spares: number[];
	from: Spares;
	/** Part of a window that has been seen to break (its glass thrown). */
	glassGone: boolean;
}

/** Spare instances of a mesh: plain boxes, free ones, how far up they've been used, and where they start (after its own). */
interface Spares {
	mesh: THREE.InstancedMesh;
	rest: Rest;
	free: number[];
	top: number;
	base: number;
}

/** A mesh of plain boxes, each in what it's made of (see `rubble.ts`): so many of them to each fitting. */
interface Boxes {
	mesh: THREE.InstancedMesh;
	dress: Dress;
}

/** A piece of furniture, a door, what's on the outside of a building, or a sheet of glass standing in the street, as drawn. */
interface Fitting {
	/**
	 * The boxes it's made of (and as they lie once it's off the outside of its building), which mesh they're in, and the
	 * first of them there (-1 until its building is opened).
	 */
	parts: readonly FittingPart[];
	wreck: readonly FittingPart[];
	on: Boxes;
	index: number;
	/** The building it's in (an index into `buildings`), and its own colour. */
	home: number;
	tint: number;
	/**
	 * Seen from outside, so drawn whether the building has been opened or not: a street door (or the window over one),
	 * what's on the outside of it, and everything in what's open to the street.
	 */
	street: boolean;
	/** Which of the street's sheets of glass it is (see `Panes`), or -1. */
	pane: number;
	chunk: number;
	def: ChunkDef;
	/** It stands on the ground (so it goes down with a crater dug under it). */
	grounded: boolean;
	/** How it was last drawn: in its place, knocked loose, or not at all. */
	shown: number;
	/** How far it's cut away with the wall in front of it (see `cutAway`): 0 (whole) to 1 (gone). */
	cut: number;
}

interface BuildingMeshes {
	structure: StructureDef;
	solid: THREE.InstancedMesh;
	windows: THREE.InstancedMesh;
	/** For each chunk of the building: which mesh, and which instance in it. */
	slots: Slot[];
	/** Which of them (by its place among the building's chunks) end at each (see `neighbours`), and what each ends at itself. */
	beside: { chunk: number; side: number }[][];
	ends: { chunk: number; side: number }[][];
	/** The place in `slots` of each of the building's chunks (-1: a fitting), and the first of them among all the chunks. */
	slotOf: Int32Array;
	first: number;
	box: THREE.Box3;
	/** The box round all its blocks as they stand, hanging out of true or not; and whether any is on its way down, out of it. */
	round: THREE.Box3;
	falls: boolean;
	/** What's on the outside of it that hides what's behind it (`OutsideDef.hides`), and the box round it and those. */
	hiding: Fitting[];
	reach: THREE.Box3;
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
	/**
	 * For what's left of blocks with a gap in or beside them: spare instances of `solid` after its own; and for windows
	 * (whose own blocks have an opening in them: see `windowBlock.ts`) a mesh of boxes in their material, none of them
	 * drawn until one's wanted.
	 */
	spares: { solid: Spares; windows: Spares };
	/** Blocks with a gap beside them that had to be left whole for want of spares (see `CityView.mend`). */
	uncut: Set<Slot>;
}

/**
 * Spare instances a building keeps for each of its walls laid in brick (what's left of one is a few boxes), and of its
 * windows (each of those boxes in two through its thickness, and the outer one cut round the opening).
 */
export const SPARES_LAID = { wall: 4, window: 16 } as const;
/**
 * And for blocks with a gap beside them (some ten to twenty boxes each): so many for each of its blocks there are, and
 * no more than so many in all, a share of them only for what still stands. (With none to be had, a block beside a gap
 * is drawn whole: till there are, if it stands.)
 */
const SPARES_RAGGED = { each: 5, most: 1800, kept: 0.4 };
/** As many as the most any block takes, and how many of a mesh's are still to be had. */
const ENOUGH = 20;
const left = (from: Spares) => from.free.length + from.mesh.instanceMatrix.count - from.top;
/** How dark a break leaves the blocks it has come away from, and those it leaves hanging: soot and dust, less on some. */
const SCARRED = [0.78, 0.94] as const;
const scarred = (slot: Slot) => SCARRED[0] + (SCARRED[1] - SCARRED[0]) * steady(slot.chunk + 1);

/** A post that's cracked, still standing: how far its pieces have worked apart (0 to 1), and how thick what's behind them is. */
const POST_APART = 0.1;
const POST_CORE = 0.9;
const POST_PAINT = { hall: 0xc9c6c0, canopy: 0x8f8d87 };
/** A post no thicker than this hides nobody, any more than a street lamp does (half of it, metres). */
const SLIM = 0.1;
/**
 * A loose piece of a building, or furniture, hides somebody from a film's camera from this big (half of it along its
 * longest side, metres): lying there or going over, no faster than so far in a tick. What's flying past is gone again
 * before the camera could do anything but flinch.
 */
const BULKY = { half: 0.25, moves: 0.06 } as const;
/** A magazine that flies off a rack: how fast it falls, at most (m/s), and how thick it is next to how wide. */
const PAPER = { falls: 1.5, flat: 0.05 };
/** A chunk that breaks loose is drawn in this many pieces, which come apart as it tumbles. */
const FRAGMENTS = 3;
/** How many shapes of broken piece there are (each piece of a chunk is a different one, and keeps it: see `fractured`). */
const SHAPES = 8;
/** How far the pieces of a chunk have drifted apart once they've settled, as a share of how far each is from its middle. */
const DRIFT = 0.4;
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
	// (An axis at a time, written out: it's asked some ten thousand times a frame, and mostly answers by the first of them.)
	const px = from.x - cx;
	if (Math.abs(dx) < 1e-9) {
		if (Math.abs(px) > hx) return 1;
	} else {
		const u = (-hx - px) / dx;
		const v = (hx - px) / dx;
		t0 = Math.min(u, v);
		t1 = Math.max(u, v);
		if (t1 <= 0 || t0 >= 1) return 1;
	}
	const pz = from.z - cz;
	if (Math.abs(dz) < 1e-9) {
		if (Math.abs(pz) > hz) return 1;
	} else {
		const u = (-hz - pz) / dz;
		const v = (hz - pz) / dz;
		t0 = Math.max(t0, Math.min(u, v));
		t1 = Math.min(t1, Math.max(u, v));
		if (t1 < t0 || t1 <= 0 || t0 >= 1) return 1;
	}
	const py = from.y - cy;
	if (Math.abs(dy) < 1e-9) {
		if (Math.abs(py) > hy) return 1;
	} else {
		const u = (-hy - py) / dy;
		const v = (hy - py) / dy;
		t0 = Math.max(t0, Math.min(u, v));
		t1 = Math.min(t1, Math.max(u, v));
	}
	if (t1 < t0 || t1 <= 0 || t0 >= 1) return 1;
	return t0 <= 0 ? (inside ? 0 : 1) : t0;
}

/** Is a fitting out in the street: in what's open to it, or on the outside of a building? */
const inStreet = (s: Readonly<StructureDef>, c: Readonly<ChunkDef>) => s.open === true || c.outside !== undefined;

/** As far as anything in the block can lie in the shade of anything else in it (metres, along the way the sun comes). */
const SUN_REACH = 70;

/** How far out of its place a block can hang before it comes down (metres: see `CityView.drawChunk`). */
const HANGS = 0.6;

/** Chunks this close to the line from the camera to a fighter are cut away (metres). */
const CUT_RADIUS = 2.3;
/** How fast a chunk shrinks away or comes back (1/s). */
const CUT_RATE = 12;

/**
 * The city's look: ground, barriers, a skyline beyond, and buildings drawn
 * as instanced chunks that follow the simulation as they break loose.
 */
/** When what was broken before the fight began is taken to have been (on the view's clock, which starts from nought). */
const LONG_AGO = -100;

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
	private readonly axis = new THREE.Vector3();
	/** A building's blocks that have lost one beside them this frame: what's left of each is worked out once, after. */
	private readonly frayed = new Set<Slot>();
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
	/**
	 * What has left its building since the last frame, for the dust it raises (see `Effects.raise`): what has come
	 * down, what has come away and is on its way, and what was knocked out on its own.
	 */
	readonly broken: Record<CloudKind, Dusty[]> = { landed: [], away: [], broke: [] };
	/** What each instance of the rubble's meshes, the loose bricks and the furniture is made of, and its colour (see `rubble.ts`). */
	private readonly rubbleDress: Dress[] = [];
	private readonly brickDress: Dress | null = null;
	/** Chunks drawn last frame as part of a section on its way down (still in their building's own meshes: see `fall`). */
	private falling = new Uint8Array(0);
	/** Which way bits go, and their colour (see `dust`, `glass`, `splinter`). */
	private readonly spray = new THREE.Vector3();
	private readonly bits = new THREE.Color();
	/** A rubble piece's own shade. */
	private readonly shade = new THREE.Color();
	/** Loose bricks (none, without brickwork), each its own colour; and how many were drawn last frame. */
	private readonly bricks: THREE.InstancedMesh | null = null;
	private bricksDrawn = 0;
	/** What's in the rooms, and what stands in the open under a roof. */
	private readonly fittings: Fitting[] = [];
	/** Every box of them (see `furnitureParts`): one mesh for what's indoors, and one for what's out in the street, or on the outside of a building. */
	private readonly furniture: Boxes;
	private readonly street: Boxes;
	/** The sheets of glass standing in the street (none, in a city with none). */
	private readonly panes: Panes | null = null;
	private readonly turned = new THREE.Quaternion();
	/** The buildings' and the ground's last changes this view has caught up with. */
	private seen = -1;
	/** What it's about to see for the first time was like that before the fight began: nothing of it is news. */
	private already = true;
	private dug = -1;
	/** Each chunk: still part of its building when last looked at (1), or not (0). */
	private whole = new Uint8Array(0);
	/** Seconds this view has been drawn for, and when each chunk broke loose by that clock. */
	private clock = 0;
	private brokeAt = new Float32Array(0);
	/** How many loose chunks of each shape there are this frame, and were drawn last frame. */
	private readonly loose = new Array<number>(SHAPES).fill(0);
	private readonly looseDrawn = new Array<number>(SHAPES).fill(0);

	/** The lights in the petrol station's canopy (in a city with one). */
	private readonly lights: CanopyLights;

	/** The ground, where it can be dug into craters. */
	readonly ground: TerrainView | null = null;
	readonly wallView: WallView | null = null;

	constructor(
		private readonly city: CityDef,
		private destruction: Destruction,
		private readonly terrain: Terrain | null = null,
		private readonly walls: WallDents | null = null,
		private readonly picture: InPicture = new InPicture(),
	) {
		this.group.name = "city";
		if (walls) {
			this.wallView = new WallView(walls);
			this.group.add(this.wallView.group);
		}
		if (terrain) {
			this.ground = new TerrainView(terrain, city, picture);
			this.group.add(this.ground.group);
		}
		layRooms(city);
		layMirror(city);
		this.buildGround(city);
		this.buildSkyline(city);
		const unit = new THREE.BoxGeometry(1, 1, 1);
		const opening = windowBlock();
		// Furniture first: one mesh of plain boxes for all of it, in the rubble's material (so, its shader program),
		// each box what it's made of: wood, cloth, steel.
		const rubbleMat = rubbleMaterial();
		const boxes = (open: boolean): Boxes => {
			let n = 0;
			for (const s of city.structures) {
				for (const c of s.chunks) if (inStreet(s, c) === open) n += fittingParts(c).length;
			}
			// (One more than there are: the first is never anything, so the mesh is always drawn, whatever is shut.)
			const mesh = new THREE.InstancedMesh(unit.toNonIndexed(), rubbleMat, n + 1);
			const dress = new Dress(mesh);
			for (let i = 0; i <= n; i++) mesh.setMatrixAt(i, this.hidden);
			mesh.name = open ? "stands" : "furniture";
			mesh.count = 1;
			mesh.receiveShadow = true;
			mesh.frustumCulled = false;
			this.group.add(mesh);
			return { mesh, dress };
		};
		// (Indoors, under a roof, they take shadow but needn't cast it. Out in the street they do.)
		this.furniture = boxes(false);
		this.street = boxes(true);
		big(this.street.mesh).castShadow = true;
		const sheets = city.structures.flatMap((s) => s.chunks.filter((c) => c.pane));
		if (sheets.length > 0) {
			this.panes = new Panes(sheets);
			this.group.add(this.panes.mesh);
		}
		this.lights = new CanopyLights(city);
		this.group.add(this.lights.mesh);
		let first = 0;
		const { darker, dust } = BROKEN;
		for (const structure of city.structures) {
			const colors = coloursOf(structure);
			const steel = structure.palette === "steel";
			const look = facade(structure);
			// (A sheet of glass is drawn as a fitting is: see `Panes`.)
			const kinds = structure.chunks.map((c) => (c.pane ? "fitting" : c.kind));
			const nWindows = kinds.filter((k) => k === "window").length;
			const nFittings = kinds.filter((k) => k === "fitting").length;
			// (The shell first, then what's inside it: so a building that is shut draws only the first of them.)
			// (A canopy's posts stand outside, in the open: they're its shell.)
			const indoors = (k: ChunkKind) =>
				structure.inside !== null && (k === "floor" || k === "partition" || k === "column" || k === "stair");
			// (Spares: see `SPARES_LAID` and `SPARES_RAGGED`.)
			const spare = (kind: "wall" | "window", blocks: number) => {
				const laid = structure.chunks.filter((c, k) => c.kind === kind && destruction.masonry?.laid(first + k)).length;
				return laid * SPARES_LAID[kind] + Math.min(SPARES_RAGGED.most, (blocks - laid) * SPARES_RAGGED.each);
			};
			const nSolid = kinds.length - nWindows - nFittings;
			const nIndoors = kinds.filter(indoors).length;
			const shell = nSolid - nIndoors;
			const mesh = (shape: THREE.BufferGeometry, material: THREE.Material, count: number) => {
				// (Each mesh a shape of its own to lay `Rest` on, all of the one block's points.)
				const g = new THREE.BufferGeometry();
				g.setIndex(shape.index);
				for (const name of ["position", "normal", "uv"]) g.setAttribute(name, shape.getAttribute(name));
				const m = big(new THREE.InstancedMesh(g, material, Math.max(1, count)));
				m.castShadow = true;
				m.receiveShadow = true;
				m.frustumCulled = false;
				this.group.add(m);
				return m;
			};
			const opens = setsBack(structure);
			const solid = mesh(unit, look.solid, nSolid + spare("wall", nSolid));
			const windows = mesh(opens ? opening : unit, look.windows, nWindows);
			const remains = mesh(unit, look.windows, spare("window", nWindows));
			windows.count = nWindows;
			const rests = { solid: new Rest(solid), windows: new Rest(windows) };
			const spares: BuildingMeshes["spares"] = {
				solid: { mesh: solid, rest: rests.solid, free: [], top: nSolid, base: nSolid },
				windows: { mesh: remains, rest: new Rest(remains), free: [], top: 0, base: 0 },
			};
			const slots: BuildingMeshes["slots"] = [];
			const slotOf = new Int32Array(structure.chunks.length).fill(-1);
			const fittings: Fitting[] = [];
			let ii = shell;
			let si = 0;
			let wi = 0;
			for (const [k, def] of structure.chunks.entries()) {
				if (def.fitting || def.pane) {
					const outside = inStreet(structure, def);
					const tinted = def.fitting !== undefined && TINTED.has(def.fitting);
					const fitting: Fitting = {
						parts: fittingParts(def),
						wreck: wreckParts(def),
						on: outside ? this.street : this.furniture,
						index: -1,
						home: this.buildings.length,
						// (What stands in the open is painted as what it stands under is, but for a bench's bare wood.)
						tint: tinted
							? fittingTint(def.tint ?? 0, structure.name)
							: steel && def.fitting !== "bench"
								? colors.wall
								: 0xffffff,
						street: outside || def.tint === STREET_DOOR.tint,
						pane: def.pane ? sheets.indexOf(def) : -1,
						chunk: first + k,
						def,
						grounded: !def.outside && def.center.y - def.half.y < 0.2,
						shown: 0,
						cut: 0,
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
				// (What it looks like comes from its material, and its instance colour only ever darkens it.)
				const color = new THREE.Color(1, 1, 1);
				// Broken open, a piece shows what it's made of: a little darker and duller than its face.
				// (Indoors: the boards of a floor, the plaster of a wall between rooms, the concrete of a column.)
				const made =
					def.kind === "floor"
						? FLOORS[structure.use].a
						: def.kind === "partition"
							? indoor(PLASTER[0])
							: def.kind === "column" || def.kind === "stair"
								? indoor(SLAB)
								: isWindow
									? colors.wall
									: base;
				const what = madeOf(def, structure);
				// (Glass isn't dusty: it's what catches the light among the rubble.)
				const broken =
					what.stuff === "glass"
						? new THREE.Color(GLASS).multiplyScalar(shade)
						: new THREE.Color(steel ? BARE : made).lerp(DUST, dust).multiplyScalar(darker * shade);
				// (Its face: a floor's boards or tiles, a glass front's frame, what steel's painted.)
				const skinColor =
					def.kind === "floor"
						? new THREE.Color(FLOORS[structure.use].a).lerp(DUST, dust * 0.5).multiplyScalar(darker * shade)
						: what.skin === "metal" || steel
							? new THREE.Color(colors.trim).multiplyScalar(darker * shade)
							: broken;
				const lie = lieOf(def.half);
				// (A wall's outer face looks out of the building, or of what stands on its roof; a floor's or a roof's, up.)
				const middle = structure.top && def.center.y > structure.top.base ? structure.top.center : structure.center;
				const out = lie.n === "y" || def.center[lie.n] >= middle[lie.n] ? 1 : -1;
				const h = def.half;
				const turn = isWindow && opens && lie.n !== "y" ? windowTurn(lie.n, out, !def.sill) : null;
				const slot: Slot = {
					mesh,
					rest: isWindow ? rests.windows : rests.solid,
					index,
					chunk: first + k,
					color,
					broken,
					stuff: what.stuff,
					skin: what.skin,
					skinColor,
					thin: what.thin,
					open: 0,
					shade: 1,
					sag: false,
					post: false,
					lie,
					out,
					turn,
					size: new THREE.Vector3(2 * (turn ? h[lie.u] : h.x), 2 * h.y, 2 * (turn ? h[lie.n] : h.z)),
					inner: def.kind === "floor" || def.kind === "partition" ? lie.n : null,
					laid: destruction.masonry?.laid(first + k) ?? false,
					parts: null,
					pieces: null,
					spares: [],
					from: isWindow ? spares.windows : spares.solid,
					glassGone: false,
				};
				slotOf[k] = slots.length;
				slots.push(slot);
			}
			const box = new THREE.Box3(
				new THREE.Vector3(structure.center.x - structure.size.x / 2, 0, structure.center.z - structure.size.z / 2),
				new THREE.Vector3(
					structure.center.x + structure.size.x / 2,
					tallest(structure),
					structure.center.z + structure.size.z / 2,
				),
			);
			const round = new THREE.Box3();
			for (const { chunk } of slots) {
				const { center: c, half: h } = destruction.def(chunk);
				round.expandByPoint(this.p.set(c.x - h.x, c.y - h.y, c.z - h.z));
				round.expandByPoint(this.p.set(c.x + h.x, c.y + h.y, c.z + h.z));
			}
			round.expandByScalar(HANGS);
			const hiding = fittings.filter((f) => isOutside(f.def.fitting) && OUTSIDE[f.def.fitting].hides);
			const reach = box.clone();
			for (const { def } of hiding) {
				const h = new THREE.Vector3(def.half.x, def.half.y, def.half.z);
				reach.union(
					new THREE.Box3().setFromCenterAndSize(this.p.copy(def.center as THREE.Vector3), h.multiplyScalar(2)),
				);
			}
			const beside = neighbours(structure);
			const ends: BuildingMeshes["ends"] = beside.map(() => []);
			for (const [k, list] of beside.entries()) {
				for (const { chunk, side } of list) (ends[chunk] as { chunk: number; side: number }[]).push({ chunk: k, side });
			}
			const building: BuildingMeshes = {
				structure,
				solid,
				windows,
				slots,
				beside,
				ends,
				slotOf,
				first,
				box,
				round,
				falls: false,
				hiding,
				reach,
				cut: new Float32Array(slots.length),
				cutting: false,
				fittings,
				open: false,
				shell,
				all: nSolid,
				spares,
				uncut: new Set(),
			};
			this.buildings.push(building);
			for (const slot of slots) this.place(building, slot, 0);
			first += structure.chunks.length;
		}
		this.shut();
		this.whole = new Uint8Array(first).fill(1);
		this.falling = new Uint8Array(first);
		this.brokeAt = new Float32Array(first);
		// Rubble: the pieces of every loose chunk, whichever building it fell from, in a few shapes.
		// (No two pieces of a chunk are the same shape, so no shape is ever needed more often than there are loose chunks.)
		for (let shape = 0; shape < SHAPES; shape++) {
			const mesh = new THREE.InstancedMesh(fractured(shape + 1), rubbleMat, Math.min(first, SMASH.maxLoose) + 1);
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
			for (const { mesh, base } of [b.spares.solid, b.spares.windows]) {
				for (let k = base; k < mesh.instanceMatrix.count; k++) this.lay(mesh, k, this.hidden, this.tint.set(1, 1, 1));
			}
		}
		this.showExtras(false);
	}

	/** What isn't drawn until something breaks, drawn once (at no size) before the first fight: see `GameView.warmUp`. */
	showExtras(on: boolean): void {
		for (const { solid, windows, spares } of this.buildings) {
			spares.windows.mesh.count = on ? 1 : spares.windows.top;
			for (const m of [solid, windows, spares.windows.mesh]) drawnFor(m, true, true);
		}
		this.ground?.showExtras(on);
		this.wallView?.showExtras(on);
	}

	/** Where instance `k` of a building's mesh is, and its colour. (Only what's changed is sent: see `uploads.ts`.) */
	private lay(mesh: THREE.InstancedMesh, k: number, m: THREE.Matrix4, color?: THREE.Color): void {
		mesh.setMatrixAt(k, m);
		changed(mesh.instanceMatrix, k, 1);
		if (!color) return;
		mesh.setColorAt(k, color);
		changed(mesh.instanceColor as THREE.InstancedBufferAttribute, k, 1);
	}

	/**
	 * Draw a chunk where it stands in its building, cut away for the camera by
	 * `cut` (0: whole, 1: gone). A post that's cracked is only the dark heart of
	 * one: see `crazed`.
	 */
	private place(b: BuildingMeshes, slot: Slot, cut: number): void {
		const { center, half } = this.destruction.def(slot.chunk);
		const size = 1 - cut;
		this.q.identity();
		this.p.set(center.x, center.y, center.z);
		if (slot.post && !slot.sag) {
			const core = 2 * size * POST_CORE;
			this.m.compose(this.p, this.q, this.s.set(half.x * core, half.y * 2 * size, half.z * core));
			this.lay(slot.mesh, slot.index, this.m, this.tint.copy(slot.color).multiplyScalar(slot.shade));
			return;
		}
		this.drawChunk(b, slot, size, slot.sag);
	}

	/**
	 * Draw a chunk as part of its building's meshes with its middle at `p`,
	 * turned by `q` from how it was built (`moved`, unless it's still there as
	 * it was). Whole, it's its own instance of its mesh. With a gap beside it,
	 * or bricks out of it, it's a spare instance for each box of what's left.
	 * With nothing under it any more, it hangs out of true. `away`: it's on its
	 * way down.
	 */
	private drawChunk(b: BuildingMeshes, slot: Slot, size: number, moved: boolean, away = false): void {
		const c = this.destruction.def(slot.chunk).center;
		const { mesh, rest, from } = slot;
		this.tint.copy(slot.color).multiplyScalar(slot.shade);
		if (slot.sag) {
			// (With nothing under it any more it hangs out of true; a floor sags.)
			const r = (n: number) => steady((slot.chunk + 1) * 13 + n) - 0.5;
			const flat = slot.lie.n === "y";
			this.p.add(this.o.set(0, flat ? -0.07 - 0.08 * (r(4) + 0.5) : -0.03, 0).applyQuaternion(this.q));
			this.q.multiply(this.qf.setFromEuler(this.e.set(r(1) * 0.2, r(2) * (flat ? 0.03 : 0.2), r(3) * 0.2)));
		}
		const pieces = this.sparesFor(b, slot) ? slot.pieces : null;
		if (!pieces) {
			this.lay(mesh, slot.index, this.block(slot, this.p, this.q, size), this.tint);
			if (moved) rest.moved(slot.index, this.q, c, this.p, slot.inner, away);
			else rest.still(slot.index);
			return;
		}
		this.lay(mesh, slot.index, this.hidden);
		const { u, v } = slot.lie;
		for (const [j, k] of slot.spares.entries()) {
			const piece = pieces[j] as Piece;
			this.o
				.set(piece.center.x - c.x, piece.center.y - c.y, piece.center.z - c.z)
				.applyQuaternion(this.q)
				.add(this.p);
			this.qb.copy(this.q);
			if (piece.turn) {
				// (In the plane of the wall: from along it toward up it.)
				this.axis
					.set(u === "x" ? 1 : 0, 0, u === "z" ? 1 : 0)
					.cross(this.pf.set(0, v === "y" ? 1 : 0, v === "z" ? 1 : 0));
				this.qb.multiply(this.qf.setFromAxisAngle(this.axis, piece.turn));
			}
			this.s.set(piece.half.x * 2 * size, piece.half.y * 2 * size, piece.half.z * 2 * size);
			this.lay(from.mesh, k, this.m.compose(this.o, this.qb, this.s), this.tint);
			if (moved) from.rest.moved(k, this.q, c, this.p, slot.inner, away);
			else from.rest.still(k, slot.inner);
		}
	}

	/** Where a loose chunk is, between the simulation's last two ticks: into `p` and `q`. */
	private pose(i: number, alpha: number): void {
		const { now, before: was } = this.destruction;
		const o = i * 7;
		const lerp = (k: number) => (was[o + k] as number) + ((now[o + k] as number) - (was[o + k] as number)) * alpha;
		this.p.set(lerp(0), lerp(1), lerp(2));
		// (It lies on the ground as it is: down in a crater, if that's where it fell. However it lies, its underside is
		// about this far below its middle.)
		const size = this.destruction.size(i);
		const under = 0.9 * Math.max(size.x, size.y, size.z);
		if (this.terrain) this.p.y += this.terrain.settleHard(this.p.x, this.p.z, this.p.y - under);
		this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
		this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
		this.q.slerp(this.qb, alpha);
	}

	/**
	 * A chunk on its way down as part of a section: the block of the building
	 * it was, windows and all (or, a wall with bricks out of it, what's left of
	 * it), until that lands and breaks up.
	 */
	private fall(b: BuildingMeshes, slot: Slot, alpha: number): void {
		this.pose(slot.chunk, alpha);
		this.drawChunk(b, slot, 1, true, true);
	}

	/** A block's own instance, whole, at `p` and turned by `q` from how it was built. */
	private block(slot: Slot, p: THREE.Vector3, q: THREE.Quaternion, size = 1): THREE.Matrix4 {
		this.qb.copy(q);
		if (slot.turn) this.qb.multiply(slot.turn);
		return this.m.compose(p, this.qb, this.s.copy(slot.size).multiplyScalar(size));
	}

	/**
	 * A spare instance for each box of what's left of a block (`Slot.pieces`),
	 * or whether there are: without enough of them it's drawn whole (but a wall
	 * with bricks out of it: as many as there are).
	 */
	private sparesFor(b: BuildingMeshes, slot: Slot): boolean {
		const sp = slot.from;
		const mesh = sp.mesh;
		const want = slot.pieces?.length ?? 0;
		while (slot.spares.length > want) {
			const k = slot.spares.pop() as number;
			this.lay(mesh, k, this.hidden);
			sp.free.push(k);
		}
		while (slot.spares.length < want) {
			const k = sp.free.pop() ?? (sp.top < mesh.instanceMatrix.count ? sp.top++ : -1);
			if (k < 0) {
				if (slot.laid) break;
				slot.pieces = null;
				return this.sparesFor(b, slot);
			}
			slot.spares.push(k);
		}
		if (mesh !== b.solid) mesh.count = sp.top;
		else if (b.open) mesh.count = Math.max(b.all, sp.top);
		return want > 0;
	}

	/** A chunk isn't drawn in its building any more (it has broken away): none of its instances is. */
	private remove(b: BuildingMeshes, slot: Slot): void {
		slot.pieces = null;
		this.sparesFor(b, slot);
		this.lay(slot.mesh, slot.index, this.hidden);
	}

	/** Walls laid in brick that have lost bricks since they were last drawn: drawn as what's left of them. */
	private relay(b: BuildingMeshes): void {
		const d = this.destruction;
		for (const [k, slot] of b.slots.entries()) {
			if (!slot.laid) continue;
			if (!slot.glassGone && d.masonry?.paneBroken(slot.chunk)) {
				// A window broken: its glass thrown, out of the wall the way the wall looks (from where it is, come down with it).
				slot.glassGone = true;
				this.glass(d.def(slot.chunk), b.structure.center, this.pf.fromArray(d.now, slot.chunk * 7));
			}
			const stands = d.state(slot.chunk) === INTACT;
			if (!stands && !d.joined(slot.chunk)) continue;
			const parts = d.parts(slot.chunk);
			if (parts === slot.parts) continue;
			slot.parts = parts;
			slot.pieces = parts && setBack(parts, d.def(slot.chunk), b.structure, slot.out);
			this.open(b);
			// (On its way down, it's drawn where it is every frame: see `fall`.)
			if (stands) this.place(b, slot, b.cut[k] as number);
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
			if (this.terrain) this.p.y += this.terrain.settleHard(this.p.x, this.p.z, this.p.y - h.y);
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
	 * A chunk has just broken away: the ones still standing beside it end there
	 * now as they broke from it (see `ragged.ts`), and are left darker for it.
	 */
	private fray(b: BuildingMeshes, gone: Slot): void {
		const d = this.destruction;
		const section = d.sectionOf(gone.chunk);
		for (const { chunk, side } of b.beside[gone.chunk - b.first] ?? []) {
			const slot = b.slots[b.slotOf[chunk] as number];
			// (Brickwork shows its break brick by brick.)
			if (!slot || slot.laid || d.state(slot.chunk) !== INTACT) continue;
			slot.open |= side;
			this.frayed.add(slot);
		}
		if (section < 0 || gone.laid) return;
		// Part of a section on its way down: it's broken off too, wherever what's beside it isn't coming with it.
		for (const { chunk, side } of b.ends[gone.chunk - b.first] ?? []) {
			if (d.sectionOf(b.first + chunk) !== section) gone.open |= side;
		}
		if (gone.open) this.frayed.add(gone);
	}

	/**
	 * What's left of a building's blocks that have lost one beside them since
	 * last time: those that stand first, since they'll be there to be seen long
	 * after the others have landed (and any that had to be left whole before,
	 * now that there may be spares for them again).
	 */
	private mend(b: BuildingMeshes, alpha: number): void {
		const d = this.destruction;
		for (const slot of b.uncut) {
			if (left(slot.from) < ENOUGH) continue;
			b.uncut.delete(slot);
			this.frayed.add(slot);
		}
		if (this.frayed.size === 0) return;
		const cut = (slot: Slot) => ragged(d.def(slot.chunk), b.structure, slot.open, slot.out, slot.chunk);
		for (const slot of this.frayed) {
			if (d.state(slot.chunk) !== INTACT) continue;
			const pieces = cut(slot);
			slot.pieces = pieces;
			slot.shade = Math.min(slot.shade, scarred(slot));
			this.place(b, slot, b.cut[b.slotOf[slot.chunk - b.first] as number] as number);
			if (pieces && !slot.pieces) b.uncut.add(slot);
		}
		for (const slot of this.frayed) {
			if (!d.joined(slot.chunk)) continue;
			slot.shade = Math.min(slot.shade, scarred(slot));
			const { mesh, base } = slot.from;
			if (left(slot.from) < SPARES_RAGGED.kept * (mesh.instanceMatrix.count - base)) continue;
			slot.pieces = cut(slot);
			this.fall(b, slot, alpha);
		}
		this.frayed.clear();
	}

	/**
	 * A chunk that has lost its support and hasn't yet come down is drawn
	 * cracked and hanging out of true: the wall over a hole leans, the floor
	 * with its walls gone sags, for the moment before it goes. So is a post
	 * that's cracked, until the blow that breaks it.
	 */
	private hang(b: BuildingMeshes): void {
		const d = this.destruction;
		for (const [k, slot] of b.slots.entries()) {
			if (slot.sag || d.state(slot.chunk) !== INTACT) continue;
			const hangs = d.failing(slot.chunk);
			if (!hangs && (slot.post || !d.cracked(slot.chunk))) continue;
			slot.sag = hangs;
			slot.post = true;
			slot.shade = hangs ? scarred(slot) : 0.25;
			this.place(b, slot, b.cut[k] as number);
		}
	}

	/**
	 * Every building shut: only its shell is drawn, with what's on the outside
	 * of it, and of all the furniture only the street doors. What is in a
	 * building can't be seen until it is
	 * opened, so it isn't drawn until then: `open` gives each piece of
	 * furniture its place in its mesh, and draws the floors and inner walls.
	 * (Nothing is made for it. The meshes are there, and drawn, from the start.)
	 */
	private shut(): void {
		this.furniture.mesh.count = 1;
		this.street.mesh.count = 1;
		for (const f of this.fittings) {
			if (f.pane >= 0 && f.shown !== 0) this.panes?.show(f.pane, true);
			f.index = -1;
			f.shown = 0;
			f.cut = 0;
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
		const { mesh, dress } = f.on;
		f.index = mesh.count;
		mesh.count += f.parts.length;
		const h = f.def.half;
		const along = (f.def.turn ?? 0) % 2 === 0;
		for (const [k, part] of f.parts.entries()) {
			dress.paint(f.index + k, partColour(part, f.tint, this.tint));
			// (What it's made of, at its size: the fitting's, times the part's share of it. And whose room's light it's in.)
			this.s.setFromMatrixScale(part.place);
			const sx = this.s.x * (along ? h.x : h.z) * 2;
			const sz = this.s.z * (along ? h.z : h.x) * 2;
			dress.set(f.index + k, part.made, sx, this.s.y * h.y * 2, sz, f.on === this.street ? null : f.home);
		}
		if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		this.stand(f);
	}

	/** Stand a fitting where it belongs (down in a crater, if one has been dug under it). */
	private stand(f: Fitting): void {
		if (f.index < 0) return;
		this.put(f, f.cut >= 1 ? this.hidden : this.placeOf(f, 1 - f.cut));
		f.shown = 0;
	}

	/** Where a fitting stands, turned as it is and at its size, or a share of that (in `m`). */
	private placeOf(f: Fitting, size = 1): THREE.Matrix4 {
		const c = f.def.center;
		const h = f.def.half;
		const turn = f.def.turn ?? 0;
		const along = turn % 2 === 0;
		let y = c.y;
		// (A sheet of glass is held by its posts, whatever becomes of the ground.)
		if (f.grounded && f.pane < 0 && this.terrain) y += this.terrain.settleHard(c.x, c.z, c.y - h.y);
		return this.m.compose(
			this.p.set(c.x, y, c.z),
			this.q.setFromAxisAngle(this.o.set(0, 1, 0), (turn * Math.PI) / 2),
			this.s.set((along ? h.x : h.z) * 2, h.y * 2, (along ? h.z : h.x) * 2).multiplyScalar(size),
		);
	}

	/** Each of a fitting's boxes, with the whole of it at `whole`; or, knocked over, as its wreck, without the paper that was on it. */
	private put(f: Fitting, whole: THREE.Matrix4, bare = false): void {
		const { mesh } = f.on;
		for (const [k, part] of (bare ? f.wreck : f.parts).entries()) {
			const gone = bare && part.sheets !== null;
			mesh.setMatrixAt(f.index + k, gone ? this.hidden : this.part.multiplyMatrices(whole, part.place));
		}
		mesh.instanceMatrix.needsUpdate = true;
	}

	/** Furniture follows the simulation: standing where it was put, flying and tumbling once knocked, gone once it's flattened or cleared. */
	private furnish(alpha: number): void {
		const d = this.destruction;
		const dug = this.terrain ? this.terrain.version : 0;
		const redig = dug !== this.dug;
		this.dug = dug;
		for (const f of this.fittings) {
			const state = d.state(f.chunk);
			if (state === FITTED || state === INTACT) {
				if (f.shown !== 0 || (redig && f.grounded)) this.stand(f);
				continue;
			}
			// (Knocked or flattened: a door off its hinges, or something reached it. The building is open. But not for the
			// loss of a drainpipe.)
			if (f.index < 0 || !(f.def.outside || (this.buildings[f.home] as BuildingMeshes).open)) {
				this.open(this.buildings[f.home] as BuildingMeshes);
			}
			// (Just now: bits of it fly. And where it went to pieces as it landed: what it was made of.)
			if (f.shown === 0) this.splinter(f, f.def.center);
			else if (f.shown === 1 && d.inPieces(f.chunk)) this.staved(f);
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
			// (Off the outside of a building, it's drawn as the wreck of it is.)
			const h = d.size(f.chunk);
			const turn = f.def.turn ?? 0;
			const along = turn % 2 === 0;
			this.p.set(lerp(0), lerp(1), lerp(2));
			if (this.terrain) this.p.y += this.terrain.settleHard(this.p.x, this.p.z, this.p.y - 0.45);
			this.q.set(was[o + 3] as number, was[o + 4] as number, was[o + 5] as number, was[o + 6] as number);
			this.qb.set(now[o + 3] as number, now[o + 4] as number, now[o + 5] as number, now[o + 6] as number);
			this.q.slerp(this.qb, alpha);
			this.q.multiply(this.turned.setFromAxisAngle(this.o.set(0, 1, 0), (turn * Math.PI) / 2));
			this.m.compose(this.p, this.q, this.s.set((along ? h.x : h.z) * 2, h.y * 2, (along ? h.z : h.x) * 2));
			this.put(f, this.m, true);
			f.shown = 1;
		}
	}

	/** What a building at (or by) a point is made of, as a colour: for the bits that fly off it. */
	colorAt(point: Readonly<Vec3>, out: THREE.Color): THREE.Color {
		for (const b of this.buildings) {
			if (b.box.distanceToPoint(this.p.set(point.x, Math.min(point.y, b.box.max.y), point.z)) < 2.5) {
				return out.setHex(coloursOf(b.structure).wall).multiplyScalar(0.8);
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

	/** A window broken (`def`, one of its chunks, now at `at`): its glass, out of the wall away from the building, to the street. */
	private glass(def: ChunkDef, building: Readonly<{ x: number; z: number }>, at: Readonly<Vec3> = def.center): void {
		if (this.already) return;
		const alongX = def.half.x > def.half.z;
		if (!this.debris) {
			this.onGlass?.(at, alongX, building);
			return;
		}
		const out = alongX ? Math.sign(def.center.z - building.z) || 1 : Math.sign(def.center.x - building.x) || 1;
		this.spray.set(alongX ? 0 : out * 0.7, 0.1, alongX ? out * 0.7 : 0);
		this.bits.setHex(0x7c8f92);
		this.debris.burst(at, this.spray, 12, 3.5, 0.06, this.bits, 1, "glass");
	}

	/**
	 * A chunk gone to dust (see SMASH.rubble): its grit and a few chips fall
	 * where it was, in what it's made of (so a wall coming down leaves a spread
	 * of fine stuff about its rubble, as one does), and a little of its face.
	 */
	private dust(slot: Slot, at: Readonly<Vec3>, half: Readonly<Vec3>): void {
		if (this.already) return;
		if (!this.debris) {
			this.onDust?.(at, half);
			return;
		}
		// (By how much there was of it: a piece of wall, a metre square and half a metre thick, is half a cubic metre.)
		const much = Math.min(1.6, (8 * half.x * half.y * half.z) / 0.5);
		const still = this.spray.set(0, 0, 0);
		// (Brick breaks into pieces of brick, not into bits of wall.)
		const stuff = slot.stuff === "brick" ? "clay" : slot.stuff;
		// (And steel tears into strips.)
		const long = stuff === "metal" ? 1 : 0;
		this.bits.copy(slot.broken);
		this.debris.burst(at, still, Math.round(2 + 7 * much), 1.4, 0.12, this.bits, long, stuff);
		this.debris.burst(at, still, Math.round(2 + 6 * much), 1.1, 0.05, this.bits.multiplyScalar(1.15), long, stuff);
		if (slot.skin !== slot.stuff) {
			this.bits.copy(slot.skinColor);
			this.debris.burst(at, still, Math.round(1 + 4 * much), 1.2, 0.1, this.bits, long, slot.skin);
		}
	}

	/** A chunk has come down, come away or been knocked out: that much more for the dust to come off. */
	private dusty(how: CloudKind, b: BuildingMeshes, slot: Slot): void {
		if (this.already) return;
		const { center, palette } = b.structure;
		const [x, y, z] = this.destruction.now.subarray(slot.chunk * 7) as unknown as [number, number, number];
		const made = madeFrom(this.destruction.def(slot.chunk), palette);
		this.broken[how].push({ x, y, z, homeX: center.x, homeZ: center.z, made });
	}

	/** A sheet of glass broken, that stood in the street: all of it, from its head to its foot. */
	private shards(f: Fitting): void {
		this.panes?.show(f.pane, false);
		const { center: c, half: h } = f.def;
		const home = (this.buildings[f.home] as BuildingMeshes).structure.center;
		for (const up of [-0.6, 0, 0.6]) this.glass(f.def, home, { x: c.x, y: c.y + up * h.y, z: c.z });
	}

	/** The papers on a rack or a stall as it's knocked: each comes away from where it was, and drifts down. */
	private scatter(f: Fitting): void {
		const debris = this.debris;
		if (!debris) return;
		const whole = this.placeOf(f);
		for (const part of f.parts) {
			if (!part.sheets) continue;
			this.part.multiplyMatrices(whole, part.place).decompose(this.pf, this.qf, this.s);
			// (A sheet, whichever way it was facing, is its two longer sides.)
			const [, across, tall] = [this.s.x, this.s.y, this.s.z].sort((a, b) => a - b) as [number, number, number];
			for (let n = 0; n < part.sheets; n++) {
				const way = Math.random() * Math.PI * 2;
				const speed = 0.6 + 2.4 * Math.random();
				debris.fling({
					x: this.pf.x,
					y: this.pf.y + 0.03 * n,
					z: this.pf.z,
					vx: Math.cos(way) * speed,
					vy: 0.8 + 2.4 * Math.random(),
					vz: Math.sin(way) * speed,
					size: across,
					long: tall / across,
					flat: PAPER.flat,
					spin: 3 + 6 * Math.random(),
					float: PAPER.falls * (0.7 + 0.6 * Math.random()),
					color: this.bits.copy(part.color).multiplyScalar(0.85 + 0.25 * Math.random()),
					stuff: part.made,
				});
			}
		}
	}

	/** A tank that has gone to pieces where it came down: its staves and its hoops, thrown about. */
	private staved(f: Fitting): void {
		const [x, y, z] = this.destruction.now.subarray(f.chunk * 7) as unknown as [number, number, number];
		for (let k = 0; k < 4; k++) this.splinter(f, { x, y: y - 0.3 + 0.2 * k, z });
	}

	/**
	 * A piece of furniture knocked loose or flattened: bits of what it's made of (splinters, scraps of cloth) fly off
	 * it, and the papers on it.
	 */
	private splinter(f: Fitting, at: Readonly<Vec3>): void {
		if (f.pane >= 0) {
			this.shards(f);
			return;
		}
		if (this.already) return;
		this.scatter(f);
		if (!this.debris) return;
		const h = f.def.half;
		const much = Math.min(1.5, (8 * h.x * h.y * h.z) / 0.4);
		const seen: Stuff[] = [];
		for (const part of f.parts) {
			if (seen.includes(part.made)) continue;
			seen.push(part.made);
			partColour(part, f.tint, this.bits);
			// (Out in the street, what's painted is sheet steel.)
			const strips = part.made === "wood" || part.made === "metal" || (part.made === "paint" && f.street);
			this.debris.burst(
				at,
				this.spray.set(0, 0.3, 0),
				Math.round(3 + 8 * much),
				2.5,
				0.08,
				this.bits,
				strips ? 1 : 0,
				part.made,
			);
			if (seen.length === 2) break;
		}
	}

	/** Is there a whole wall or a floor between the ear and a sound (see `walled`)? */
	walled(ear: Readonly<Vec3>, p: Readonly<Vec3>): boolean {
		return walled((a, b) => this.destruction.between(a, b), ear, p);
	}

	/** Is there rubble lying here to step on? */
	rubbleAt(p: Readonly<Vec3>): boolean {
		const d = this.destruction;
		for (let i = 0; i < d.count; i++) {
			if (d.state(i) !== LOOSE) continue;
			const [x, y, z] = d.now.subarray(i * 7, i * 7 + 3) as unknown as [number, number, number];
			if (Math.abs(x - p.x) < 0.4 && Math.abs(z - p.z) < 0.4 && Math.abs(y - p.y) < 0.6) return true;
		}
		return false;
	}

	/**
	 * How much of the straight line from one point to another is clear of
	 * standing walls: 1 for all of it, less for the share of the way to the
	 * first chunk still in its building, or to the wall round the block.
	 * (Holes are holes: what's broken away is no longer in the way. Nor is a
	 * sheet of glass in the street, nor the slim posts it stands between; nor
	 * a drainpipe. An awning is, for as long as it's up: it would fill the
	 * picture. But it's no ceiling: `built`, only the building counts.) The
	 * camera keeps to the near side of walls by this.
	 */
	clearTo(from: Readonly<Vec3>, to: Readonly<Vec3>, built = false): number {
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
		const misses = ({ min: lo, max: hi }: THREE.Box3) =>
			enters(
				from,
				dx,
				dy,
				dz,
				(lo.x + hi.x) / 2,
				(lo.y + hi.y) / 2,
				(lo.z + hi.z) / 2,
				(hi.x - lo.x) / 2,
				(hi.y - lo.y) / 2,
				(hi.z - lo.z) / 2,
				true,
			) >= clear;
		for (const b of this.buildings) {
			if (misses(b.reach)) continue;
			for (const { chunk, def } of b.hiding) {
				if (built || d.state(chunk) !== FITTED) continue;
				const { center: c, half: h } = def;
				clear = Math.min(clear, enters(from, dx, dy, dz, c.x, c.y, c.z, h.x, h.y, h.z, false));
			}
			if (misses(b.box)) continue;
			for (const slot of b.slots) {
				if (d.state(slot.chunk) !== INTACT) continue;
				const def = d.def(slot.chunk);
				if (def.kind === "column" && def.half.x < SLIM) continue;
				// (A wall with bricks out of it: what's left of it.)
				for (const box of (slot.laid && d.parts(slot.chunk)) || [def]) {
					const c = box.center;
					const h = box.half;
					clear = Math.min(clear, enters(from, dx, dy, dz, c.x, c.y, c.z, h.x, h.y, h.z, false));
				}
			}
		}
		return clear;
	}

	/**
	 * What hides somebody from a film's camera that isn't a wall, nor one of the street's things: what lies loose of a
	 * building, and what stands in the rooms of any that's been opened, if it's big enough to (see `BULKY`). Each as its
	 * middle and half the upright box it fits in.
	 */
	clutter(each: (middle: Readonly<Vec3>, half: Readonly<Vec3>) => void): void {
		const { now, before } = this.destruction;
		const bulky = (h: Readonly<Vec3>) => Math.max(h.x, h.y, h.z) >= BULKY.half;
		for (const i of this.destruction.strays) {
			const h = this.destruction.size(i);
			if (!bulky(h)) continue;
			const o = i * 7;
			const was = this.o.fromArray(before, o);
			if (this.p.fromArray(now, o).distanceTo(was) > BULKY.moves) continue;
			const e = this.m.makeRotationFromQuaternion(this.q.fromArray(now, o + 3)).elements;
			const reach = (k: 0 | 1 | 2) =>
				Math.abs(e[k] as number) * h.x + Math.abs(e[k + 4] as number) * h.y + Math.abs(e[k + 8] as number) * h.z;
			each(this.p, this.s.set(reach(0), reach(1), reach(2)));
		}
		for (const b of this.buildings) {
			if (!b.open) continue;
			for (const { chunk, def } of b.fittings)
				if (!def.outside && bulky(def.half) && this.destruction.state(chunk) === FITTED) each(def.center, def.half);
		}
	}

	/** Does the sun get to a point (`to`: which way it is), past what's standing? For what isn't drawn with its shadow. */
	sunned(x: number, y: number, z: number, to: Readonly<Vec3>): boolean {
		const d = this.destruction;
		const from = { x, y, z };
		const [dx, dy, dz] = [to.x * SUN_REACH, to.y * SUN_REACH, to.z * SUN_REACH];
		const through = ({ center: c, half: h }: Readonly<Rect>) =>
			enters(from, dx, dy, dz, c.x, c.y, c.z, h.x, h.y, h.z, true) < 1;
		if (this.city.blocks.some((w) => w.kind === "wall" && through(w))) return false;
		for (const b of this.buildings) {
			b.box.getCenter(this.p);
			b.box.getSize(this.s).multiplyScalar(0.5);
			if (!through({ center: this.p, half: this.s })) continue;
			for (const slot of b.slots) {
				if (d.state(slot.chunk) === INTACT && through(d.def(slot.chunk))) return false;
			}
		}
		return true;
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
				const { x, y, z } = this.destruction.def(slot.chunk).center;
				const built = this.block(slot, this.p.set(x, y, z), this.q.identity()).elements;
				const from = slot.index * 16;
				const now = slot.mesh.instanceMatrix.array.subarray(from, from + 16);
				if (built.some((e, k) => Math.abs(e - (now[k] as number)) > 0.01)) n++;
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
				slot.open = 0;
				slot.shade = 1;
				slot.sag = false;
				slot.post = false;
				slot.glassGone = false;
				slot.parts = null;
				slot.pieces = null;
				this.place(b, slot, 0);
			}
			b.cut.fill(0);
			b.cutting = false;
			for (const sp of [b.spares.solid, b.spares.windows]) {
				sp.free.length = 0;
				sp.top = sp.base;
			}
			b.spares.windows.mesh.count = 0;
			b.uncut.clear();
		}
		this.frayed.clear();
		this.whole.fill(1);
		this.falling.fill(0);
		this.brokeAt.fill(0);
		this.seen = -1;
		this.already = true;
		if (this.bricks) {
			for (let k = 0; k < this.bricksDrawn; k++) this.bricks.setMatrixAt(k, this.hidden);
			this.bricks.count = 1;
			this.bricks.instanceMatrix.needsUpdate = true;
			this.bricksDrawn = 0;
		}
		this.shut();
	}

	/** The canopies' lights, with the street's own lamps (see `CanopyLights.lampsAt`): how many are lit of them all. */
	lampsAt(heads: readonly LampHead[], lamps: number, lit: number): number {
		return this.lights.lampsAt(heads, lamps, lit);
	}

	/**
	 * Follow the simulation: loose chunks move (between the last two ticks),
	 * cleared ones vanish. A building between the camera and any of
	 * `fighters` is cut open so they stay in view. (Only the side-on view
	 * asks for that, for whoever it has lost behind one with nowhere better to
	 * go: the view from behind the player passes none, and leaves them whole.)
	 */
	update(alpha: number, camera: THREE.Camera, fighters: readonly Vec3[], dt: number): void {
		this.ground?.update();
		this.lights.update(this.destruction);
		this.wallView?.update();
		this.clock += dt;
		for (const kind of Object.values(this.broken)) kind.length = 0;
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
			b.falls = false;
			for (const slot of b.slots) {
				const state = d.state(slot.chunk);
				if (state === INTACT) {
					if (slot.post && !slot.sag) this.crazed(b, slot);
					continue;
				}
				const i = slot.chunk;
				const away = this.whole[i] === 1;
				if (away) {
					this.whole[i] = 0;
					this.fray(b, slot);
				}
				if (d.joined(i)) {
					if (away) this.dusty("away", b, slot);
					this.falling[i] = 1;
					b.falls = true;
					this.fall(b, slot, alpha);
					continue;
				}
				if (away || this.falling[i]) {
					// Out of the wall (or down, with the section it was part of) it isn't a neat block any more: it's drawn
					// as rubble (below), or not at all.
					this.dusty(this.falling[i] ? "landed" : "broke", b, slot);
					this.falling[i] = 0;
					this.brokeAt[i] = this.already ? LONG_AGO : this.clock;
					this.remove(b, slot);
					const def = d.def(i);
					const at = this.pf.fromArray(d.now, i * 7);
					// (A window: its glass thrown, as it goes. Laid in brick, it was thrown as the pane broke.)
					if (def.kind === "window" && !slot.glassGone) {
						slot.glassGone = true;
						this.glass(def, b.structure.center, at);
					}
					// (Gone to dust: its grit and chips, where it is.)
					if (state === GONE) this.dust(slot, at, def.half);
				}
				if (state === GONE) continue;
				this.pose(i, alpha);
				this.shatter(slot, d.size(i), 1 - Math.exp(-4 * (this.clock - (this.brokeAt[i] as number))));
			}
			this.mend(b, alpha);
			this.cutAway(b, camera, fighters, dt);
			this.look(b);
		}
		this.already = false;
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
	 * Draw a building only if it can be in the picture, or its shadow can. (All of it, while any of it's coming down:
	 * that can land anywhere.)
	 */
	private look(b: BuildingMeshes): void {
		const seen = b.falls || this.picture.seesBox(b.round);
		const shade = seen || this.picture.seesBox(b.round, true);
		drawnFor(b.solid, seen, shade);
		drawnFor(b.windows, seen, shade);
		drawnFor(b.spares.windows.mesh, seen, shade);
	}

	/**
	 * A post that's cracked: in pieces, but standing, each hardly out of its place, with the dark of it in the breaks.
	 * (They're still in its paint, where that hasn't flaked off.)
	 */
	private crazed(b: BuildingMeshes, slot: Slot): void {
		const { center, half } = this.destruction.def(slot.chunk);
		this.p.set(center.x, center.y, center.z);
		this.q.identity();
		if (b.structure.palette === "steel") this.shatter(slot, half, POST_APART, coloursOf(b.structure).wall, "paint");
		else this.shatter(slot, half, POST_APART, b.structure.open ? POST_PAINT.canopy : POST_PAINT.hall);
	}

	/**
	 * Draw a loose chunk (at `p`, turned by `q`) as the pieces it broke into:
	 * split once across each of its two longer sides, at places of its own.
	 * The pieces tumble together, as the one body they are in the simulation,
	 * and work `apart` (0 to 1) from each other as they go, so what lands is a
	 * few lumps of rubble lying askew and not a block. (Still in its `paint`, on
	 * `under`: a post that's cracked and stands.)
	 */
	private shatter(slot: Slot, half: Readonly<Vec3>, apart: number, paint?: number, under: Stuff = "render"): void {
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
			const stuff = paint !== undefined ? under : j === 0 ? slot.skin : slot.stuff;
			this.shade.copy(j === 0 ? slot.skinColor : slot.broken).multiplyScalar(0.8 + 0.4 * r(50 + j));
			if (paint !== undefined) this.shade.setHex(paint).multiplyScalar(0.92 + 0.16 * r(50 + j));
			else if (stuff !== "glass") this.shade.lerp(DUST, 0.35 * r(60 + j) ** 2);
			const dress = this.rubbleDress[shape] as Dress;
			dress.paint(n, this.shade);
			dress.set(n, stuff, this.s.x, this.s.y, this.s.z);
		}
	}

	/**
	 * A building between the camera and a fighter is cut away just where it
	 * hides them: the chunks along that line of sight shrink out of the way,
	 * and what stands in its rooms there; and the rest of the building (and
	 * any hole smashed through it) stays.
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
			// (What stands out from it can hide somebody by itself: an awning, over whoever's under it.)
			const hit = this.ray.intersectBox(b.reach, this.p);
			if (hit !== null && hit.distanceTo(cam) < len - 0.3) {
				lines.push({ dx: this.ray.direction.x, dy: this.ray.direction.y, dz: this.ray.direction.z, len });
			}
		}
		if (lines.length === 0 && !b.cutting) return;
		const ease = 1 - Math.exp(-CUT_RATE * dt);
		const hides = ({ center, half }: ChunkDef) =>
			lines.some((l) => {
				const ox = center.x - cam.x;
				const oy = center.y - cam.y;
				const oz = center.z - cam.z;
				const t = ox * l.dx + oy * l.dy + oz * l.dz;
				// Only what's in front of the fighter, not behind them.
				if (t < 0 || t > l.len + 0.4) return false;
				const off = Math.hypot(ox - l.dx * t, oy - l.dy * t, oz - l.dz * t);
				return off < CUT_RADIUS + Math.max(half.x, half.y, half.z) * 0.5;
			});
		/** How far something is cut away now, that was so far a frame ago. */
		const eased = (was: number, want: number) => {
			const now = was + (want - was) * ease;
			return Math.abs(now - want) < 0.02 ? want : now;
		};
		let any = false;
		for (const [k, slot] of b.slots.entries()) {
			if (d.state(slot.chunk) !== INTACT) continue;
			const was = b.cut[k] as number;
			const now = eased(was, hides(d.def(slot.chunk)) ? 1 : 0);
			if (now > 0) any = true;
			if (now === was) continue;
			b.cut[k] = now;
			this.place(b, slot, now);
		}
		for (const f of b.fittings) {
			if (f.shown !== 0 || f.index < 0) continue;
			const now = eased(f.cut, hides(f.def) ? 1 : 0);
			if (now > 0) any = true;
			if (now === f.cut) continue;
			f.cut = now;
			this.stand(f);
		}
		b.cutting = any;
	}

	/** The ground (when it isn't a terrain that craters), what lies beyond the block, and the boundary walls. */
	private buildGround(city: CityDef): void {
		if (city.open?.stands) {
			for (const o of [...barriers(city, this.walls ? WALL_RECESS / 2 : 0), ...stands()]) this.group.add(o);
			return;
		}
		if (city.open) {
			for (const o of plainBeyond(this.terrain?.half ?? 0)) this.group.add(o);
			return;
		}
		if (!this.ground) this.group.add(flatGround(city));
		for (const o of surrounds(city, this.walls ? WALL_RECESS / 2 : 0)) this.group.add(o);
	}

	/** The city beyond the barriers (see `skyline.ts`), and in the sky past it, a far city in the haze. */
	private buildSkyline(city: CityDef): void {
		// (From in the pit there's nothing over the stands but the sky.)
		if (city.open?.stands) return;
		if (city.open) {
			this.group.add(plainSkyline());
			return;
		}
		this.group.add(skyline(city));
		// (The sky's far city stands round this city while it's the one in the scene; out on the plain, none.)
		this.group.addEventListener("added", () => {
			FAR_CITY.value = 1;
		});
		this.group.addEventListener("removed", () => {
			FAR_CITY.value = 0;
		});
	}
}
