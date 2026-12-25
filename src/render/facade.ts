import {
	abs,
	cameraPosition,
	cameraViewMatrix,
	clamp,
	dFdx,
	dFdy,
	Fn,
	float,
	floor,
	fract,
	fwidth,
	If,
	max,
	min,
	mix,
	normalWorld,
	normalWorldGeometry,
	positionWorld,
	reflect,
	sin,
	smoothstep,
	step,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { USE_INDEX } from "../anim/floorDamage";
import { BRICK, INTERIOR, type StructureDef, WALL_THICK } from "../content/city";
import { SEARCH } from "../content/helicopter";
import { FRONTS, SKYLIGHTS } from "../content/outside";
import { GRITTY_KINDS, KINDS, PANE_H, PANE_W, type Palette, SHEETS } from "../paint/walls";
import { Alike, type Ask } from "./alike";
import {
	CEILING,
	coloursOf,
	dressOf,
	FLOORS,
	indoor,
	nameRoll,
	PLASTER,
	pbr,
	SKIRTING,
	SLAB,
	sheeted,
	sheetsFor,
} from "./buildingColours";
import { boardShiftNode, FLOOR_ROUGH, floorLaid, upperFloorMarks } from "./floorDamageNodes";
import { look, muted } from "./look";
import { SET_BACK, setsBack } from "./ragged";
import { builtAt, THIN } from "./rest";
import { ROOF, type RoofUniforms, roofNodes } from "./roofCover";
import { DAY, ROOM_LIGHT, roomFrame, roomLight, roomLit } from "./roomLight";
import { signed, signNodes } from "./shopSigns";
import { type SurfaceKind, surface } from "./surfaces";
import { beaconWash, searchWash, WEATHER } from "./weather";
import { ACROSS, dayNodes, ROOMS, type RoomUniforms, roomNodes, rowAcross } from "./windowRooms";

/**
 * What a building's walls look like: brick in courses, cast concrete, stucco
 * or a glass curtain wall, with a stone band at each floor and windows two
 * chunks tall. A building is still a grid of chunks underneath, but nothing
 * here is drawn chunk by chunk: the wall's pattern is laid out in the world
 * (by where each point of a face is, not by which chunk it belongs to), so it
 * runs unbroken across the joins and the grid doesn't show.
 *
 * Everything is painted once, before the city is built (by src/paint/walls.ts).
 *
 * In a physically based look (the gritty one) every sheet is painted with
 * soot and rain streaks, and beside it a relief sheet laid out the same way:
 * the height of each point (recessed mortar and joins, sills and bands
 * standing proud), turned into normals once, and its roughness. The walls'
 * shader adds grime by where a point is in the world. All of it differs
 * between buildings only in textures and uniforms, so every building's walls
 * are still the same two shader programs.
 */

/** A canvas texture drawn once by `paint`. */
export function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	paint(canvas.getContext("2d") as CanvasRenderingContext2D);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

function kinds(): number {
	return pbr() ? GRITTY_KINDS : KINDS;
}

/** The fine surface laid over each palette's wall up close (the gritty look), and how big its tile is (metres). */
const MICRO: Record<Palette, { kind: SurfaceKind; tile: number; relief: number; colour: number }> = {
	brick: { kind: "brick", tile: 0.7, relief: 0.55, colour: 0.25 },
	concrete: { kind: "concrete", tile: 1.1, relief: 0.4, colour: 0.35 },
	// (Plaster's own surface has hairline cracks, which on a whole building came back every metre: the render is
	// concrete's, finer.)
	stucco: { kind: "concrete", tile: 0.8, relief: 0.45, colour: 0.3 },
	glass: { kind: "concrete", tile: 1.1, relief: 0.08, colour: 0.1 },
	steel: { kind: "paint", tile: 0.9, relief: 0.3, colour: 0.25 },
};

/** By day, how brightly a window in the comic look shows its glass to the room it's in. */
const COMIC_DAY = 0.75;

/** How strong the painted relief is, and the grime laid on in the shader (the gritty look). */
export const GRIME = {
	/** How far a wall's relief tips its normals (1: as baked). */
	relief: 1,
	/** Splashed dirt at the foot of a wall: how dark, and how high (metres). (Paint keeps only this share of it.) */
	splash: 0.95,
	splashHeight: 1.0,
	splashPaint: 0.45,
	/** Moss at the very foot: how much, how high (metres), and its colour. */
	moss: 0.65,
	mossHeight: 0.3,
	mossColor: 0x3d4a27,
	/** Darker in the top of every storey, under the band of the one above. */
	underBand: 0.28,
	/** Dirt run down from every window's sill. */
	underSill: 0.42,
	/** How bright a lamp left on behind a window glows (into the bloom). */
	lamp: 1.1,
};

/** Weathering laid on in the shader (the gritty look), by where a point is, so it never repeats with the sheet. */
export const WEAR = {
	/** A broad cloud of weathering over each building: how far across one of its patches is (metres), and how dark. */
	cloud: 7.3,
	cloudDark: 0.55,
	/**
	 * Damp at the foot of a wall: how high its tide line is (metres, before it wanders), how dark below it, and the salt
	 * along it: in patches, which come round every so far (metres). None of it on glass, which draws up no damp.
	 */
	damp: 0.42,
	dampDark: 0.12,
	salt: 0.15,
	saltPatch: 5.3,
	saltColor: 0xd9d4c8,
	/** Dirt run down from the roof's edge: how dark, and how far down the longest runs (metres). */
	roofRun: 0.4,
	runLength: 3.6,
	/** A concrete building's panels: how much their shades differ. */
	panels: 0.12,
	/** Rusticated render: a groove every this many metres. */
	rustic: 0.42,
	/** Rain: how much darker a wet wall is. */
	wet: 0.16,
};

/** How rough painted steel is (it has a dull shine), and what a roof of it is lined with, as seen from under it. */
const ENAMEL = 0.42;
const LINING = 0xb4b6ac;

/** What a wall is where it has been broken through (the gritty look): rough all over, and dark in its pits. */
export const BROKEN = {
	/** The wall's fine surface, blown up so far (metres to a tile) that its pits and lumps are as big as a fist. */
	tile: 1.1,
	relief: 1.5,
	rough: 0.97,
	/** How bright the bottom of a pit is beside the rest, and how uneven the lumps are. */
	dark: 0.35,
	lumps: 1.1,
	/** Brick: how wide a brick's end is (metres), how unlike each other two are, how far the joints wander, and the mortar. */
	brick: 0.115,
	bricks: 0.5,
	wander: 0.7,
	mortar: 0x6f675c,
} as const;

/** The corners of a window's opening, where little of the sky gets in: how dark they are, and how far out from them (metres). */
export const NOOK = { dark: 0.5, reach: 0.16 } as const;

/**
 * A glass building's front (the gritty look). It's coated, as an office block's is, so it gives back a good share of
 * what's in front of it, more the more it's seen at a slant: seen into, like a window on a dark room, two landmarks
 * were black slabs in the middle of the day. What it gives back is the sky, which is the light's own (so it follows
 * the hour and the weather); and before the sky, across the street, a row of buildings, stood for by blocks each its
 * own height, dark against it. Each pane is a hair out of true, so what's seen in them breaks from one to the next.
 */
export const GLASS = {
	/** Of the light that meets it straight on, how much it gives back. */
	mirror: 0.42,
	/** How far a pane can be out of true (a slope), and how rough a clean one is. */
	tilt: 0.011,
} as const;

/** A building's rooms, by what it's for (homes curtained, offices with blinds). */
function roomUniforms(structure: StructureDef, ask: Ask): RoomUniforms {
	const c = (hex: number) => ask.value(new THREE.Color(indoor(hex)));
	const use = structure.use;
	const homely = use === "home";
	const office = use === "office";
	const rooms = structure.inside ? 1 : 0;
	return {
		wallA: c(office ? 0xd9d8d2 : (PLASTER[0] as number)),
		wallB: c(office ? 0xc8ccd0 : (PLASTER[2] as number)),
		floor: c(FLOORS[use].a),
		ceiling: c(CEILING),
		stuff: c(office ? 0x4c5056 : use === "shop" ? 0x7a6a58 : 0x5a4436),
		dressing: ask.value(
			new THREE.Vector4(homely ? 0.22 : office ? 0.38 : 0.3, homely ? 0.36 : 0, homely ? 0.12 : 0.05, rooms),
		),
	};
}

export interface Facade {
	/** For the building's wall, roof and trim chunks. */
	solid: THREE.MeshStandardNodeMaterial;
	/** For its window chunks. */
	windows: THREE.MeshStandardNodeMaterial;
}

/** Every building's walls, by the look they're made for: drawn by one shader, told what's each one's own. */
const walls = new Map<string, Alike<StructureDef, Facade>>();

/**
 * The two materials a building is drawn with. An instance's colour tints
 * what's drawn: white for a wall chunk (darker once it's cracked), and the
 * roof's or the trim's own colour for those, which are otherwise plain.
 */
export function facade(structure: StructureDef): Facade {
	const { name } = look();
	const all = walls.get(name) ?? new Alike(wallsOf);
	walls.set(name, all);
	return all.of(structure);
}

/**
 * As they're made for one building: whatever of this is that building's own (a number, a colour, a sheet) is asked for
 * through `ask`, and nothing else may differ from one to the next (see `Alike`).
 */
export function wallsOf(structure: StructureDef, ask: Ask): Facade {
	const worn = pbr();
	const grid = structure.grid;
	const colors = coloursOf(structure);
	const dress = dressOf(structure);
	const made = sheetsFor(sheeted(structure.palette), dress.sheet);
	const [wallSheet, windowSheet] = [ask.picture(made.wall), ask.picture(made.windows)];
	const x0 = ask.value(grid.x0);
	const z0 = ask.value(grid.z0);
	const cw = ask.value(grid.cw);
	const cd = ask.value(grid.cd);
	const rowHeight = ask.value(grid.rowHeight);
	const perStorey = ask.value(grid.perStorey);
	const band = ask.value(grid.band);
	const isSteel = structure.palette === "steel";
	// What a chunk is made of, where it shows: its top, its underside and its ends, once its neighbours are gone.
	const core = ask.value(new THREE.Color(colors.wall).multiplyScalar(0.62));

	// Everything here is painted by where it was built: for all that still stands, that's where it is (see `Rest`).
	const { at, before, now, thin, away } = builtAt();
	// (A wall on its way down has come away from its rooms, and from whatever lit them and its signs.)
	const powered = float(1).sub(away);
	// What stands on its roof (see `TopDef`) is everything over that: with walls, an inside and an edge of its own.
	const crown = structure.top;
	const aloft = step(ask.value(crown ? crown.base + 0.002 : 1e6), at.y);
	const wallTop = mix(ask.value(grid.wallTop + 0.02), ask.value((crown?.wallTop ?? 0) + 0.02), aloft);
	// (Worn, the wall's normal is bent by its relief: which way a face looks is the face's own.)
	const face = before(worn ? normalWorldGeometry : normalWorld);
	const facing = abs(face);
	// On a face that looks along x, the columns run along z.
	const sideways = step(0.5, facing.x);
	const upright = float(1).sub(step(0.5, facing.y));
	/** Where a point is on its wall: in columns along it, and in rows up it. */
	const along = mix(at.x.sub(x0).div(cw), at.z.sub(z0).div(cd), sideways);
	const up = at.y.div(rowHeight);
	const wallAt = vec2(along.mul(0.5), up.div(perStorey));
	// (Steel is one colour all over, its roof's edge as well: see `Dress.paint`.)
	const steel = ask.value(isSteel ? 1 : 0);
	const enamel = ask.value(new THREE.Color(colors.wall));
	const wall = mix(wallSheet.sample(wallAt).rgb, enamel, steel);
	// (And the underside of its roof is lined.)
	const flat = mix(core, ask.value(new THREE.Color(muted(LINING))), steel.mul(step(face.y, 0)));

	// Indoors: anything within the space the outer walls enclose (their inner faces, and the whole of every
	// floor slab and wall between rooms) is plaster, skirting, floor and ceiling, laid out in the world like
	// the walls outside. (A building with nothing inside has no such space.)
	const space = structure.inside?.space;
	const edge = 0.07;
	const hollow = (way: "x" | "z", side: 1 | -1) =>
		crown ? crown.center[way] + side * (crown.size[way] / 2 - WALL_THICK + edge) : -side * 1e6;
	const in0 = mix(
		ask.value(new THREE.Vector2(space ? space.min.x - edge : 1e6, space ? space.min.z - edge : 1e6)),
		ask.value(new THREE.Vector2(hollow("x", -1), hollow("z", -1))),
		aloft,
	);
	const in1 = mix(
		ask.value(new THREE.Vector2(space ? space.max.x + edge : -1e6, space ? space.max.z + edge : -1e6)),
		ask.value(new THREE.Vector2(hollow("x", 1), hollow("z", 1))),
		aloft,
	);
	const here = at.xz;
	const indoors = step(in0.x, here.x).mul(step(here.x, in1.x)).mul(step(in0.y, here.y)).mul(step(here.y, in1.y));
	// (A flat face is indoors only well inside: the top of a wall broken off, brick by brick, is what it's made of
	// right through, not floor along its inner edge.)
	const inset = ask.value(edge + 0.01);
	const flatIn = step(in0.x.add(inset), here.x)
		.mul(step(here.x, in1.x.sub(inset)))
		.mul(step(in0.y.add(inset), here.y))
		.mul(step(here.y, in1.y.sub(inset)));
	// (And an upright face is plaster only within a couple of centimetres of the room: the broken end of a wall
	// shows its plaster as the thin skin it is.)
	const skin = ask.value(edge - 0.02);
	const plastered = step(in0.x.add(skin), here.x)
		.mul(step(here.x, in1.x.sub(skin)))
		.mul(step(in0.y.add(skin), here.y))
		.mul(step(here.y, in1.y.sub(skin)));
	// Where it has broken through: an upright face in the thickness of the outer walls that is none of the faces they
	// were built with (their outside, their plaster, the sides of the street door); and the ends of a floor or a wall
	// between rooms, which by where they are would be plaster (its pieces say which way it lies: see `Rest`).
	const footOf = ({ center, size }: Pick<StructureDef, "center" | "size">) =>
		ask.value(new THREE.Vector4(center.x, center.z, size.x / 2, size.z / 2));
	const foot = mix(footOf(structure), footOf(crown ?? structure), aloft);
	const inFoot = foot.zw.sub(abs(here.sub(foot.xy)));
	const street = structure.inside?.door;
	const [jambs, past] = [(street?.width ?? -1) / 2 + 0.02, street ? WALL_THICK + 0.02 : -1];
	const doorway = ask.value(
		new THREE.Vector4(street?.x ?? 0, street?.z ?? 0, street?.nz ? jambs : past, street?.nz ? past : jambs),
	);
	const offDoor = abs(here.sub(doorway.xy));
	const jamb = step(offDoor.x, doorway.z)
		.mul(step(offDoor.y, doorway.w))
		.mul(step(at.y, ask.value((street?.height ?? -1) + 0.02)));
	// (A canopy is posts and a roof: it has no walls to break through.)
	const walled = ask.value(structure.open ? 0 : 1);
	const cut = step(0.02, mix(inFoot.y, inFoot.x, sideways))
		.mul(float(1).sub(plastered))
		.mul(walled);
	const is = (way: number) => step(abs(thin.sub(way)), 0.5);
	const end = max(mix(is(THIN.x), is(THIN.z), sideways), is(THIN.y));
	const broken = upright.mul(max(cut, end)).mul(float(1).sub(jamb));
	const storeyHeight = ask.value(grid.rowHeight * grid.perStorey);
	// (Some have more wall over their top storey, but no floor up there: it's all the one storey.)
	const top = ask.value(Math.max(0, (structure.inside?.floors.length ?? 1) - 1));
	const level = min(floor(at.y.add(0.01).div(storeyHeight)), top);
	// How far up its storey a point is, and how thick the slab at the bottom of that storey is (none, on the ground).
	const rise = at.y.sub(level.mul(storeyHeight));
	const slab = step(0.5, level).mul(INTERIOR.slab);
	const inSlab = step(rise, slab.sub(0.004));
	const skirting = step(rise, slab.add(0.11)).mul(float(1).sub(inSlab));
	const pick = fract(sin(level.mul(12.9898).add(x0.mul(3.17)).add(z0.mul(1.31))).mul(43758.5453));
	const colour = (hex: number) => ask.value(new THREE.Color(indoor(hex)));
	// (Floors, and the walls between rooms, are concrete whatever the building is.)
	const inner = step(0.5, thin);
	const heart = mix(core, colour(SLAB), inner);
	const paint = (i: number) => colour(PLASTER[i] as number);
	const plaster = mix(
		mix(paint(0), paint(1), step(0.25, pick)),
		mix(paint(2), paint(3), step(0.75, pick)),
		step(0.5, pick),
	);
	// (A little darker toward the floor, as a room is.)
	const lit = clamp(rise.sub(slab).div(storeyHeight), 0, 1).mul(0.14).add(0.88);
	const room = mix(mix(plaster.mul(lit), colour(SKIRTING), skirting), colour(SLAB), inSlab);
	// The floor: a grid of boards or tiles, each its own shade, with a line round it.
	// (What differs from one kind of floor to another is all in uniforms, never in the code: every building's
	// walls are then one shader program, not one a kind. Each program is time at the start to build.)
	const F = FLOORS[structure.use];
	const staggered = ask.value(F.stagger ? 1 : 0);
	const chequered = ask.value(F.chequer ? 1 : 0);
	const seam = ask.value(F.seam);
	const cell = ask.value(new THREE.Vector2(F.cell[0], F.cell[1]));
	const column0 = floor(here.x.div(cell.x));
	// (Each column of boards moved along as the ground storey's are painted, and as src/anim/floorDamage.ts has them.)
	const shift = boardShiftNode(column0).mul(staggered);
	const laid = vec2(here.x.div(cell.x), here.y.div(cell.y).add(shift));
	const tile = floor(laid);
	const within = fract(laid);
	const span = fwidth(here);
	const pw = max(span.x, span.y).max(0.0001);
	const [a, b] = [ask.value(new THREE.Color(F.a)).rgb, ask.value(new THREE.Color(F.b)).rgb];
	const boards = floorLaid({ tile, within, cell, a, b, chequered, seam, pw });
	// (Only the top of a slab is floor: the top of a broken wall is what the wall is made of.)
	const onSlab = step(abs(rise.sub(slab)), 0.03).mul(step(0.5, level));
	const facingUp = step(0, face.y);
	// What a fight has done to the floor up here (see floorDamageNodes.ts): only on the top of a slab, indoors.
	const floorTop = onSlab.mul(facingUp).mul(flatIn);
	const use = ask.value(USE_INDEX[structure.use]);
	const marked = upperFloorMarks({ here, level, tile, within, cell, shift, use, base: boards, on: floorTop, pw });
	const flatIndoors = mix(colour(CEILING), mix(colour(SLAB), marked, onSlab), facingUp);

	// Rooms have light of their own (lamps, and daylight thrown about off pale walls), which nothing
	// outdoors gives them: a ceiling most of all, which the sky never reaches.
	const below = step(at.y, wallTop);
	const ownLight = mix(
		mix(float(ROOM_LIGHT.ceiling), float(ROOM_LIGHT.floor), facingUp),
		float(ROOM_LIGHT.wall),
		upright,
	);
	// (On what's broken, only well inside: the end of an outer wall has its inner few centimetres in the room.)
	const inRoom = mix(mix(flatIndoors, room, upright), heart, broken)
		.mul(indoors.mul(below).mul(powered))
		.mul(mix(float(1), flatIn, broken));

	// The windows. (The sides of one's opening look along the wall, and its sill up: which wall it's in, and where along
	// that, goes by which it's nearest the outside of, not by which way a face looks.)
	const onSide = step(inFoot.x, inFoot.y);
	const own = mix(at.x.sub(x0).div(cw), at.z.sub(z0).div(cd), onSide);
	const across = fract(own);
	// Which of the windows this one is: the same for the whole of it, different from its neighbours.
	const column = floor(along);
	const storey = floor(up.div(perStorey));
	const roll = fract(sin(floor(own).mul(12.9898).add(storey.mul(78.233)).add(onSide.mul(37.719))).mul(43758.5453));
	// (Worn, lit windows are few by day: a warm lamp in one in sixteen, a cold light in one in eighteen. At night
	// nearly half are lit, in the same proportions.)
	const litShare = mix(float(0.12), float(0.46), WEATHER.lamps);
	const litWarm = step(roll, litShare.mul(0.065 / 0.12));
	const litCold = step(roll, litShare).sub(litWarm);
	const nKinds = kinds();
	// (Worn, which of the sheet's two, clean or grubby, has nothing to do with whether it's lit.)
	const kind = worn ? floor(fract(roll.mul(91.7).add(0.31)).mul(nKinds)) : floor(roll.mul(KINDS));
	// How far up the window: it starts a row above the storey's floor, and is `band` rows tall.
	const paneRise = clamp(up.sub(storey.mul(perStorey)).sub(1).div(band), 0, 1);
	// Its opening, where it's set back in the wall (see `windowBlock.ts`): the window at the back of it, its two sides,
	// its sill and its head are faces the wall was built with, not breaks in it. (And the darker for being in a corner.)
	const P = BRICK.pane;
	const deep = min(inFoot.x, inFoot.y);
	const hair = 0.006;
	const opening = step(P.x0 - hair, across)
		.mul(step(across, P.x1 + hair))
		.mul(step(P.y0 - hair, paneRise))
		.mul(step(paneRise, P.y1 + hair))
		.mul(step(deep, SET_BACK + hair))
		.mul(ask.value(setsBack(structure) ? 1 : 0));
	const fromSides = min(across.sub(P.x0), float(P.x1).sub(across)).mul(mix(cw, cd, onSide));
	const fromHead = float(P.y1).sub(paneRise).mul(band).mul(rowHeight);
	const inCorner = mix(
		smoothstep(0, SET_BACK, deep).mul(float(1).sub(step(0.5, face.y).mul(0.6))),
		float(1).sub(smoothstep(0, NOOK.reach, min(fromSides, fromHead))),
		step(SET_BACK - hair, deep),
	);
	const nook = float(1).sub(inCorner.mul(opening).mul(NOOK.dark));
	// (Sampled with the slope of where the point is on the wall, which runs smoothly from one window to the next: the
	// place on the sheet jumps between them, and would otherwise leave a line of blur down every join. And the sides of
	// an opening are the stone round it, going on in: they're sampled a little out from its edge.)
	const slope = vec2(own.div(nKinds), up.div(band));
	const beside = vec2(mix(face.x, face.z, onSide).mul(7 / PANE_W), face.y.mul(14 / PANE_H)).mul(opening);
	const paneAt = vec2(across.sub(beside.x).add(kind).div(nKinds), paneRise.sub(beside.y));
	const pane = windowSheet.sample(paneAt).grad(dFdx(slope), dFdy(slope));
	// A window block's faces: painted as the front of a wall is, and broken through.
	const faced = max(upright, opening);
	const burst = broken.mul(float(1).sub(opening));
	// From the room it's in, only the window itself is painted: the stone round it, and the dirt off its sill, are the
	// street's. (All of a glass front's column is window.)
	const roomSide = plastered.mul(upright).mul(float(1).sub(broken));
	const inWall = ask.value(structure.palette === "glass" ? 0 : 1);
	const hole = step(P.x0, across).mul(step(across, P.x1)).mul(step(P.y0, paneRise)).mul(step(paneRise, P.y1));
	const isWindow = mix(float(1), hole, roomSide.mul(inWall));

	const solid = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0.02 });
	const windows = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0.02 });

	if (!worn) {
		const lamp = inRoom.mul(ownLight);
		solid.emissiveNode = lamp;
		solid.colorNode = mix(
			mix(mix(flat, flatIndoors, flatIn), mix(mix(wall, room, plastered), heart, broken), upright),
			mix(vec3(1, 1, 1), enamel, steel),
			step(wallTop, at.y),
		);
		// (Clear parts of the sheet are black: the window is laid over the wall, not blended with it.)
		// (From indoors it's the same window, set in the room's wall, and by day the light comes through it.)
		const front = mix(wall, room, plastered)
			.mul(float(1).sub(pane.a.mul(isWindow)))
			.add(pane.rgb.mul(nook).mul(isWindow));
		windows.colorNode = mix(mix(core, flatIndoors, flatIn), mix(front, core, burst), faced);
		const through = roomSide.mul(isWindow).mul(pane.a).mul(powered);
		const day = float(1).sub(WEATHER.lamps).mul(COMIC_DAY);
		windows.emissiveNode = mix(lamp, pane.rgb.mul(day), through);
		windows.roughnessNode = mix(float(0.85), float(0.32), pane.a.mul(faced).mul(float(1).sub(burst)));
		const sign = signNodes(structure, ask, at, face, powered);
		signed(solid, sign, 0.6);
		signed(windows, sign, 0.6);
		return { solid, windows };
	}

	// ---- Worn: relief, a fine surface up close, grime, roofs, and rooms behind the glass. ----
	const micro = MICRO[structure.palette];
	const [fine, fineBumps] = [ask.picture(surface(micro.kind).detail), ask.picture(surface(micro.kind).normal)];
	const [wallRelief, windowsRelief] = [
		ask.picture(made.wallRelief as THREE.DataTexture),
		ask.picture(made.windowsRelief as THREE.DataTexture),
	];
	const outdoors = float(1).sub(indoors);
	const roofed = step(wallTop, at.y);
	/** The line of sight to a point, as it was before its block was moved. */
	const sight = before(positionWorld.sub(cameraPosition));
	// Broken through, or broken off level (a flat face out in the thickness of a wall, but for the head of the street
	// door): what it's made of, right through.
	const raw = mix(float(1).sub(flatIn).mul(walled).mul(float(1).sub(jamb)), broken, upright);
	// Out on a wall's face (and up its parapet): where the painted relief and the grime go.
	const outside = upright.mul(outdoors).mul(float(1).sub(broken));
	// Where a point is in metres: along and up an upright face, or across a flat one.
	const metres = mix(at.xz, vec2(mix(at.x, at.z, sideways), at.y), upright);
	const microTile = ask.value(micro.tile);
	const fineAt = metres.div(mix(microTile, float(BROKEN.tile), raw));
	const detail = fine.sample(fineAt);
	const fineNormal = fineBumps.sample(fineAt).xy.mul(2).sub(1);
	const relief = wallRelief.sample(wallAt);
	const reliefStrength = ask.value(isSteel ? 0 : GRIME.relief);
	const microRelief = ask.value(micro.relief);
	const microColour = ask.value(micro.colour);
	// The face's own frame: along it (as `along` runs), and up it; across a flat face, x and z.
	const tangent = mix(vec3(1, 0, 0), mix(vec3(1, 0, 0), vec3(0, 0, 1), sideways), upright);
	const bitangent = mix(vec3(0, 0, 1), vec3(0, 1, 0), upright);
	const bend = (slopes: THREE.Node<"vec2">) => {
		const n = face.add(tangent.mul(slopes.x)).add(bitangent.mul(slopes.y)).normalize();
		return cameraViewMatrix.mul(vec4(now(n), 0)).xyz.normalize();
	};
	const y = at.y;
	const soot = ask.value(dress.soot);
	const seed = ask.value(new THREE.Vector2(nameRoll(structure.name, 2) * 17, nameRoll(structure.name, 3) * 17));

	// Its ground storey grooved (rusticated): a V cut every `WEAR.rustic` metres, lit along its lower lip.
	const rustic = ask
		.value(dress.rustic ? 1 : 0)
		.mul(step(0.3, y))
		.mul(step(y, storeyHeight.sub(0.2)))
		.mul(outside)
		.mul(float(1).sub(roofed));
	const course = ask.value(WEAR.rustic);
	const inCourse = fract(y.div(course)).mul(course);
	const grooveTop = float(1).sub(smoothstep(0, 0.016, inCourse));
	const grooveFoot = smoothstep(course.sub(0.016), course, inCourse);
	const rusticSlope = vec2(0, grooveFoot.sub(grooveTop).mul(0.8).mul(rustic));
	const grooved = grooveTop.add(grooveFoot).mul(rustic);

	const wallSlope = relief.xy.mul(2).sub(1).mul(reliefStrength).mul(outside).add(rusticSlope);
	const fineSlope = fineNormal.mul(
		mix(microRelief.mul(mix(float(1), float(0.35), indoors)), float(BROKEN.relief), raw),
	);
	// The fine surface's colour, as `surfaces` lays it: variation, and its cracks and pits darker.
	const grain = float(1)
		.add(detail.z.sub(0.5).mul(microColour).mul(2))
		.mul(mix(float(1).sub(microColour), float(1), detail.x));

	// Grime, by where a point is in the world (so it never repeats with the sheet): splashed dirt at the foot of
	// the wall and damp above it, up to a ragged tide line with salt left along it, moss at the very foot; the
	// top of every storey darker under the band of the one above; dirt run down from each window's sill, and
	// from the roof's edge; and over all of it a broad cloud of weathering, a building's own.
	const cloudy = fine.sample(metres.div(ask.value(WEAR.cloud)).add(seed)).z;
	const blotch = detail.z.mul(2.2).sub(0.6).clamp(0.15, 1.3);
	const splash = float(1)
		.sub(smoothstep(0, ask.value(GRIME.splashHeight), y))
		.mul(ask.value(GRIME.splash * (isSteel ? GRIME.splashPaint : 1)))
		.mul(blotch);
	const tideAt = ask.value(WEAR.damp).mul(soot).add(cloudy.sub(0.5).mul(0.7)).add(detail.z.sub(0.5).mul(0.16));
	// (Glass is no wall, nor is steel: it draws up no damp, and nothing grows on it.)
	const drawsUp = ask.value(structure.palette === "glass" || isSteel ? 0 : 1);
	const damp = float(1)
		.sub(smoothstep(tideAt.sub(0.1), tideAt, y))
		.mul(ask.value(WEAR.dampDark))
		.mul(drawsUp);
	// (The salt comes and goes along the wall: a line of it unbroken round every building was a pattern, not weather.)
	const salted = fine.sample(vec2(metres.x.div(ask.value(WEAR.saltPatch)), 0.37).add(seed.mul(1.7))).z;
	const tide = float(1)
		.sub(smoothstep(0, 0.06, abs(y.sub(tideAt).sub(0.03))))
		.mul(smoothstep(0.485, 0.53, salted))
		.mul(ask.value(WEAR.salt))
		.mul(soot)
		.mul(drawsUp);
	const upWall = y.sub(storey.mul(storeyHeight));
	const underBand = smoothstep(storeyHeight.mul(0.72), storeyHeight, upWall).mul(ask.value(GRIME.underBand));
	// (Which columns have windows: every other one but the corners, every one but the corners on a glass building;
	// and a storey has them only if they fit under the roof. Steel posts have none.)
	const cols = ask.value(
		new THREE.Vector2(
			isSteel ? 0 : Math.round(structure.size.x / grid.cw),
			isSteel ? 0 : Math.round((2 * (structure.center.z - grid.z0)) / grid.cd) + 2,
		),
	);
	const allWindows = ask.value(structure.palette === "glass" ? 1 : 0);
	const col = column.add(sideways);
	const nCols = mix(cols.x, cols.y, sideways);
	const odd = step(0.25, fract(col.mul(0.5)));
	const windowed = mix(odd, float(1), allWindows)
		.mul(step(1, col))
		.mul(step(col, nCols.sub(2)))
		.mul(step(storey.mul(perStorey).add(band).add(0.5), ask.value(Math.round(grid.wallTop / grid.rowHeight))))
		.mul(float(1).sub(aloft));
	// (Long streaks: the fine surface's variation drawn out long. Under a window, from the row under its sill; from the
	// roof, from where the variation is low, so the two are different streaks.)
	const runs = fine.sample(vec2(metres.x.mul(1.7), metres.y.mul(0.06)));
	const underSill = windowed
		.mul(step(upWall, rowHeight))
		.mul(smoothstep(rowHeight.mul(0.1), rowHeight, upWall))
		.mul(smoothstep(0.42, 0.62, runs.z))
		.mul(ask.value(GRIME.underSill));
	const fromRoof = wallTop.sub(y);
	const roofRun = float(1)
		.sub(smoothstep(0.38, 0.62, runs.z))
		.mul(clamp(float(1).sub(fromRoof.div(runs.w.mul(ask.value(WEAR.runLength)).add(0.6))), 0, 1))
		.mul(step(0, fromRoof))
		.mul(ask.value(WEAR.roofRun))
		.mul(soot);
	const dirt = clamp(splash.add(underBand).add(underSill).add(roofRun).add(damp).add(grooved.mul(0.3)), 0, 0.88).mul(
		outside,
	);
	const moss = float(1)
		.sub(smoothstep(0, ask.value(GRIME.mossHeight), y))
		.mul(ask.value(GRIME.moss))
		.mul(smoothstep(0.38, 0.62, detail.z))
		.mul(outside)
		.mul(drawsUp);
	const weathering = float(1).sub(
		cloudy.sub(0.45).mul(ask.value(WEAR.cloudDark)).mul(soot).clamp(-0.06, 0.3).mul(outside),
	);
	// Rain darkens a wall, and gives it a sheen.
	const wetWall = WEATHER.wet.mul(ask.value(WEAR.wet)).mul(outside);
	const weathered = (c: THREE.Node<"vec3">) =>
		mix(
			mix(
				c.mul(weathering).mul(float(1).sub(dirt)).mul(float(1).sub(wetWall)),
				ask.value(new THREE.Color(WEAR.saltColor)),
				tide.mul(outside),
			),
			ask.value(new THREE.Color(GRIME.mossColor)),
			moss,
		);
	// A concrete building's panels, each cast a shade of its own; its walls in the building's own colour.
	const panelled = ask.value(structure.palette === "concrete" ? WEAR.panels : 0);
	const panel = vec2(floor(along.sub(0.5).mul(0.5)), floor(up.div(perStorey).sub(0.03).mul(2)));
	const panelShade = float(1).add(
		fract(sin(panel.x.mul(12.9898).add(panel.y.mul(78.233)).add(seed.x)).mul(43758.5453))
			.sub(0.5)
			.mul(panelled),
	);
	const tint = ask.value(new THREE.Color(dress.tint[0], dress.tint[1], dress.tint[2]));
	const wallFace = weathered(mix(wall.mul(tint).mul(panelShade), room, plastered));
	// Broken: lumps and pits as big as a fist, the pits dark; and in a brick wall, what's left of its courses, each
	// brick end a shade of its own with mortar between them (their joints wandering with the lumps, as nothing is square
	// any more).
	const courses = ask.value(structure.palette === "brick" ? 1 : 0).mul(float(1).sub(inner));
	const inCourses = y.div(rowHeight.div(BRICK.courses)).add(detail.z.sub(0.5).mul(BROKEN.wander));
	const joint = smoothstep(0.7, 0.9, abs(fract(inCourses).sub(0.5)).mul(2)).mul(courses);
	const brickEnd = floor(vec2(metres.x.div(BROKEN.brick).add(floor(inCourses).mul(0.37)), inCourses));
	const brickShade = fract(sin(brickEnd.x.mul(12.9898).add(brickEnd.y.mul(78.233)).add(seed.x)).mul(43758.5453));
	const breakShade = mix(float(BROKEN.dark), float(1), detail.x)
		.mul(detail.z.sub(0.5).mul(BROKEN.lumps).add(1))
		.mul(brickShade.sub(0.5).mul(BROKEN.bricks).mul(courses).add(1));
	const mortar = ask.value(new THREE.Color(BROKEN.mortar));
	const breakFace = mix(heart, mortar, joint.mul(0.75)).mul(breakShade);

	// Rough by the painted sheet outside (and a little by the fine surface); indoors and on the broken tops, matt.
	const fineRough = detail.y.sub(0.5).mul(0.18);
	const wallRough = mix(float(0.88), mix(relief.z, float(ENAMEL), steel), outside)
		.add(fineRough)
		.add(dirt.mul(0.1))
		.mul(float(1).sub(wetWall.mul(1.6)))
		.clamp(0.04, 1);
	// (Floors are a little smoother than the walls.)
	const flatRough = mix(float(0.92), float(FLOOR_ROUGH), onSlab.mul(indoors));
	const plainRough = mix(mix(flatRough, wallRough, upright), float(BROKEN.rough), raw);

	// The roof: its parapet's face is the wall, under a coping stone with a drip; its top is covered as the
	// building is dressed (see `roofNodes`), worked out only where there's roof.
	const R: RoofUniforms = {
		foot,
		cover: ask.value(
			new THREE.Vector3(
				dress.roof === "felt" ? 1 : 0,
				dress.roof === "gravel" ? 1 : 0,
				dress.roof === "pavers" ? 1 : 0,
			),
		),
		coping: ask.value(new THREE.Color(isSteel ? colors.trim : dress.coping)),
		seed,
		across: ask.value(structure.size.x >= structure.size.z ? 1 : 0),
		skylights: Array.from({ length: SKYLIGHTS }, (_, i) => {
			const [x, z, wide, deep] = FRONTS[structure.name]?.skylights?.[i] ?? [1e6, 1e6, 0, 0];
			return ask.value(new THREE.Vector4(structure.center.x + x, structure.center.z + z, wide / 2, deep / 2));
		}),
	};
	const fromTop = mix(ask.value(structure.height), ask.value(crown?.height ?? 0), aloft).sub(y);
	const copingFace = step(fromTop, ROOF.copingDrop);
	const drip = step(fromTop, ROOF.copingDrop + 0.035).sub(copingFace);
	// (An upright face of the roof inside its edge is where a slab of it has broken out: broken concrete, in shadow.)
	const onEdge = step(min(inFoot.x, inFoot.y), 0.04).mul(float(1).sub(broken));
	const parapet = mix(
		core.mul(0.45).mul(breakShade),
		mix(wallFace.mul(grain).mul(float(1).sub(drip.mul(0.6))), R.coping.mul(grain), copingFace),
		onEdge,
	);
	const onTop = roofed.mul(step(0.5, face.y));
	const roofTop = Fn(() => {
		const out = vec4(0, 0, 0, 0.9).toVar();
		const on = onTop.toVar();
		const p = here.toVar();
		const gx = dFdx(p).toVar();
		const gy = dFdy(p).toVar();
		If(on.greaterThan(0.5), () => {
			const r = roofNodes(p, gx, gy, R, fine);
			out.assign(vec4(r.colour, r.rough));
		});
		return out;
	})();
	const roofSlope = Fn(() => {
		const out = vec2(0, 0).toVar();
		const on = onTop.toVar();
		const p = here.toVar();
		const gx = dFdx(p).toVar();
		const gy = dFdy(p).toVar();
		If(on.greaterThan(0.5), () => {
			out.assign(roofNodes(p, gx, gy, R, fine).slope);
		});
		return out;
	})();

	// A glass front's panes (see `GLASS`): what each gives back, as the light it's lit by sees it (a metal does just
	// that: gives back the colour it has, and nothing of its own), where the sheets have glass and no sign's over it.
	const sign = signNodes(structure, ask, at, face, powered);
	const glazed = ask.value(structure.palette === "glass" ? 1 : 0).mul(sign.bare);
	const coat = ask.value(new THREE.Color(SHEETS.glass[dress.sheet]?.coat ?? 0xffffff).multiplyScalar(GLASS.mirror));
	/**
	 * The pane in this row of them: which way it gives the light back (`slope`), how much of it (`colour`), and the
	 * lit windows in it (`light`). Worked out only on a glass building: in a branch on a uniform, so the others, all in
	 * the same program, do none of it.
	 */
	const paneOf = (row: THREE.Node<"float">) => {
		const id = column.mul(12.9898).add(row.mul(78.233)).add(sideways.mul(37.719)).add(seed.x);
		// The slope, the share of the light, and how lit a window seen in it is (below 0: a cold light).
		const got = Fn(() => {
			const out = vec4(0, 0, 1, 0).toVar();
			If(glazed.greaterThan(0.004), () => {
				const looking = sight.toVar();
				const tilt = vec2(fract(sin(id).mul(43758.5453)), fract(sin(id.add(4.13)).mul(24634.6345)))
					.sub(0.5)
					.mul(GLASS.tilt * 2);
				const flat = face.add(tangent.mul(tilt.x)).add(bitangent.mul(tilt.y)).normalize();
				const back = reflect(looking, flat).toVar();
				// Where that line comes to the row across the street, and the block of it that's there. (The sky's own
				// light has nothing below the horizon but dark earth, so what's seen of the street at its foot is lit as the
				// haze just over it is: the pane is turned up to it.)
				const row = rowAcross(at.add(back.mul(float(ACROSS.street).div(max(back.dot(face), 0.05)))).toVar(), sideways);
				const from = vec3(back.x, max(back.y, 0.03), back.z).normalize();
				const half = from.sub(looking).normalize().toVar();
				const slope = vec2(half.dot(tangent), half.dot(bitangent)).div(max(half.dot(face), 0.2));
				out.assign(vec4(slope, row.bright, row.lit));
			});
			return out;
		})();
		const clean = coat.mul(float(1).sub(dirt.mul(0.6)));
		const lamps = mix(vec3(0.8, 0.9, 1), vec3(1, 0.72, 0.4), step(0, got.w)).mul(abs(got.w));
		return {
			slope: got.xy,
			colour: clean.mul(got.z),
			light: clean.mul(lamps).mul(WEATHER.lamps).mul(ACROSS.glow),
		};
	};
	// (On the walls' sheet, glass is what's smooth: the bars round it aren't.)
	const wallGlass = glazed
		.mul(outside)
		.mul(float(1).sub(roofed))
		.mul(float(1).sub(smoothstep(0.3, 0.4, relief.z)));
	const panel0 = paneOf(floor(up));
	const glassRough = (sheet: THREE.Node<"float">) => sheet.add(dirt.mul(0.12)).clamp(0.05, 1);

	// (A flat face that's neither in a room nor broken is the underside of a canopy, or the head of the street door.)
	const flatFace = mix(flat, flatIndoors, flatIn).mul(grain);
	const plainFace = mix(mix(flatFace, wallFace.mul(grain), upright), breakFace, raw);
	solid.colorNode = mix(mix(plainFace, mix(roofTop.xyz, parapet, upright), roofed), panel0.colour, wallGlass);
	solid.metalnessNode = mix(float(0.02), float(1), wallGlass);
	// (In a branch: the most of a building that's seen is its outside.)
	const frame = roomFrame(structure, ask.value);
	const shone = Fn(() => {
		const out = vec3(0, 0, 0).toVar();
		const [there, looks, up, own] = [at.toVar(), face.toVar(), rise.toVar(), ownLight.toVar()];
		If(indoors.greaterThan(0.5), () => {
			out.assign(roomLit(there, looks, up, frame, own));
		});
		return out;
	})();
	const lamplit = inRoom.mul(shone);
	// (And outside, what the lamps of the police lay on a wall they're stood by, and their searchlight on that or a roof.)
	const faces = (to: THREE.Node<"vec3">) => normalWorldGeometry.dot(to).max(0) as THREE.Node<"float">;
	const search = searchWash(faces);
	const washed = wallFace.mul(outside).mul(beaconWash(faces).add(search));
	const roofWashed = roofTop.xyz.mul(onTop).mul(search).mul(SEARCH.roofs);
	solid.emissiveNode = lamplit
		.add(panel0.light.mul(wallGlass))
		.add(washed.add(roofWashed).mul(float(1).sub(wallGlass)));
	solid.normalNode = bend(
		mix(mix(wallSlope.add(fineSlope), roofSlope, onTop), wallSlope.add(panel0.slope), wallGlass).mul(sign.bare),
	);
	solid.roughnessNode = mix(
		mix(plainRough, mix(roofTop.w, wallRough, upright), roofed),
		glassRough(relief.z),
		wallGlass,
	);

	// The window's relief, sampled as its colours are: its slope, roughness, and where its glass can be seen through.
	const paneRelief = windowsRelief.sample(paneAt).grad(dFdx(slope), dFdy(slope));
	const inPane = pane.a.mul(faced).mul(float(1).sub(burst)).mul(isWindow);
	const front = wallFace
		.mul(grain)
		.mul(float(1).sub(inPane))
		.add(pane.rgb.mul(nook).mul(float(1).sub(burst)).mul(isWindow));
	// What's seen through the glass from outside: a room, worked out window by window (see `roomNodes`).
	const see = paneRelief.w.mul(inPane).mul(float(1).sub(plastered)).mul(outdoors);
	const paneGlass = glazed.mul(see);
	const lights = ask.value(SHEETS.glass[dress.sheet]?.frames === "bands" ? 3 : 2);
	const pane0 = paneOf(
		storey
			.mul(3)
			.add(floor(paneRise.mul(lights)))
			.add(0.5),
	);
	const windowFace = mix(mix(flatFace, front, faced), breakFace, raw.mul(float(1).sub(opening)));
	// From the room it's in: out through it (see `dayNodes`), in place of what's painted on it. (Not with its wall come
	// away: there's no telling what's behind it then, and it's as the street sees it.)
	const looksOut = roomSide.mul(isWindow).mul(powered);
	windows.colorNode = mix(windowFace, pane0.colour, paneGlass).mul(float(1).sub(looksOut));
	windows.metalnessNode = mix(float(0.02), float(1), paneGlass);
	const W: RoomUniforms = roomUniforms(structure, ask);
	const behind = Fn(() => {
		const out = vec3(0, 0, 0).toVar();
		// (Come away with its wall, it has no room behind it: it's dark glass.)
		const seen = see.mul(powered).toVar();
		const where = vec4(fract(along), paneRise, rise.sub(slab), roll).toVar();
		const width = mix(cw, cd, sideways).toVar();
		const across = mix(vec3(1, 0, 0), vec3(0, 0, 1), sideways).toVar();
		const out_ = face.toVar();
		const warmCold = vec2(litWarm, litCold).toVar();
		If(seen.greaterThan(0.004), () => {
			out.assign(
				roomNodes(
					{
						u: where.x,
						v: where.y,
						height: where.z,
						roll: where.w,
						view: sight,
						width,
						tall: band.mul(rowHeight),
						ceiling: storeyHeight.sub(slab).sub(ROOMS.ceilingDrop),
						across,
						out: out_,
						warm: warmCold.x,
						cold: warmCold.y,
					},
					W,
				).mul(seen),
			);
		});
		return out;
	})();
	const deepIn = ask.value(setsBack(structure) ? WALL_THICK - SET_BACK : 0.05);
	const from0 = mix(vec2(0, 0), vec2(P.x0, P.y0), inWall);
	const over = mix(vec2(1, 1), vec2(P.x1 - P.x0, P.y1 - P.y0), inWall);
	const ahead = Fn(() => {
		const out = vec3(0, 0, 0).toVar();
		const seen = looksOut.toVar();
		const where = vec3(vec2(across, paneRise).sub(from0).div(over), roll).toVar();
		const size = vec2(mix(cw, cd, sideways), band.mul(rowHeight))
			.mul(over)
			.toVar();
		const [gx, gy] = [dFdx(slope).toVar(), dFdy(slope).toVar()];
		const [there, looking, outward] = [at.toVar(), sight.toVar(), face.negate().toVar()];
		If(seen.greaterThan(0.5), () => {
			out.assign(
				dayNodes(
					{
						u: where.x,
						v: where.y,
						roll: where.z,
						at: there,
						view: looking,
						across: mix(vec3(1, 0, 0), vec3(0, 0, 1), sideways),
						out: outward,
						sideways,
						width: size.x,
						tall: size.y,
						deep: deepIn,
						light: DAY.around.rgb.add(roomLight().mul(ROOM_LIGHT.wall)),
						sheet: (u, v) => {
							const place = vec2(u, v).mul(over).add(from0);
							const spot = vec2(place.x.add(kind).div(nKinds), place.y);
							const relief = windowsRelief.sample(spot).grad(gx, gy);
							return vec4(windowSheet.sample(spot).grad(gx, gy).rgb, relief.w);
						},
					},
					W.dressing,
				),
			);
		});
		return out;
	})();
	// (Over a lit room there's no seeing what's in the glass: what's behind it is far the brighter.)
	const drowned = float(1).sub(smoothstep(0.02, 0.2, max(behind.x, max(behind.y, behind.z))));
	windows.emissiveNode = mix(
		lamplit
			.add(behind)
			.add(pane0.light.mul(paneGlass).mul(drowned))
			.add(washed.mul(float(1).sub(inPane))),
		ahead,
		looksOut,
	);
	const paneSlope = paneRelief.xy.mul(2).sub(1).mul(reliefStrength).mul(upright).mul(float(1).sub(roomSide));
	// (The glass is smooth: the fine surface only shows round it.)
	windows.normalNode = bend(
		mix(wallSlope.add(fineSlope), paneSlope.add(pane0.slope.mul(paneGlass)), inPane).mul(sign.bare),
	);
	windows.roughnessNode = mix(
		mix(plainRough, paneRelief.z, inPane).clamp(0.03, 1),
		glassRough(paneRelief.z),
		paneGlass,
	);
	signed(solid, sign, 0.55);
	signed(windows, sign, 0.55);
	return { solid, windows };
}
