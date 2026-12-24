import { float, uniform, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cityArena, type StructureDef, WALL_THICK } from "../src/content/city";
import { CityView } from "../src/render/cityView";
import { relightAir } from "../src/render/dust";
import { type LightName, lightNamed, useLook } from "../src/render/look";
import {
	CEILINGS,
	daylight,
	furnitureLit,
	layRooms,
	ROOM_LIGHT,
	relightRooms,
	roomFrame,
	roomLit,
} from "../src/render/roomLight";
import { ROOM_STEPS } from "../src/render/rubble";
import { WEATHER, weatherOf } from "../src/render/weather";
import { dayNodes } from "../src/render/windowRooms";
import type { Destruction } from "../src/sim/destruction";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";
import { WHOLE_CITY } from "./support/limits";
import { worth } from "./support/nodes";

/**
 * The light in a building's rooms: the day through its windows, its furniture lit as its walls are, and nothing of it out
 * in the street. (The sums are the shader's own, worked out here.)
 */

type Way = [number, number, number];
const LIGHTS: (LightName | null)[] = [null, "day", "evening", "night", "rain", "nightRain", "dusk"];
const city = cityArena();
const indoors = city.structures.filter((s) => s.inside && !s.open);
const storey = (s: StructureDef) => s.grid.rowHeight * s.grid.perStorey;
const bright = (v: number[]) => 0.2126 * (v[0] as number) + 0.7152 * (v[1] as number) + 0.0722 * (v[2] as number);

const relight = (name: LightName | null) => {
	const l = lightNamed(name);
	relightRooms(l, relightAir(l));
	WEATHER.lamps.value = weatherOf(l).lamps;
};
beforeAll(() => {
	standInCanvas();
	useLook("gritty");
	layRooms(city);
	relight(null);
});
afterEach(() => {
	relight(null);
	CEILINGS.array.fill(1);
});

/** How much of the day gets to a point of a building's room, looking one way. */
const day = (s: StructureDef, [x, y, z]: Way, face: Way) => {
	const rise = y - Math.floor((y + 0.01) / storey(s)) * storey(s);
	return worth(daylight(vec3(x, y, z), vec3(...face), float(rise), roomFrame(s)))[0] as number;
};
/** The light on a wall of a room, and on a side of a piece of its furniture. */
const onWall = (s: StructureDef, [x, y, z]: Way, face: Way) =>
	bright(worth(roomLit(vec3(x, y, z), vec3(...face), float(y), roomFrame(s), float(ROOM_LIGHT.wall))));
const onThing = (s: StructureDef, at: Way, face: Way) =>
	bright(worth(furnitureLit(vec3(...at), vec3(...face), float(city.structures.indexOf(s)))));

/** Every window of a building's ground storey: its middle, and which way it looks out. */
const windowsOf = (s: StructureDef) => {
	const low = s.chunks.filter((c) => c.kind === "window" && c.center.y < storey(s));
	return low.flatMap((c) => {
		const [x, z] = [c.center.x - s.center.x, c.center.z - s.center.z];
		const side = s.size.x / 2 - Math.abs(x) < s.size.z / 2 - Math.abs(z);
		const out: Way = side ? [Math.sign(x), 0, 0] : [0, 0, Math.sign(z)];
		return [{ c, side, out }];
	});
};

