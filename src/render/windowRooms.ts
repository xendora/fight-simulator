import { abs, float, floor, fract, max, min, mix, sin, smoothstep, step, uniform, vec2, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import { DAY } from "./roomLight";
import { WEATHER } from "./weather";

/**
 * What's seen through a building's windows, in the gritty look: from the street the rooms behind them, and from a room
 * the day (or the night) outside. It's worked out in the buildings' own shader (see `facade`), so every window is still
 * the same program, and what differs from one building to the next is in uniforms.
 */

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;
type V4 = THREE.Node<"vec4">;

/** A steady number in 0..1 for a number (and another, from the same one, for each `salt`). */
const hashOf = (n: F, salt = 0): F => fract(sin(n.mul(12.9898).add(salt * 7.123 + 4.1414)).mul(43758.5453));

/** The rooms seen through windows (the gritty look): how big, and how they're lit. */
export const ROOMS = {
	/** Half as wide as the room is at least, and how deep at least (metres): the roll adds to each. */
	half: 1.5,
	depth: 3.2,
	/** The ceiling, this far under the next floor's slab. */
	ceilingDrop: 0.05,
	/** Daylight through the window: how bright the room is near it by day, and how fast it falls off going in. */
	day: 0.06,
	falloff: 0.55,
	/** A lamp on: how bright by day, and at night. */
	lamp: 0.28,
	lampNight: 0.75,
	warm: 0xffc184,
	cold: 0xd6e6f2,
	/** A blind, a curtain, or a net seen from outside, lit by the day. */
	screen: 0.085,
} as const;

/** The row of buildings across the street, as a glass front gives it back and as it's seen from a room. */
export const ACROSS = {
	/** How far off it is, how wide its blocks are, how tall the lowest and the highest (metres). */
	street: 24,
	block: 8.5,
	low: 5,
	high: 17,
	/** How bright they are beside the sky, how much brighter their windows are than their walls, and the street before them. */
	shade: 0.42,
	windows: 0.22,
	ground: 0.5,
	/** By night, the share of their windows that are lit, and how brightly. */
	lit: 0.34,
	glow: 0.42,
} as const;

/**
 * Where a line of sight comes to the row across the street (`hit`; `sideways`: it runs along z, not x): how bright what's
 * there is, beside the sky (1 over the tops of them), and how lit a window there is (below 0: a cold light).
 */
export function rowAcross(hit: V3, sideways: F, soft?: F): { bright: F; lit: F; there: F; ground: F } {
	const across = mix(hit.x, hit.z, sideways).toVar();
	const block = floor(across.div(ACROSS.block)).mul(91.345).add(sideways.mul(7.7));
	const rolled = fract(sin(block).mul(47453.5453)).toVar();
	const tall = rolled.mul(ACROSS.high - ACROSS.low).add(ACROSS.low);
	const there = float(1).sub(smoothstep(tall.sub(0.15), tall.add(0.15), hit.y));
	const front = frontOf(across, hit.y, rolled, soft);
	// Down at its foot, the street.
	const ground = float(1).sub(smoothstep(-0.4, 0.4, hit.y));
	const bright = mix(mix(float(1), front.bright, there), float(ACROSS.ground), ground);
	return { bright, lit: front.lit.mul(there).mul(float(1).sub(ground)), there, ground };
}

/**
 * The front of a building as it's seen in glass or water, `across` it and so high up (metres; `roll`: its own steady
 * number): how bright it is, beside the sky, and how lit a window there is by night (below 0: a cold light). Seen in
 * something that blurs it (`soft`, 0..1), it's what its windows come to on the whole.
 */
export function frontOf(across: F, up: F, roll: F, soft?: F): { bright: F; lit: F } {
	const pane = vec2(across.div(1.9), up.div(3.1)).toVar();
	const lights = step(0.42, fract(pane.x)).mul(step(0.45, fract(pane.y)));
	const bright = lights.mul(ACROSS.windows).add(roll.mul(0.5).add(0.75)).mul(ACROSS.shade);
	// (Those of its windows with someone in.)
	const home = fract(sin(floor(pane.x).mul(127.1).add(floor(pane.y).mul(311.7))).mul(43758.5453)).toVar();
	const lit = lights.mul(step(1 - ACROSS.lit, home)).mul(mix(float(1), float(-1), step(1 - ACROSS.lit * 0.3, home)));
	return { bright, lit: soft ? mix(lit, float(0.58 * 0.55 * ACROSS.lit), soft) : lit };
}

/** What the rooms behind a building's windows look like: their walls (two colours), floor, ceiling and furniture, and their blinds and curtains. */
export interface RoomUniforms {
	wallA: THREE.UniformNode<"color", THREE.Color>;
	wallB: THREE.UniformNode<"color", THREE.Color>;
	floor: THREE.UniformNode<"color", THREE.Color>;
	ceiling: THREE.UniformNode<"color", THREE.Color>;
	stuff: THREE.UniformNode<"color", THREE.Color>;
	/** How many windows have a blind, curtains, or a net, and whether there are rooms at all. */
	dressing: THREE.UniformNode<"vec4", THREE.Vector4>;
}

/** Where on its window a point is, and what of its room and its light `roomNodes` needs. */
export interface RoomAt {
	/** Across the window (0 to 1), up it (0 to 1), and how high above its storey's floor (metres). */
	u: F;
	v: F;
	height: F;
	/** The window's own steady number. */
	roll: F;
	/** The line of sight to it from the camera, of length 1. */
	view: V3;
	/** How wide and tall the window is, and how high the ceiling (metres). */
	width: F;
	tall: F;
	ceiling: F;
	/** The wall's way along (as `u` runs) and out. */
	across: V3;
	out: V3;
	/** A lamp on inside: warm, or cold. */
	warm: F;
	cold: F;
}

/**
 * What hangs at a window, the same from the street as from its room: a blind part way down, curtains drawn to its sides,
 * or a net across it (how much of each is at (`u`, `v`)). `roll`: the window's own steady number.
 */
function hung(roll: F, u: F, v: F, width: F, tall: F, dressing: V4) {
	const r = (k: number) => hashOf(roll.mul(97.31).add(k * 13.1), k);
	const which = r(11);
	const blinds = dressing.x;
	const curtains = dressing.y;
	const nets = dressing.z;
	const blind = step(which, blinds).mul(step(float(1).sub(r(12).mul(0.65).add(0.12)), v));
	const slats = step(0.5, fract(v.mul(tall).div(0.045)))
		.mul(0.18)
		.add(0.82);
	const curtainWidth = r(12).mul(0.2).add(0.1);
	const curtain = step(blinds, which)
		.mul(step(which, blinds.add(curtains)))
		.mul(step(u, curtainWidth).add(step(float(1).sub(curtainWidth), u)));
	const folds = sin(u.mul(width).mul(38)).mul(0.18).add(0.82);
	const net = step(blinds.add(curtains), which).mul(step(which, blinds.add(curtains).add(nets)));
	const cloth = mix(
		mix(vec3(0.5, 0.47, 0.42), vec3(0.32, 0.12, 0.1), step(0.5, r(13))),
		mix(vec3(0.36, 0.3, 0.16), vec3(0.16, 0.2, 0.28), step(0.5, r(14))),
		step(0.5, r(15)),
	);
	return { blind, slat: vec3(0.45, 0.44, 0.41).mul(slats), curtain, cloth: cloth.mul(folds), net };
}

/**
 * What's seen through a window from outside, as light coming out of it: the room behind (its walls,
 * floor and ceiling, worked out where the line of sight through the glass meets them, as if the room
 * were a box behind the wall: so it moves as a room does, not as a picture on the glass), furniture
 * along its back wall and maybe a doorway out of it; then whatever hangs at the glass, a blind part way
 * down, curtains to the sides or a net. Lit by the day through the window, falling off into the room,
 * and by a lamp in it if one is on. Each window's room is its own: how wide, how deep, which wall colour,
 * what's in it. No texture is read.
 */
export function roomNodes(a: RoomAt, U: RoomUniforms): V3 {
	const r = (k: number) => hashOf(a.roll.mul(97.31).add(k * 13.1), k);
	const vx = a.view.dot(a.across);
	const vy = a.view.y;
	const vz = max(a.view.dot(a.out).negate(), 0.04);
	const half = float(ROOMS.half).add(r(1).mul(0.9));
	const offset = r(2).sub(0.5).mul(1.2);
	const depth = float(ROOMS.depth).add(r(3).mul(1.8));
	const px = a.u.sub(0.5).mul(a.width).sub(offset);
	const py = a.height;
	const sx = step(0, vx).mul(2).sub(1);
	const tx = half.sub(px.mul(sx)).div(max(abs(vx), 1e-4));
	const ty = mix(py, a.ceiling.sub(py), step(0, vy)).div(max(abs(vy), 1e-4));
	const tz = depth.div(vz);
	const t = min(tx, min(ty, tz));
	const hit = vec3(px.add(vx.mul(t)), py.add(vy.mul(t)), vz.mul(t));
	const back = step(tz, min(tx, ty));
	const flat = float(1).sub(back).mul(step(ty, tx));
	const side = float(1).sub(back).sub(flat);
	const onFloor = flat.mul(step(vy, 0));
	const onCeiling = flat.sub(onFloor);

	const wall = mix(U.wallA, U.wallB, step(0.5, r(4)));
	// Along the back wall, a sofa or a desk (or a tall shelf), and in some rooms a doorway into the dark.
	const tallThing = step(r(5), 0.25);
	const stuffTop = mix(r(6).mul(0.45).add(0.45), float(1.9), tallThing);
	const stuffX = r(7).sub(0.5).mul(half);
	const stuffHalf = r(8).mul(0.6).add(0.45);
	const stuff = step(hit.y, stuffTop).mul(step(abs(hit.x.sub(stuffX)), stuffHalf));
	const doorX = stuffX.add(stuffHalf.add(0.75).mul(step(0, stuffX).mul(-2).add(1)));
	const door = step(r(9), 0.45)
		.mul(step(hit.y, 2))
		.mul(step(abs(hit.x.sub(doorX)), 0.42));
	const skirting = step(hit.y, 0.09);
	const backColour = mix(
		mix(wall.mul(float(1).sub(skirting.mul(0.4))), U.stuff.mul(r(10).mul(0.5).add(0.7)), stuff),
		wall.mul(0.12),
		door,
	);
	const albedo = backColour
		.mul(back)
		.add(
			wall
				.mul(0.92)
				.mul(float(1).sub(skirting.mul(0.4)))
				.mul(side),
		)
		.add(U.floor.mul(onFloor))
		.add(U.ceiling.mul(onCeiling));
	// Darker into its corners.
	const corner = back
		.mul(min(half.sub(abs(hit.x)), min(hit.y, a.ceiling.sub(hit.y))))
		.add(side.mul(min(depth.sub(hit.z), min(hit.y, a.ceiling.sub(hit.y)))))
		.add(flat.mul(min(half.sub(abs(hit.x)), depth.sub(hit.z))));
	const shade = smoothstep(0, 0.45, corner).mul(0.4).add(0.6);
	// The day comes in at the window and falls off into the room; a lamp hangs in its middle.
	const daylight = float(1).sub(WEATHER.lamps.mul(0.95));
	const fromWindow = float(1).div(hit.z.mul(ROOMS.falloff).add(1));
	const day = daylight
		.mul(ROOMS.day)
		.mul(fromWindow)
		.mul(onCeiling.mul(-0.45).add(onFloor.mul(0.15)).add(1));
	const lit = a.warm.add(a.cold);
	const lampColour = mix(uniform(new THREE.Color(ROOMS.warm)), uniform(new THREE.Color(ROOMS.cold)), a.cold);
	const lampAt = vec3(0, a.ceiling.sub(0.35), depth.mul(0.55));
	const toLamp = hit.sub(lampAt);
	const lampStrength = mix(float(ROOMS.lamp), float(ROOMS.lampNight), WEATHER.lamps).mul(lit);
	const lamp = lampColour.mul(lampStrength).div(toLamp.dot(toLamp).mul(0.3).add(1));
	const roomLight = albedo.mul(shade).mul(lamp.add(day));

	// At the glass: a blind part way down, curtains drawn to the sides, or a net across it.
	const { blind, slat, curtain, cloth, net } = hung(a.roll, a.u, a.v, a.width, a.tall, U.dressing);
	const screenLight = daylight.mul(ROOMS.screen).add(lampStrength.mul(0.5));
	let seen = mix(roomLight, slat.mul(screenLight), blind);
	seen = mix(seen, cloth.mul(screenLight), curtain);
	seen = mix(seen, vec3(0.7, 0.68, 0.64).mul(screenLight).add(roomLight.mul(0.35)), net.mul(0.6));
	// (A building with no rooms in it shows only its glass.)
	return seen.mul(U.dressing.w);
}

/** A window from the room it's in (the gritty look). */
export const OUT = {
	/** The day through the glass, as whoever's in a dim room sees it: so much brighter than it is (by night, no more). */
	glare: 1.7,
	/** How much of it falls on what's round the glass, close to it: the wall's thickness, and the frame it's behind. */
	reveal: 0.6,
	frame: 0.05,
	/** What comes through a blind, a curtain or a net with the day behind it. */
	through: { blind: 0.3, curtain: 0.2, net: 0.45 },
	/**
	 * The street down there: how far off its road starts and ends, how bright that and the pavements are beside the sky;
	 * and its lamps by night: how far off a row of them is on either pavement, how far apart along it, and how wide and
	 * how bright a pool of light each throws.
	 */
	road: [4.6, 15.4],
	bright: { road: 0.24, pavement: 0.46 },
	lamps: { off: [3.4, 16.6], apart: 13, wide: 2.6, bright: 0.3 },
	/** What the wall's thickness is painted, and the board along its foot. */
	paint: 0xcfc9bb,
	board: 0xe2ddd0,
} as const;

/** Where on its window a point of a wall is, seen from the room, and what of it `dayNodes` needs. */
export interface OutAt {
	/** Across its opening and up it (0 to 1), and the window's own steady number. */
	u: F;
	v: F;
	roll: F;
	/** Where in the world it is; the line of sight to it from the camera, of length 1. */
	at: V3;
	view: V3;
	/** The wall's way along (as `u` runs) and out to the street; and whether it runs along z. */
	across: V3;
	out: V3;
	sideways: F;
	/** How wide and how tall its opening is, and how far through the wall the glass is (metres). */
	width: F;
	tall: F;
	deep: F;
	/** The light in the room, on a pale wall. */
	light: V3;
	/** The window itself, at a place on it (0 to 1 each way): its frame's colour, and how much of it there is glass. */
	sheet: (u: F, v: F) => V4;
}

/**
 * A window from the room it's in, as light coming from it: through the thickness of the wall (worked out where the line
 * of sight meets it, so it has depth) to its frame, and through the glass the sky, over the row across the street and the
 * street at their foot, in the light it is; and whatever hangs there (`hung`). Bright by day, and by night the dark
 * with a few windows lit in it.
 */
export function dayNodes(a: OutAt, dressing: V4): V3 {
	const out = max(a.view.dot(a.out), 0.04);
	const along = a.view.dot(a.across);
	const up = a.view.y;
	const px = a.u.mul(a.width);
	const py = a.v.mul(a.tall);
	const toGlass = a.deep.div(out);
	const toSide = mix(px, a.width.sub(px), step(0, along)).div(max(abs(along), 1e-4));
	const toEnd = mix(py, a.tall.sub(py), step(0, up)).div(max(abs(up), 1e-4));
	const onGlass = step(toGlass, min(toSide, toEnd));
	const onEnd = step(toEnd, toSide);
	const far = min(toSide, toEnd).mul(out).div(a.deep).clamp(0, 1);
	const pane = a.sheet(
		px.add(along.mul(toGlass)).div(a.width).clamp(0.002, 0.998),
		py.add(up.mul(toGlass)).div(a.tall).clamp(0.002, 0.998),
	);

	// What's out there. (The haze lies along the horizon; the higher, the deeper the sky.)
	const row = rowAcross(a.at.add(a.view.mul(float(ACROSS.street).div(out))), a.sideways);
	const sky = mix(DAY.low.rgb, DAY.high.rgb, smoothstep(0.02, 0.6, up).mul(row.there.oneMinus()));
	const lampLit = mix(vec3(0.8, 0.9, 1), vec3(1, 0.72, 0.4), step(0, row.lit))
		.mul(abs(row.lit))
		.mul(ACROSS.glow);
	// (The street, where the line of sight comes down on it.)
	const down = min(a.at.y.div(max(up.negate(), 1e-3)), float(ACROSS.street).div(out));
	const off = down.mul(out);
	const beside = mix(a.at.x, a.at.z, a.sideways).add(along.mul(down)).div(OUT.lamps.apart);
	const road = smoothstep(OUT.road[0], OUT.road[0] + 0.15, off).sub(smoothstep(OUT.road[1], OUT.road[1] + 0.15, off));
	const street = mix(float(OUT.bright.pavement), float(OUT.bright.road), road);
	const toLamp = vec2(
		min(abs(off.sub(OUT.lamps.off[0])), abs(off.sub(OUT.lamps.off[1]))),
		abs(fract(beside).sub(0.5)).mul(OUT.lamps.apart),
	).div(OUT.lamps.wide);
	const pool = toLamp.dot(toLamp).negate().exp().mul(OUT.lamps.bright).mul(row.ground);
	const day = float(1).sub(WEATHER.lamps);
	const there = sky
		.mul(mix(row.bright, street, row.ground))
		.mul(day.mul(OUT.glare - 1).add(1))
		.add(lampLit.add(vec3(1, 0.72, 0.42).mul(pool)).mul(WEATHER.lamps));

	// The frame, dark against it, and the wall's thickness, lit by it, most where it's nearest.
	const window = mix(pane.xyz.mul(DAY.in.rgb.mul(OUT.frame).add(a.light)), there, pane.w);
	const sill = onEnd.mul(step(up, 0));
	const paint = mix(vec3(...new THREE.Color(OUT.paint).toArray()), vec3(...new THREE.Color(OUT.board).toArray()), sill);
	const falls = far
		.mul(0.75)
		.add(0.25)
		.mul(mix(mix(float(0.8), float(0.6), onEnd), float(1.25), sill));
	const reveal = paint.mul(DAY.in.rgb.mul(falls.mul(OUT.reveal)).add(a.light));
	let seen: V3 = mix(reveal, window, onGlass);

	const { blind, slat, curtain, cloth, net } = hung(a.roll, a.u, a.v, a.width, a.tall, dressing);
	const lit = (much: number) => DAY.in.rgb.mul(much).add(a.light);
	seen = mix(seen, vec3(0.7, 0.68, 0.64).mul(lit(OUT.through.net)).add(seen.mul(0.3)), net.mul(0.6));
	seen = mix(seen, cloth.mul(lit(OUT.through.curtain)), curtain);
	seen = mix(seen, slat.mul(1.6).mul(lit(OUT.through.blind)), blind);
	return seen;
}
