import { abs, float, fract, min, mix, smoothstep, step, uniform, uniformArray, vec2 } from "three/tsl";
import * as THREE from "three/webgpu";
import { BRICK, type CityDef, type StructureDef, WALL_THICK } from "../content/city";
import type { Air } from "./dust";
import type { Light } from "./look";
import { setsBack } from "./ragged";
import { WEATHER } from "./weather";

/**
 * The light in a building's rooms (the gritty look): some of their own, and the day through their windows, by where a
 * point is and which way it faces. The walls' shader asks it, and so do the street's (a ground storey's floor is the
 * street's ground) and the furniture's, so a sofa stands in the light of the room it's in. It's light given off by
 * what's drawn, worked out there: no light of three.js's is ever added for it.
 */

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;
type V4 = THREE.Node<"vec4">;

export const ROOM_LIGHT = {
	/** A room's own (lamps, and daylight thrown about off pale walls): how strong, and how much more so by night. */
	own: 0.35,
	night: 1.2,
	/** The share of a face's colour that lights: a ceiling's most of all, which the sky never reaches. */
	ceiling: 0.5,
	floor: 0.16,
	wall: 0.2,
	/** And of what stands in the room, by which way it faces: up, to the side, and down. */
	furniture: { up: 0.28, side: 0.2, down: 0.06 },
	/**
	 * The day through the windows: how strong; and what gets to a face that doesn't look at them: of what one that did
	 * would have there, to one at right angles, to any (thrown back off the rest), and to a ceiling, which has it only off
	 * the ground.
	 */
	day: 2.4,
	aside: 0.55,
	thrown: 0.16,
	under: 0.75,
	/** How much of a wall is glass: one with a window in every other column, and a glass front. */
	glass: [0.26, 0.9],
} as const;

/**
 * The day outside, by the light it is: the sky overhead and at the horizon, what comes of it all in at a window, and
 * what light there is on an upright wall wherever it stands, which three.js has no walls to keep out of a room.
 */
export const DAY = {
	high: uniform(new THREE.Color()),
	low: uniform(new THREE.Color()),
	in: uniform(new THREE.Color()),
	around: uniform(new THREE.Color()),
};

/** Another light (only uniforms change: see `GameView.setLight`), and what it puts in the air. */
export function relightRooms(l: Light, air: Air): void {
	DAY.high.value.setHex(l.sky.zenith);
	DAY.low.value.setHex(l.sky.horizon);
	DAY.in.value.copy(DAY.low.value).lerp(DAY.high.value, 0.25);
	DAY.around.value.copy(air.sky).lerp(air.ground, 0.5);
}

/** How strong a room's own light is, in the light it is. */
export const roomLight = (): F => float(ROOM_LIGHT.own).mul(WEATHER.lamps.mul(ROOM_LIGHT.night).add(1));

/**
 * What the sums need of a building: its middle (x, z) and half its size; its columns of wall and windows, as
 * `StructureDef.grid` has them (`x0`, `z0`, `cw`, `cd`); and how far up a storey its windows' glass starts and ends, how
 * many storeys it has with how much of its walls is glass (as the fraction over), and how tall a storey is.
 */
export interface RoomFrame {
	foot: V4;
	cells: V4;
	rows: V4;
}

const frameOf = (s: StructureDef): [THREE.Vector4, THREE.Vector4, THREE.Vector4] => {
	const { x0, z0, cw, cd, rowHeight, band, perStorey } = s.grid;
	const [from, to] = setsBack(s) ? [BRICK.pane.y0, BRICK.pane.y1] : [0, 1];
	const up = (share: number) => rowHeight * (1 + band * share);
	const glass = (s.inside?.floors.length ?? 0) + ROOM_LIGHT.glass[s.palette === "glass" ? 1 : 0];
	return [
		new THREE.Vector4(s.center.x, s.center.z, s.size.x / 2, s.size.z / 2),
		new THREE.Vector4(x0, z0, cw, cd),
		new THREE.Vector4(up(from), up(to), glass, rowHeight * perStorey),
	];
};

/** One building's, for a material of its own (`value`: what each is asked for with, if that's shared: see `Alike`). */
export function roomFrame(s: StructureDef, value = uniform): RoomFrame {
	const [foot, cells, rows] = frameOf(s);
	return { foot: value(foot), cells: value(cells), rows: value(rows) };
}

/** How much taller a top storey can be than the ones under it (metres). */
const TALLER = 1.2;

/** As many buildings as there's room for in what draws them all at once: the street's ground, and the furniture. */
export const MOST_BUILDINGS = 16;
const FRAMES = uniformArray<"vec4">(
	Array.from({ length: MOST_BUILDINGS * 3 }, () => new THREE.Vector4()),
	"vec4",
);
/**
 * How much of the ceiling over each building's ground storey still stands (0..1), in the city's order of them: a room
 * is lit from its ceiling, so what's in it is as well (`FloorImpacts` keeps it).
 */