describe("the light in a room", () => {
	it("comes in where its windows are, on every wall of every building", () => {
		expect(indoors.length).toBeGreaterThan(8);
		for (const s of indoors) {
			const windows = windowsOf(s);
			expect(windows.length, s.name).toBeGreaterThan(3);
			for (const { c, side, out } of windows) {
				// A step in from the wall, looking at it: in front of the window, and in front of the wall beside it.
				const inFrom = (side ? s.size.x : s.size.z) / 2 - WALL_THICK - 0.25;
				const at = (along: number): Way => {
					const [x, z] = [s.center.x + out[0] * inFrom, s.center.z + out[2] * inFrom];
					return side ? [x, c.center.y, c.center.z + along] : [c.center.x + along, c.center.y, z];
				};
				// (On the side of it toward the middle of the wall: in a corner there's the other wall's light as well.)
				const off = side ? c.center.z - s.center.z : c.center.x - s.center.x;
				const wide = (side ? s.grid.cd : s.grid.cw) * (off > 0 ? -1 : 1);
				const [before, beside] = [day(s, at(0), out), day(s, at(wide), out)];
				if (s.palette === "glass") expect(before / beside, s.name).toBeLessThan(1.3);
				else expect(before, `${s.name}, ${c.center.x}, ${c.center.z}`).toBeGreaterThan(beside * 2);
				// (And the window's own wall has next to none of it.)
				const own = at(0).map((v, k) => v + (out[k] as number) * 0.2) as Way;
				expect(day(s, own, out.map((v) => -v || 0) as Way)).toBeLessThan(before * 0.5);
			}
			// It reaches from the windows' sills to their heads, as they were built.
			const [from, to] = worth(roomFrame(s).rows);
			const low = Math.min(...windows.map(({ c }) => c.center.y - c.half.y));
			const high = Math.max(...windows.map(({ c }) => c.center.y + c.half.y));
			expect(from, s.name).toBeGreaterThanOrEqual(low - 0.02);
			expect(to, s.name).toBeLessThanOrEqual(high + 0.02);
			expect((to as number) - (from as number), s.name).toBeGreaterThan((high - low) * 0.7);
		}
	});

	it("falls off into the room, and a glass front lets in far more", () => {
		const s = city.structures.find((b) => b.name === "Warehouse") as StructureDef;
		const north = s.center.z - s.size.z / 2 + WALL_THICK;
		const seen = [0.5, 1, 2, 3, 4].map((d) => day(s, [s.center.x, 1.4, north + d], [0, 0, -1]));
		for (let k = 1; k < seen.length; k++) expect(seen[k]).toBeLessThan(seen[k - 1] as number);
		const lightest = (b: StructureDef) =>
			day(b, [b.center.x, 1.4, b.center.z - b.size.z / 2 + WALL_THICK + 1.5], [0, 0, -1]);
		const offices = city.structures.find((b) => b.name === "Offices") as StructureDef;
		expect(lightest(offices)).toBeGreaterThan(lightest(s) * 2);
	});

	it("is on the furniture as it is on the walls, in any light", () => {
		for (const light of LIGHTS) {
			relight(light);
			for (const s of indoors) {
				for (const face of [
					[1, 0, 0],
					[0, 0, 1],
					[-1, 0, 0],
				] as Way[]) {
					const at: Way = [s.center.x + s.size.x / 4, 1.1, s.center.z - s.size.z / 4];
					const [wall, thing] = [onWall(s, at, face), onThing(s, at, face)];
					expect(thing, `${s.name}, ${light}`).toBeGreaterThan(0.03);
					expect(thing / wall, `${s.name}, ${light}`).toBeGreaterThan(0.8);
					expect(thing / wall, `${s.name}, ${light}`).toBeLessThan(1.25);
				}
			}
		}
	});

	it("goes with nothing out of the building, nor with what has come down", () => {
		const ways: Way[] = [
			[1, 0, 0],
			[-1, 0, 0],
			[0, 0, 1],
			[0, 0, -1],
			[0, 1, 0],
			[0, -1, 0],
		];
		relight("night");
		for (const s of indoors) {
			const [hx, hz] = [s.size.x / 2, s.size.z / 2];
			const out: Way[] = [
				[s.center.x + hx + 0.1, 0.5, s.center.z],
				[s.center.x - hx - 3, 0.5, s.center.z + 1],
				[s.center.x + 1, 0.5, s.center.z + hz + 0.1],
				[s.center.x, 0.5, s.center.z - hz - 1],
				[s.center.x, s.grid.wallTop + 1.5, s.center.z],
			];
			for (const at of out) for (const face of ways) expect(onThing(s, at, face), `${s.name} ${at} ${face}`).toBe(0);
			// (A street door hangs in the wall: lit where it looks into the room, and not where it looks out.)
			const door: Way = [s.center.x, 1, s.center.z + hz - 0.3];
			expect(onThing(s, door, [0, 0, 1]), s.name).toBe(0);
			expect(onThing(s, door, [0, 0, -1]), s.name).toBeGreaterThan(0.03);
			// With its ceiling down there's no light left in it, on any storey.
			CEILINGS.array[city.structures.indexOf(s)] = 0;
			for (const y of [0.5, storey(s) + 0.5]) {
				for (const face of ways) expect(onThing(s, [s.center.x + 1, y, s.center.z + 1], face), s.name).toBe(0);
			}
		}
	});
});

