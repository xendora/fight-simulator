import {
	abs,
	cameraPosition,
	float,
	fract,
	max,
	min,
	mix,
	positionWorld,
	sin,
	smoothstep,
	step,
	uniform,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { WEATHER } from "./weather";

/**
 * The rooms seen through a building's windows from outside, in the gritty look: worked out in the
 * buildings' own shader (see `facade`), so every window is still the same program, and what differs from
 * one building to the next is in uniforms.
 */

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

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
	const view = positionWorld.sub(cameraPosition).normalize();
	const vx = view.dot(a.across);
	const vy = view.y;
	const vz = max(view.dot(a.out).negate(), 0.04);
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
	const which = r(11);
	const blinds = U.dressing.x;
	const curtains = U.dressing.y;
	const nets = U.dressing.z;
	const blind = step(which, blinds).mul(step(float(1).sub(r(12).mul(0.65).add(0.12)), a.v));
	const slats = step(0.5, fract(a.v.mul(a.tall).div(0.045)))
		.mul(0.18)
		.add(0.82);
	const curtainWidth = r(12).mul(0.2).add(0.1);
	const curtain = step(blinds, which)
		.mul(step(which, blinds.add(curtains)))
		.mul(step(a.u, curtainWidth).add(step(float(1).sub(curtainWidth), a.u)));
	const folds = sin(a.u.mul(a.width).mul(38)).mul(0.18).add(0.82);
	const net = step(blinds.add(curtains), which).mul(step(which, blinds.add(curtains).add(nets)));
	const cloth = mix(
		mix(vec3(0.5, 0.47, 0.42), vec3(0.32, 0.12, 0.1), step(0.5, r(13))),
		mix(vec3(0.36, 0.3, 0.16), vec3(0.16, 0.2, 0.28), step(0.5, r(14))),
		step(0.5, r(15)),
	);
	const screenLight = daylight.mul(ROOMS.screen).add(lampStrength.mul(0.5));
	let seen = mix(roomLight, vec3(0.45, 0.44, 0.41).mul(slats).mul(screenLight), blind);
	seen = mix(seen, cloth.mul(folds).mul(screenLight), curtain);
	seen = mix(seen, vec3(0.7, 0.68, 0.64).mul(screenLight).add(roomLight.mul(0.35)), net.mul(0.6));
	// (A building with no rooms in it, a shelter or a stall, shows only its glass.)
	return seen.mul(U.dressing.w);
}