export const CEILINGS = uniformArray<"float">(new Array(MOST_BUILDINGS).fill(1), "float");

/** A city's buildings, for `roomOf`. */
export function layRooms(city: CityDef): void {
	const rows = FRAMES.array as THREE.Vector4[];
	for (const [b, s] of city.structures.slice(0, MOST_BUILDINGS).entries()) {
		for (const [k, v] of frameOf(s).entries()) (rows[b * 3 + k] as THREE.Vector4).copy(v);
	}
}

/** The city's building of this number. */
export function roomOf(building: F): RoomFrame {
	const row = building.add(0.5).toInt().mul(3);
	return { foot: FRAMES.element(row), cells: FRAMES.element(row.add(1)), rows: FRAMES.element(row.add(2)) };
}

/**
 * How much of the day gets to a point in a room: by how much of what it sees (it's looking along `face`) is the band of
 * windows along the nearer of the walls each way, as if there were nothing in between: near a wall by which of its
 * windows it's in front of, and further in by all of them alike. (`rise`: how high it is, from where its storey starts.)
 */
export function daylight(at: V3, face: V3, rise: F, room: RoomFrame): F {
	const { foot, cells, rows } = room;
	// (Both ways at once: x is the wall that looks along x, y the one that looks along z.)
	const from = at.xz.sub(foot.xy);
	const d = foot.zw.sub(abs(from)).sub(WALL_THICK).max(0.1);
	const [low, high] = [rows.x.sub(rise), rows.y.sub(rise)];
	const toLow = d.mul(d).add(low.mul(low)).inverseSqrt();
	const toHigh = d.mul(d).add(high.mul(high)).inverseSqrt();
	const facing = toHigh.mul(high).sub(toLow.mul(low)).mul(0.5);
	const flat = abs(toLow.sub(toHigh)).mul(d).mul(0.5);
	const toward = face.xz.mul(step(0, from).mul(2).sub(1));
	const seen = toward.max(0).add(abs(toward.yx).mul(ROOM_LIGHT.aside)).add(ROOM_LIGHT.thrown);
	const gets = mix(facing.mul(seen), flat.mul(mix(float(ROOM_LIGHT.under), float(1), step(0, face.y))), abs(face.y));
	// How far off the middle of a window it is, along the wall: 0, to 1 midway between two of them.
	const own = vec2(at.z.sub(cells.y).div(cells.w).add(1), at.x.sub(cells.x).div(cells.z));
	const beat = fract(own.mul(0.5)).mul(2);
	const off = min(abs(beat.sub(1.5)), beat.add(0.5));
	const before = smoothstep(0.15, 1, off).oneMinus().mul(1.75);
	const glass = fract(rows.z);
	const along = mix(mix(before, vec2(1, 1), smoothstep(0.2, 2.2, d)), vec2(1, 1), step(0.5, glass));
	return gets.dot(along).mul(glass);
}

/** The light on a face of a room, as a share of its colour: its `own` (as much of it as a face that way gives), and the day's. */
export function roomLit(at: V3, face: V3, rise: F, room: RoomFrame, own: F): V3 {
	return DAY.in.rgb.mul(daylight(at, face, rise, room).mul(ROOM_LIGHT.day)).add(roomLight().mul(own));
}

/**
 * And on the furniture of the city's building of this number: standing or knocked over, for as long as it's in there and
 * there's a ceiling over it. (Out in the street there's no room's light on it.)
 */
export function furnitureLit(at: V3, face: V3, building: F): V3 {
	const room = roomOf(building);
	const level = at.y.add(0.01).div(room.rows.w).floor().max(0);
	const { up, side, down } = ROOM_LIGHT.furniture;
	const own = mix(float(side), mix(float(down), float(up), step(0, face.y)), abs(face.y));
	const from = at.xz.sub(room.foot.xy);
	const inside = room.foot.zw.sub(abs(from));
	const deep = min(inside.x, inside.y);
	// (A street door hangs in the thickness of the wall: only what of it looks into the room is lit by it.)
	const inward = step(0.5, face.xz.mul(step(0, from).mul(2).sub(1)).dot(vec2(-1, -1)));
	const there = step(0, deep)
		.mul(mix(inward, float(1), step(WALL_THICK - 0.02, deep)))
		.mul(step(at.y, room.rows.z.floor().mul(room.rows.w).add(TALLER)));
	// (With most of the ground storey's ceiling gone, so is what stood on it.)
	const ceiling = CEILINGS.element(building.add(0.5).toInt());
	return roomLit(at, face, at.y.sub(level.mul(room.rows.w)), room, own)
		.mul(there)
		.mul(mix(ceiling, ceiling.mul(3).min(1), step(0.5, level)));
}