describe("a window, from the room it's in", () => {
	/** What's seen at a place on one, looking so far up: glass there, or its frame; and what hangs at it. */
	const seen = (glass: number, hung: Way, v = 0.6, up = 0.1) =>
		bright(
			worth(
				dayNodes(
					{
						u: float(0.5),
						v: float(v),
						roll: float(0.3),
						at: vec3(3, 1.8, 0),
						view: vec3(0, up, Math.sqrt(1 - up * up)),
						across: vec3(1, 0, 0),
						out: vec3(0, 0, 1),
						sideways: float(0),
						width: float(0.6),
						tall: float(1.5),
						deep: float(0.36),
						light: vec3(0.1, 0.1, 0.1),
						sheet: () => vec4(0.05, 0.05, 0.05, glass),
					},
					uniform(new THREE.Vector4(...hung, 1)),
				),
			),
		);
	const nothing: Way = [0, 0, 0];

	it("is brighter than the room by day, most in the sun, and dark by night", () => {
		const s = city.structures.find((b) => b.name === "Apartments") as StructureDef;
		const over = (light: LightName | null) => {
			relight(light);
			// (Beside a pale wall well into the room.)
			return seen(1, nothing) / (0.6 * onWall(s, [s.center.x + 0.2, 1.4, s.center.z - 2.5], [1, 0, 0]));
		};
		for (const light of [null, "day"] as const) expect(over(light), `${light}`).toBeGreaterThan(1.8);
		for (const light of ["evening", "rain"] as const) expect(over(light), light).toBeGreaterThan(1.1);
		for (const light of ["night", "nightRain"] as const) expect(over(light), light).toBeLessThan(0.3);
		for (const light of LIGHTS) {
			relight(light);
			expect(seen(0, nothing), `its frame, ${light}`).toBeLessThan(0.02);
		}
	});

	it("has less of the day come through a blind, and less to be made out through a net", () => {
		relight("day");
		const sky = (hung: Way) => seen(1, hung, 0.75, 0.5);
		const street = (hung: Way) => seen(1, hung, 0.95, -0.3);
		const blind: Way = [1, 0, 0];
		const net: Way = [0, 0, 1];
		expect(sky(blind)).toBeLessThan(sky(nothing) * 0.8);
		expect(sky(blind)).toBeGreaterThan(sky(nothing) * 0.1);
		const clear = Math.abs(sky(nothing) - street(nothing));
		expect(Math.abs(sky(net) - street(net))).toBeLessThan(clear * 0.8);
		expect(Math.abs(sky(net) - street(net))).toBeGreaterThan(clear * 0.2);
	});
});

describe("what's drawn in the rubble's material", () => {
	it(
		"is told whose room it's in if it's furniture, and nothing else is",
		async () => {
			const sim = await Sim.create({ arena: city, seed: 1 });
			const view = new CityView(city, sim.destruction as Destruction);
			// biome-ignore lint/suspicious/noExplicitAny: what a view keeps to itself
			const v = view as any;
			for (const b of v.buildings) v.open(b);
			const stuffOf = (mesh: THREE.InstancedMesh) => mesh.geometry.getAttribute("stuff") as THREE.BufferAttribute;
			/** The building an instance is lit as part of (-1: none), and the kind of thing it's made of. */
			const told = (stuff: THREE.BufferAttribute, i: number) => {
				const kind = Math.floor(stuff.getX(i) + 0.5);
				return { kind, building: Math.round((stuff.getX(i) - kind) * ROOM_STEPS) - 1 };
			};
			let furniture = 0;
			for (const f of v.fittings) {
				if (f.pane >= 0) continue;
				// (What's in what's open to the street, or on the outside of a building, is in the street's light.)
				const out = (city.structures[f.home] as StructureDef).open || f.def.outside !== undefined;
				for (let k = 0; k < f.parts.length; k++) {
					expect(told(stuffOf(f.on.mesh), f.index + k).building).toBe(out ? -1 : f.home);
					furniture++;
				}
			}
			expect(furniture).toBeGreaterThan(500);
			let others = 0;
			view.group.traverse((o) => {
				const mesh = o as THREE.InstancedMesh;
				if (mesh.name === "furniture" || !mesh.geometry?.getAttribute("stuff")) return;
				for (let i = 0; i < stuffOf(mesh).count; i++) expect(told(stuffOf(mesh), i).building).toBe(-1);
				others++;
			});
			expect(others).toBeGreaterThan(1);
			sim.dispose();
		},
		WHOLE_CITY,
	);
});
