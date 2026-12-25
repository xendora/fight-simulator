import type { PerspectiveCamera } from "three/webgpu";
import { MOVIE, type Shot, type ShotKind } from "../content/scenes";
import type { SimEvent } from "../sim/events";
import type { Vec3 } from "../sim/vec";
import type { Sight } from "./fightCamera";
import { IMPACTS, type ImpactStyle } from "./impact";

/** Where a shot puts the camera: where it is, what it looks at, how wide it sees (degrees), and its tilt (radians). */
export interface Framing {
	eye: Vec3;
	look: Vec3;
	fov: number;
	roll: number;
	/** What it looks at is this far to one side of the picture's middle (-1: its left edge, 1: its right). */
	aside?: number;
}

/** What a shot is framed on: each fighter's feet and height, and anything flying. */
export interface Subjects {
	/** Feet, as drawn. */
	feet: readonly [Readonly<Vec3>, Readonly<Vec3>];
	/** Height of each, feet to the top of the head. */
	height: readonly [number, number];
	/** Where each one's head is, as drawn (if known: else it's worked out from their height). */
	heads?: readonly [Readonly<Vec3>, Readonly<Vec3>];
	/** The nearer fist of each, as drawn; and for one lying knocked out, the way their face looks. */
	fists?: readonly [Readonly<Vec3>, Readonly<Vec3>];
	gaze?: readonly [Readonly<Vec3> | null, Readonly<Vec3> | null];
	/** The way each faces (if known: else it's toward the other one). */
	facing?: readonly [{ x: number; z: number }, { x: number; z: number }];
	/** A fighter flying from a super hurl: the way they're going (null: nobody). */
	flying: readonly [{ x: number; z: number } | null, { x: number; z: number } | null];
	/** Anybody else lying dead there (a rumble's). */
	dead?: readonly Vec3[];
}

/** How the director shoots. Distances in metres, times in seconds, angles in degrees unless said. */
export const DIRECTING = {
	/** The automatic director holds a shot this long (it goes round the lengths in turn, for a rhythm). */
	lengths: [3.2, 2.4, 3.8, 2.8] as const,
	/** It goes round these shots when nothing in particular is happening. */
	rotation: [
		"wide",
		"overShoulder",
		"tracking",
		"lowAngle",
		"overShoulder",
		"orbit",
		"closeUp",
		"wide",
		"dutch",
		"tracking",
	] as const satisfies readonly ShotKind[],
	/** A blow this heavy (0..1), a counter, or one that ends a string, is cut to from close in across it. */
	impactStrength: 0.75,
	/** And held this long; and not again for so long after. */
	impactFor: 1.3,
	impactEvery: 2.5,
	/** Someone knocked down: a low shot on them, this long. */
	downFor: 1.8,
	/** A blast, a building coming down, a thunderclap, a fault line: wide, this long. */
	wideFor: 2.2,
	/** After a flight ends, it stays behind the one who flew this long. */
	flightAfter: 1,
	/** Never a cut sooner than this after the last one (but for the knockout). */
	minShot: 0.9,
	/** The camera keeps this far in front of a wall (it never goes into one, and nothing is ever cut away). */
	margin: 0.35,
	/** And so much room over a lump of rubble or a piece of furniture, and beside it. */
	beside: 0.15,
	/** And no nearer its subject than this, if a wall pushes it in: then it tries the other side. */
	nearest: 1.1,
	/** To get in front of something in the way it comes nearer than that, but not than this. */
	least: 0.6,
	/** Pushed in nearer than `nearest`, and to less than this share of how far off it was to be, it's no shot of them any more. */
	pushed: 0.7,
	/** A face is there to be looked at with their head up at least this share of their height: lying there, it isn't. */
	up: 0.5,
	/** The lowest it goes (above the street). */
	floor: 0.3,
	/** How quickly it follows its subjects within a shot (1/s): where it is, and where it looks. */
	follow: 4,
	aim: 7,
	/** A shot that has lost sight of who it's about for this long is cut away from. */
	lost: 0.5,
	/** How far up from a subject's chest it looks for a ceiling (a floor slab, a roof): under one there's no shot from above. */
	roofProbe: 6,
} as const;

/** How a director cuts: its rhythm, what it cuts in on, and how hard a blow shakes the picture. */
export interface Cutting {
	lengths: readonly number[];
	rotation: readonly ShotKind[];
	/** The shots it goes round while a fight is on (anyone swung within `calmAfter` seconds). */
	fighting: readonly ShotKind[];
	calmAfter: number;
	/** The moment someone swings, it cuts to this (if not already on it, or in on a blow). Null: it doesn't. */
	onSwing: ShotKind | null;
	/** A blocked blow this heavy is cut in on too (Infinity: never). */
	blockStrength: number;
	/** A blow this heavy (0..1), a counter, an ender (or with `launch`, one that sends them flying) is cut in on. */
	impactStrength: number;
	launch: boolean;
	/** Nothing short of that is: no counter, and no string's last blow, for being one. */
	weightOnly?: boolean;
	/** A shot of the script's is kept this much longer than it asks, if the next isn't there yet (seconds). */
	linger?: number;
	/** The knockout: this shot of whoever's been sent flying. */
	koShot?: ShotKind;
	/** But first the blow itself, from close in, for this long (seconds). */
	koBlow?: number;
	/** Whoever a shot is about is kept in the picture whole, whatever it takes: turned to, and if need be a wider lens (see `keepIn`). */
	keeps?: boolean;
	impactFor: number;
	impactEvery: number;
	/** And from how near (metres), through how tight a lens (degrees). */
	impactReach: number;
	impactLens: number;
	/** Someone knocked down: this shot of them, this long. */
	downShot: ShotKind;
	downFor: number;
	/** A blast, a building coming down, a thunderclap, a fault line. */
	wideShot: ShotKind;
	wideFor: number;
	minShot: number;
	/** What heavy blows do to the picture (see impact.ts). */
	impacts: ImpactStyle;
	/** Metres the camera shakes for a blow of full strength (0: not at all). */
	shake: number;
}

export const CUTTING: Record<"action" | "duel" | "exchange" | "rumble", Cutting> = {
	action: {
		lengths: DIRECTING.lengths,
		rotation: DIRECTING.rotation,
		fighting: DIRECTING.rotation,
		calmAfter: 2,
		onSwing: null,
		blockStrength: Number.POSITIVE_INFINITY,
		impactStrength: DIRECTING.impactStrength,
		launch: false,
		impactFor: DIRECTING.impactFor,
		impactEvery: DIRECTING.impactEvery,
		impactReach: 2.6,
		impactLens: 34,
		downShot: "lowAngle",
		downFor: DIRECTING.downFor,
		wideShot: "wide",
		wideFor: DIRECTING.wideFor,
		minShot: DIRECTING.minShot,
		impacts: IMPACTS.fight,
		shake: 0.04,
	},
	/**
	 * A duel, after the hand-drawn ones it follows: exchanges side-on and far
	 * back, so every move reads; every blow that counts cut in on from a foot
	 * away, the last of an exchange in black and white and a frame of the other
	 * way round, and back out; long shots held in between (the stand-offs are
	 * the script's). Shots run about half a second in an exchange, as there.
	 */
	duel: {
		lengths: [3.4, 2.4, 4.2, 2.8],
		rotation: ["profile", "feet", "eyes", "vista", "overShoulder", "eyes"],
		fighting: ["profile", "profile", "profile", "overShoulder"],
		calmAfter: 2.2,
		onSwing: "profile",
		blockStrength: 0.6,
		impactStrength: 0.5,
		launch: true,
		impactFor: 0.6,
		impactEvery: 0,
		impactReach: 2.2,
		impactLens: 30,
		downShot: "feet",
		downFor: 1.4,
		wideShot: "vista",
		wideFor: 2.6,
		minShot: 0.35,
		impacts: IMPACTS.duel,
		shake: 0.12,
	},
	/**
	 * Blow for blow, as hand-drawn ones are when the two of them are at it
	 * together: side-on throughout and a good way back, so the exchange runs
	 * without a cut, and now and then waist-up on the hands. Only the hardest
	 * blows are cut in on; the rest of the cuts are the script's.
	 */
	exchange: {
		lengths: [6, 5, 7, 5],
		rotation: ["profile"],
		fighting: ["profile"],
		calmAfter: 3,
		onSwing: "profile",
		blockStrength: Number.POSITIVE_INFINITY,
		impactStrength: 0.97,
		launch: false,
		weightOnly: true,
		koShot: "alone",
		linger: 1.5,
		impactFor: 0.5,
		impactEvery: 4,
		impactReach: 2.4,
		impactLens: 32,
		downShot: "profile",
		downFor: 1.2,
		wideShot: "profile",
		wideFor: 1.5,
		minShot: 0.3,
		impacts: IMPACTS.exchange,
		shake: 0.1,
	},
	/**
	 * A rumble: as hard as a duel at the big blows, but never away from the two of them. Every shot of its own has them
	 * both in it, from nearer than a duel's, and moving; it's in close for the blow that sends somebody flying, and for
	 * a knockout on the blow and then round the one who's down.
	 */
	rumble: {
		lengths: [3.2, 2.6, 3.6, 2.8],
		rotation: ["orbit", "twoShot", "tracking", "wide"],
		fighting: ["profile", "orbit", "twoShot", "tracking"],
		calmAfter: 2.2,
		onSwing: null,
		blockStrength: Number.POSITIVE_INFINITY,
		impactStrength: 0.72,
		launch: true,
		koBlow: 0.9,
		keeps: true,
		impactFor: 0.7,
		impactEvery: 1.8,
		impactReach: 3,
		impactLens: 36,
		downShot: "orbit",
		downFor: 1.6,
		wideShot: "wide",
		wideFor: 1.8,
		minShot: 0.6,
		impacts: IMPACTS.rumble,
		shake: 0.12,
	},
};

const DEG = Math.PI / 180;
const ease = (k: number, dt: number) => 1 - Math.exp(-k * dt);
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The shots a fight is followed in (a swing doesn't cut away from these). */
const FIGHTING_SHOTS = new Set<ShotKind>(["profile", "overShoulder", "wide", "tracking", "orbit", "twoShot", "top"]);

/** The shots that are side-on to the two of them: kept to one side of the line, so nobody swaps places on screen. */
const SIDE_ON = new Set<ShotKind>(["profile", "twoShot", "wide", "vista", "alone"]);

/** The shots of the two of them (they must see both). */
const TWO_SHOTS = new Set<ShotKind>([
	"establishing",
	"wide",
	"orbit",
	"tracking",
	"overhead",
	"overShoulder",
	"profile",
	"vista",
	"twoShot",
	"top",
	"field",
]);

/** The shots that look down from high up: no good under a ceiling. */
const FROM_ABOVE = new Set<ShotKind>(["establishing", "overhead", "top", "field"]);

/** What a shot is, while it's on. */
interface Take {
	kind: ShotKind;
	/** Who it's on. */
	on: 0 | 1;
	/** Seconds it's been on. */
	t: number;
	/**
	 * How long it runs (Infinity: to the end). A scripted shot is held that long before the
	 * director may cut away for a blow; its own shots it cuts away from as things happen.
	 */
	hold: number;
	/** Which side of the line it's shot from (chosen at the cut, for the room there). */
	side: 1 | -1;
	/** The line between them as the shot started (a dolly keeps to it). */
	baseX: number;
	baseZ: number;
	/** How far round them, and how much higher, it has gone to see them both (see `Director.framed`). */
	round?: readonly [number, number];
	/** Scripted (from the shot list), not the director's own. */
	scripted: boolean;
	/** As the script asked for it: a shot of a face waits for whoever's lying there to be up (see `faceDown`). */
	waits?: boolean;
	/** For a blow: the point it landed and the way it was going, and how near and how tight to see it from. */
	at?: Vec3;
	reach?: number;
	lens?: number;
	dirX?: number;
	dirZ?: number;
}

/**
 * Frame one shot: where the camera goes for this kind of shot on fighter
 * `on`, `t` seconds into it, shot from `side`. Pure, so it can be tested.
 */
export function frameShot(take: Readonly<Take>, s: Readonly<Subjects>): Framing {
	const a = s.feet[take.on];
	const b = s.feet[1 - take.on] as Vec3;
	const ah = s.height[take.on];
	let dx = b.x - a.x;
	let dz = b.z - a.z;
	let sep = Math.hypot(dx, dz);
	if (sep < 1e-3) {
		dx = take.baseX;
		dz = take.baseZ;
		sep = 0;
	}
	const n = Math.hypot(dx, dz) || 1;
	// The way from the subject to the other one, and across it (to the shot's side).
	const fx = dx / n;
	const fz = dz / n;
	const px = -fz * take.side;
	const pz = fx * take.side;
	const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
	const chest = (p: Readonly<Vec3>, h: number) => ({ x: p.x, y: p.y + h * 0.62, z: p.z });
	const turn = (angle: number, from = { x: fx, z: fz }) => {
		const c = Math.cos(angle * take.side);
		const sn = Math.sin(angle * take.side);
		return { x: from.x * c - from.z * sn, z: from.x * sn + from.z * c };
	};
	const t = take.t;
	switch (take.kind) {
		case "establishing": {
			// From high and far, coming down and in over the first seconds.
			const u = smooth(Math.min(1, t / 5));
			const back = 30 - 14 * u;
			const up = 15 - 10 * u;
			return {
				eye: { x: mid.x + px * back, y: mid.y + up, z: mid.z + pz * back },
				look: { x: mid.x, y: mid.y + 1, z: mid.z },
				fov: 40,
				roll: 0,
			};
		}
		case "wide": {
			const back = Math.max(6.5, sep * 1.15 + 4.5);
			return {
				eye: { x: mid.x + px * back, y: mid.y + 2.2, z: mid.z + pz * back },
				look: { x: mid.x, y: mid.y + 1.1, z: mid.z },
				fov: 42,
				roll: 0,
			};
		}
		case "overShoulder": {
			const look = chest(b, s.height[1 - take.on] as number);
			return {
				eye: { x: a.x - fx * 2.4 + px * 0.8, y: a.y + ah + 0.2, z: a.z - fz * 2.4 + pz * 0.8 },
				look,
				fov: 38,
				roll: 0,
			};
		}
		case "lowAngle": {
			const w = turn(70 * DEG);
			return {
				eye: { x: a.x + w.x * 3.2, y: a.y + 0.35, z: a.z + w.z * 3.2 },
				look: { x: a.x, y: a.y + ah * 0.7, z: a.z },
				fov: 48,
				roll: 0,
			};
		}
		case "closeUp": {
			const w = turn(35 * DEG);
			return {
				eye: { x: a.x + w.x * 1.7, y: a.y + ah * 0.86, z: a.z + w.z * 1.7 },
				look: { x: a.x, y: a.y + ah * 0.8, z: a.z },
				fov: 32,
				roll: 0,
			};
		}
		case "dutch": {
			const w = turn(28 * DEG);
			return {
				eye: { x: a.x + w.x * 3.4, y: a.y + ah * 0.75, z: a.z + w.z * 3.4 },
				look: chest(a, ah),
				fov: 40,
				roll: 14 * DEG * take.side,
			};
		}
		case "orbit": {
			const r = Math.max(5, sep * 0.8 + 3.6);
			const angle = Math.atan2(take.baseX, take.baseZ) + Math.PI / 2 + 0.38 * t * take.side;
			return {
				eye: { x: mid.x + Math.sin(angle) * r, y: mid.y + 2, z: mid.z + Math.cos(angle) * r },
				look: { x: mid.x, y: mid.y + 1.1, z: mid.z },
				fov: 44,
				roll: 0,
			};
		}
		case "tracking": {
			// Alongside, keeping to the line it started on (a dolly), and a little ahead of the subject.
			const bn = Math.hypot(take.baseX, take.baseZ) || 1;
			const qx = (-take.baseZ / bn) * take.side;
			const qz = (take.baseX / bn) * take.side;
			const back = 4.6 + sep * 0.55;
			const centre = { x: a.x + (mid.x - a.x) * 0.7, y: a.y, z: a.z + (mid.z - a.z) * 0.7 };
			return {
				eye: { x: centre.x + qx * back, y: centre.y + 1.4, z: centre.z + qz * back },
				look: { x: centre.x, y: centre.y + 1.1, z: centre.z },
				fov: 40,
				roll: 0,
			};
		}
		case "overhead": {
			const up = 9 + sep * 0.5;
			return {
				eye: { x: mid.x + px * 1.5, y: mid.y + up, z: mid.z + pz * 1.5 },
				look: { x: mid.x, y: mid.y + 0.5, z: mid.z },
				fov: 50,
				roll: 0,
			};
		}
		case "profile": {
			// Side-on, far back through a long lens: both of them full length, every move readable.
			const back = Math.max(10, sep * 1.5 + 8);
			return {
				eye: { x: mid.x + px * back, y: mid.y + 1.15, z: mid.z + pz * back },
				look: { x: mid.x, y: mid.y + 1, z: mid.z },
				fov: 24,
				roll: 0,
			};
		}
		case "vista": {
			// Far and low, pushing in a little: small figures on a lot of ground.
			const back = Math.max(34, sep * 2 + 26) - 4 * smooth(Math.min(1, t / 6));
			return {
				eye: { x: mid.x + px * back, y: mid.y + 1.7, z: mid.z + pz * back },
				look: { x: mid.x, y: mid.y + 2.4, z: mid.z },
				fov: 34,
				roll: 0,
			};
		}
		case "twoShot": {
			const back = Math.max(2.9, sep * 0.8 + 1.8);
			return {
				eye: { x: mid.x + px * back, y: mid.y + 1.35, z: mid.z + pz * back },
				look: { x: mid.x, y: mid.y + 1.27, z: mid.z },
				fov: 30,
				roll: 0,
			};
		}
		case "back": {
			// Low behind them and creeping in, a little to one side: their back, and where they're looking.
			const r = 3.6 - 0.5 * smooth(Math.min(1, t / 4));
			return {
				eye: { x: a.x - fx * r + px * 0.5, y: a.y + 0.45, z: a.z - fz * r + pz * 0.5 },
				look: { x: a.x, y: a.y + ah * 0.62, z: a.z },
				fov: 40,
				roll: 0,
			};
		}
		case "fist": {
			const f = s.fists?.[take.on] ?? { x: a.x, y: a.y + ah * 0.48, z: a.z };
			return {
				eye: { x: f.x + px * 0.95 + fx * 0.25, y: f.y + 0.02, z: f.z + pz * 0.95 + fz * 0.25 },
				look: { x: f.x, y: f.y + 0.03, z: f.z },
				fov: 30,
				roll: 0,
			};
		}
		case "top": {
			const up = Math.max(13, sep * 1.1 + 6);
			return {
				eye: { x: mid.x + px * 0.6, y: mid.y + up, z: mid.z + pz * 0.6 },
				look: { x: mid.x, y: mid.y, z: mid.z },
				fov: 40,
				roll: 0,
			};
		}
		case "alone": {
			return {
				eye: { x: a.x + px * 8.5, y: Math.max(0.5, a.y * 0.6 + 1.1), z: a.z + pz * 8.5 },
				look: { x: a.x, y: a.y + 0.95, z: a.z },
				fov: 26,
				roll: 0,
			};
		}
		case "entrance": {
			// (The round's being called across the middle.)
			const w = turn(26 * DEG);
			const r = ah * (2.1 - 0.12 * Math.min(1, t));
			return {
				eye: { x: a.x + w.x * r, y: a.y + ah * 0.4, z: a.z + w.z * r },
				look: { x: a.x, y: a.y + ah * 0.62, z: a.z },
				fov: 40,
				roll: 0,
				aside: take.on === 0 ? -0.42 : 0.42,
			};
		}
		case "arrival": {
			// Down with them, a little lower than they are: the crowd behind them all the way, and not an empty sky.
			const w = turn(58 * DEG);
			return {
				eye: { x: a.x + w.x * 6.4, y: Math.max(0.6, a.y * 0.86), z: a.z + w.z * 6.4 },
				look: chest(a, ah),
				fov: 44,
				roll: 0,
			};
		}
		case "field": {
			// Over the whole of it: whoever's left, and everybody lying there, coming down a little.
			const all = [a, b, ...(s.dead ?? [])];
			const x = all.reduce((sum, p) => sum + p.x, 0) / all.length;
			const z = all.reduce((sum, p) => sum + p.z, 0) / all.length;
			const r = Math.max(...all.map((p) => Math.hypot(p.x - x, p.z - z)));
			const u = smooth(Math.min(1, t / 4));
			const back = 5 + r * 0.8 - u;
			return {
				eye: { x: x + px * back, y: 7.5 + r * 0.5 - 1.5 * u, z: z + pz * back },
				look: { x, y: 0.4, z },
				fov: 42,
				roll: 0,
			};
		}
		case "victor": {
			// (Whoever they beat may be lying right there: seen over them, not through them. And somewhere else than they
			// were last seen: it's from in front of the one who's won.)
			const u = smooth(Math.min(1, t / 3.5));
			const w = turn((40 - 18 * u) * DEG, s.facing?.[take.on]);
			const r = ah * (2.35 - 0.35 * u);
			return {
				eye: { x: a.x + w.x * r, y: a.y + ah * 0.36, z: a.z + w.z * r },
				look: { x: a.x, y: a.y + ah * 0.58, z: a.z },
				fov: 40,
				roll: 0,
			};
		}
		case "eyes": {
			const down = s.gaze?.[take.on];
			if (down && s.heads) {
				// Lying there: from over their face, as near as that, a little down the body.
				const h = s.heads[take.on];
				const r = 0.95 - 0.2 * smooth(Math.min(1, t / 3));
				return {
					eye: {
						x: h.x + down.x * r + px * 0.25,
						y: h.y + Math.max(0.35, down.y * r),
						z: h.z + down.z * r + pz * 0.25,
					},
					look: { x: h.x, y: h.y, z: h.z },
					fov: 28,
					roll: 0,
				};
			}
			// A face filling the frame, from a little off the line to the other one, creeping in. (The eyes are
			// a hand's width under the top of the head.)
			const w = turn(22 * DEG);
			const r = 1 - 0.18 * smooth(Math.min(1, t / 3));
			const head = s.heads?.[take.on] ?? { x: a.x, y: a.y + ah - 0.13, z: a.z };
			return {
				eye: { x: head.x + w.x * r, y: head.y + 0.03, z: head.z + w.z * r },
				look: { x: head.x, y: head.y, z: head.z },
				fov: 30,
				roll: 0,
			};
		}
		case "feet": {
			// On the ground beside them, looking along it at their feet and the other one beyond.
			const w = turn(100 * DEG);
			return {
				eye: { x: a.x + w.x * 2.4 - fx * 0.8, y: a.y + 0.18, z: a.z + w.z * 2.4 - fz * 0.8 },
				look: { x: a.x + fx * 1.2, y: a.y + 0.45, z: a.z + fz * 1.2 },
				fov: 38,
				roll: 0,
			};
		}
		case "impact": {
			// Close, across the line of the blow and a little behind the one taking it, looking at where it
			// landed: the blow comes in toward the lens.
			const at = take.at ?? chest(a, ah);
			const bx = take.dirX ?? -fx;
			const bz = take.dirZ ?? -fz;
			const bn = Math.hypot(bx, bz) || 1;
			const cx = (-bz / bn) * take.side;
			const cz = (bx / bn) * take.side;
			const r = take.reach ?? 2.6;
			return {
				eye: {
					x: at.x + cx * r + (bx / bn) * 0.45 * r,
					y: Math.max(a.y + 0.6, at.y - 0.2),
					z: at.z + cz * r + (bz / bn) * 0.45 * r,
				},
				look: at,
				fov: take.lens ?? 34,
				roll: 6 * DEG * take.side,
			};
		}
		case "flight": {
			// Behind the one flying, looking on ahead of them.
			const way = s.flying[take.on] ?? { x: take.dirX ?? fx, z: take.dirZ ?? fz };
			const wn = Math.hypot(way.x, way.z) || 1;
			const wx = way.x / wn;
			const wz = way.z / wn;
			const body = chest(a, ah);
			return {
				eye: {
					x: body.x - wx * 4.5 + -wz * 1.2 * take.side,
					y: body.y + 1,
					z: body.z - wz * 4.5 + wx * 1.2 * take.side,
				},
				look: { x: body.x + wx * 3, y: body.y + 0.5, z: body.z + wz * 3 },
				fov: 50,
				roll: 0,
			};
		}
	}
}

/** Something that would hide a fighter and isn't a wall: an upright box (a car, a crate, a bystander, a lump of rubble). */
export interface Blocker {
	x: number;
	z: number;
	/** Its turn about the vertical. */
	yaw: number;
	halfX: number;
	halfZ: number;
	bottom: number;
	top: number;
}

/**
 * How much of the straight line from one point to another is clear of the
 * first `count` blockers (1: all of it). One the line starts inside (what
 * the camera looks at is on it, or in it) doesn't count.
 */
export function blockedAlong(
	from: Readonly<Vec3>,
	to: Readonly<Vec3>,
	blockers: readonly Blocker[],
	count: number,
): number {
	let first = 1;
	for (let i = 0; i < count; i++) {
		const b = blockers[i] as Blocker;
		// Into the box's own frame (turned by -yaw about its centre).
		const c = Math.cos(b.yaw);
		const sn = Math.sin(b.yaw);
		const local = (p: Readonly<Vec3>) => {
			const x = p.x - b.x;
			const z = p.z - b.z;
			return { x: x * c - z * sn, y: p.y, z: x * sn + z * c };
		};
		const p = local(from);
		const q = local(to);
		let enter = 0;
		let exit = 1;
		const slab = (p0: number, p1: number, lo: number, hi: number) => {
			const d = p1 - p0;
			if (Math.abs(d) < 1e-9) return p0 >= lo && p0 <= hi;
			let t0 = (lo - p0) / d;
			let t1 = (hi - p0) / d;
			if (t0 > t1) [t0, t1] = [t1, t0];
			enter = Math.max(enter, t0);
			exit = Math.min(exit, t1);
			return enter <= exit;
		};
		if (!slab(p.x, q.x, -b.halfX, b.halfX) || !slab(p.z, q.z, -b.halfZ, b.halfZ) || !slab(p.y, q.y, b.bottom, b.top))
			continue;
		if (enter <= 0.02) continue;
		first = Math.min(first, enter);
	}
	return first;
}

/** The heights it tries to rise to (above what it looks at) to see over something in the street it can't get in front of. */
const RISES = [1.4, 2.6, 4] as const;

/**
 * Keep the camera out of walls: if a wall stands between what it looks at
 * and where it would be, it comes in to just this side of it. (Buildings are
 * solid to it; nothing is cut away or hidden for it.) Something in the street
 * in the way (a car, a bystander) it comes in front of too, or if that would
 * put it right on top of its subject, rises to look over. Returns how far
 * from what it looks at it ended up.
 */
export function placeClear(f: Framing, sight: Sight | null, blocked?: Sight | null): number {
	const len = keepOutOfWalls(f, sight);
	if (!blocked) return len;
	const clear = blocked(f.look, f.eye);
	if (clear >= 1) return len;
	const keep = Math.max(0, clear - DIRECTING.margin / len);
	if (keep * len >= Math.max(DIRECTING.nearest + 1, len * 0.5)) {
		f.eye.x = f.look.x + (f.eye.x - f.look.x) * keep;
		f.eye.y = f.look.y + (f.eye.y - f.look.y) * keep;
		f.eye.z = f.look.z + (f.eye.z - f.look.z) * keep;
		return keep * len;
	}
	for (const rise of RISES) {
		const up: Framing = { ...f, eye: { x: f.eye.x, y: Math.max(f.eye.y, f.look.y + rise), z: f.eye.z } };
		if (blocked(up.look, up.eye) >= 1) {
			const l = keepOutOfWalls(up, sight);
			f.eye = up.eye;
			return l;
		}
	}
	// (Nothing clear: in front of it, however close. But not on top of them: then it stays, for another shot to be found.)
	if (keep * len < DIRECTING.least) return keep * len;
	f.eye.x = f.look.x + (f.eye.x - f.look.x) * keep;
	f.eye.y = f.look.y + (f.eye.y - f.look.y) * keep;
	f.eye.z = f.look.z + (f.eye.z - f.look.z) * keep;
	return keep * len;
}

/** How far off a shot is from what it looks at. */
const lengthOf = ({ eye, look }: Readonly<Framing>): number =>
	Math.hypot(eye.x - look.x, eye.y - look.y, eye.z - look.z) || 1;

/** Has what's in the way pushed a shot right up against who it's about (from `far` off to `len`)? */
const isPushed = (len: number, far: number): boolean => len < DIRECTING.nearest && len < far * DIRECTING.pushed;

/** Shots of a face, from where it is with them on their feet. */
const FACES: ReadonlySet<ShotKind> = new Set<ShotKind>(["eyes", "closeUp"]);

/** Is this a shot of a face that isn't up there to be seen? (Of somebody knocked out there's one from over them: see "eyes".) */
function faceDown(kind: ShotKind, on: 0 | 1, s: Readonly<Subjects>): boolean {
	const head = s.heads?.[on];
	if (!head || !FACES.has(kind) || (kind === "eyes" && s.gaze?.[on])) return false;
	return head.y - s.feet[on].y < s.height[on] * DIRECTING.up;
}

/** The walls alone (see `placeClear`). */
function keepOutOfWalls(f: Framing, sight: Sight | null): number {
	const ex = f.eye.x - f.look.x;
	const ey = f.eye.y - f.look.y;
	const ez = f.eye.z - f.look.z;
	const len = Math.hypot(ex, ey, ez) || 1;
	if (f.eye.y < DIRECTING.floor) f.eye.y = DIRECTING.floor;
	if (!sight) return len;
	const clear = sight(f.look, f.eye);
	if (clear >= 1) return len;
	const keep = Math.max(0, clear - DIRECTING.margin / len);
	f.eye.x = f.look.x + ex * keep;
	f.eye.y = Math.max(DIRECTING.floor, f.look.y + ey * keep);
	f.eye.z = f.look.z + ez * keep;
	return len * keep;
}

/** Keeping people in the picture: the share of it that's kept clear at each side, and how wide a lens it goes to. */
const KEEP = { x: 0.1, y: 0.1, lens: 64, passes: 4, long: 9 } as const;
/** And how much of that room they're to take up at the least: from too far off for it, the lens is a longer one. */
const FILLS: Partial<Record<ShotKind, number>> = {
	profile: 0.72,
	orbit: 0.68,
	tracking: 0.7,
	wide: 0.6,
	twoShot: 0.72,
	arrival: 0.62,
	alone: 0.5,
	field: 0.95,
};
/** Coming round to where it should be, it's never nearer the middle of them than this share of how far off that is. */
const ROUND = 0.8;
/** How far round them (radians), and how much higher (metres), a shot goes to see them both: the least of them first. */
const NO_WAY_ROUND = [0, 0] as const;
/** The shots of one of them that go round as those of both do. */
const GOES_ROUND: ReadonlySet<ShotKind> = new Set<ShotKind>(["alone", "victor", "lowAngle"]);
const WAYS_ROUND: readonly (readonly [number, number])[] = [
	...[0, 0.8].flatMap((rise) => [0.2, -0.2, 0.4, -0.4, 0.65, -0.65].map((turn) => [turn, rise] as const)),
	...[0, 0.8, 2].flatMap((rise) =>
		[0.95, -0.95, 1.3, -1.3, 1.75, -1.75, 2.3, -2.3, 3].map((turn) => [turn, rise] as const),
	),
	[0, 2],
	[0, 3.4],
];
/** Nearer than this (metres) to either of them is no place to see both from. */
const TOO_NEAR = 2;
/** Something's in front of one of them for this long (seconds), and it goes straight to where it sees them both. */
const BEHIND = 0.2;
/** A film's shape: a screen that's taller has bars above and below. */
const FILM = 2.39;

/** What of the two of them a shot has to have in it: both from head to foot, or whoever it's about. */
export function mustSee(take: Readonly<Pick<Take, "kind" | "on">>, s: Readonly<Subjects>): Vec3[] {
	const crown = (i: 0 | 1, over = 0.2) => {
		const f = s.feet[i];
		const h = s.heads?.[i] ?? { x: f.x, y: f.y + s.height[i] - 0.13, z: f.z };
		return { x: h.x, y: h.y + over, z: h.z };
	};
	const feet = (i: 0 | 1) => {
		const f = s.feet[i];
		return { x: f.x, y: f.y, z: f.z };
	};
	const hips = (i: 0 | 1) => {
		const f = s.feet[i];
		return { x: f.x, y: f.y + s.height[i] * 0.4, z: f.z };
	};
	const other = (1 - take.on) as 0 | 1;
	switch (take.kind) {
		case "overShoulder":
			return [crown(other), feet(other), crown(take.on, 0)];
		case "impact":
			return [crown(take.on, 0.1), hips(take.on), crown(other, 0.1), hips(other)];
		case "field":
			return [crown(0), feet(0), crown(1), feet(1), ...(s.dead ?? [])];
		case "eyes":
		case "closeUp":
			return [crown(take.on, 0.02)];
		case "victor":
		case "entrance":
		case "dutch":
			return [crown(take.on)];
		case "feet":
		case "fist":
		case "back":
		case "flight":
			return [];
		default:
			return TWO_SHOTS.has(take.kind)
				? [crown(take.on), feet(take.on), crown(other), feet(other)]
				: [crown(take.on), feet(take.on)];
	}
}

/**
 * Turn a shot the least it takes to have all of these in the picture, and if they won't all go in, open the lens. What
 * it does is as smooth as they are: nothing at all while they're in it, and more the further out they'd be. If they'd
 * be small in it (under `fills` of the room there is), the lens is a longer one.
 */
export function keepIn(f: Framing, points: readonly Readonly<Vec3>[], aspect: number, fills = 0): void {
	if (points.length === 0) return;
	const seen = Math.min(1, aspect / FILM);
	for (let pass = 0; pass < KEEP.passes; pass++) {
		const { eye, look } = f;
		const far = lengthOf(f);
		const [fx, fy, fz] = [(look.x - eye.x) / far, (look.y - eye.y) / far, (look.z - eye.z) / far];
		const flat = Math.hypot(fx, fz) || 1e-6;
		// To the right of it, and up it.
		const [rx, rz] = [-fz / flat, fx / flat];
		const [ux, uy, uz] = [-rz * fy, flat, rx * fy];
		let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
		for (const p of points) {
			const [dx, dy, dz] = [p.x - eye.x, p.y - eye.y, p.z - eye.z];
			const deep = Math.max(0.25, dx * fx + dy * fy + dz * fz);
			const x = (dx * rx + dz * rz) / deep;
			const y = (dx * ux + dy * uy + dz * uz) / deep;
			x0 = Math.min(x0, x);
			x1 = Math.max(x1, x);
			y0 = Math.min(y0, y);
			y1 = Math.max(y1, y);
		}
		const half = Math.tan((f.fov * DEG) / 2);
		const wide = half * aspect * (1 - 2 * KEEP.x);
		const tall = half * seen * (1 - 2 * KEEP.y);
		// (Too big for it: a wider lens, on the middle of them.)
		const over = Math.max((x1 - x0) / 2 / wide, (y1 - y0) / 2 / tall);
		if (pass === 0 && over < fills) f.fov = Math.max(KEEP.long, (2 * Math.atan((half * over) / fills)) / DEG);
		if (over > 1) f.fov = Math.max(f.fov, Math.min(KEEP.lens, (2 * Math.atan(half * over)) / DEG));
		const now = Math.tan((f.fov * DEG) / 2) / half;
		const shift = (lo: number, hi: number, room: number) =>
			hi - lo > 2 * room ? (lo + hi) / 2 : hi > room ? hi - room : lo < -room ? lo + room : 0;
		const x = shift(x0, x1, wide * now);
		const y = shift(y0, y1, tall * now);
		if (Math.abs(x) < 1e-4 && Math.abs(y) < 1e-4) return;
		f.look = {
			x: look.x + (rx * x + ux * y) * far,
			y: look.y + uy * y * far,
			z: look.z + (rz * x + uz * y) * far,
		};
	}
}

/**
 * The movie's camera. It frames shots (`frameShot`) and cuts between them:
 * to the shot the script asks for as a beat starts (`cue`), and otherwise
 * by itself, going round a rotation of shots and cutting in close on a
 * heavy blow, low on a knockdown, wide on a blast, behind a body flying
 * from a super hurl, and round the one knocked out at the end. Whatever the
 * shot, it keeps in front of walls (`placeClear`), so buildings stay solid.
 */
export class Director {
	/** What stands in the camera's way (the city's standing walls), if anything. */
	sight: Sight | null = null;
	/** What in the street hides a fighter (cars, crates, bystanders), if anything. */
	blocked: Sight | null = null;
	/** Seconds that something's been in front of one of the two it has to have both of (see `Cutting.keeps`). */
	private behind = 0;
	/** How many cuts there have been (for tests, and for the variety). */
	cuts = 0;
	/** Seconds since anyone swung, landed or blocked a blow (a fight on, or a stand-off). */
	private sinceAction = Number.POSITIVE_INFINITY;
	/** How it cuts (see CUTTING). */
	cutting: Cutting = CUTTING.action;

	/** How hard the picture is shaking (metres), and the time it shakes by. */
	private shaking = 0;
	private clock = 0;
	/** How much of it the player wants, 0 to 1 (Options: "Camera shake"). */
	shake = 1;
	/** The side a profile is shot from, kept from one to the next (so they don't swap sides on screen). */
	private axis: 1 | -1 = 1;
	private take: Take | null = null;
	/** The shot the automatic director takes next, and how long it holds it, in turn. */
	private turn = 0;
	/** Seconds since the last cut, and since the last cut in on a blow. */
	private since = 0;
	private sinceImpact = Number.POSITIVE_INFINITY;
	/** The one who last struck (what a neutral shot is on, more often than not). */
	private striker: 0 | 1 = 0;
	/** A knockout: the rest is one shot round the one who's down. */
	private ended = false;
	/** Where the last blow landed, and on whom: a knockout's is seen before the one who's down is. */
	private blow: { on: 0 | 1; at: Vec3 } | null = null;
	/** A cut asked for, made at the next update (when the subjects are known). */
	private pending: Omit<Take, "t" | "side" | "baseX" | "baseZ"> | null = null;
	/** The camera as it is (eased toward the shot). */
	private readonly eye: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly look: Vec3 = { x: 0, y: 0, z: 0 };
	private fov = 45;
	private roll = 0;
	private aside = 0;
	private snap = true;
	/** Seconds the shot has gone without seeing who it's about (it cuts to one that can, before long). */
	private hidden = 0;
	/** There was no shot of them to be had but from right on top of them, or from behind something. */
	private cramped = false;

	/** Back to the start, for a new movie. */
	reset(): void {
		this.take = null;
		this.pending = null;
		this.turn = 0;
		this.since = 0;
		this.sinceImpact = Number.POSITIVE_INFINITY;
		this.striker = 0;
		this.ended = false;
		this.blow = null;
		this.cuts = 0;
		this.snap = true;
		this.shaking = 0;
		this.clock = 0;
		this.sinceAction = Number.POSITIVE_INFINITY;
		this.axis = 1;
	}

	/** The shot it's on (for the tests and the readout). */
	get shot(): { kind: ShotKind; on: 0 | 1; scripted: boolean } | null {
		const t = this.pending ?? this.take;
		return t ? { kind: t.kind, on: t.on, scripted: t.scripted } : null;
	}

	/** The script's shot, as a beat starts (`who`: the beat's fighter). */
	cue(shot: Readonly<Shot>, who: 0 | 1): void {
		// (After a knockout nothing else cuts: only a script that goes on past it.)
		this.cut({
			kind: shot.kind,
			on: shot.on ?? who,
			hold: (shot.hold ?? MOVIE.hold) + (this.cutting.linger ?? 0),
			scripted: true,
			waits: true,
		});
	}

	/** What happened this frame, for the director's own cuts. */
	handle(events: readonly SimEvent[]): void {
		for (const e of events) {
			if (e.type === "attack") this.striker = e.who;
			// (Somebody new: it's a fight again.)
			if (e.type === "enter") this.ended = false;
			if (e.type === "hit") this.blow = { on: e.victim, at: { ...e.point } };
			if (e.type === "attack" || e.type === "hit" || e.type === "block") this.sinceAction = 0;
			// Someone swings: side-on, to see it all (unless it's already that, or in on a blow, or the script's).
			const swing = this.cutting.onSwing;
			if (e.type === "attack" && swing && !this.ended && this.mayCut()) {
				const now = this.pending ?? this.take;
				if (now && now.kind !== swing && now.kind !== "impact" && !FIGHTING_SHOTS.has(now.kind))
					this.cut({ kind: swing, on: e.who, hold: 2.4, scripted: false });
			}
			if (e.type === "block" && e.strength >= this.cutting.blockStrength && !this.ended && this.mayCut()) {
				const v = e.point;
				this.cut({
					kind: "impact",
					on: e.victim,
					hold: this.cutting.impactFor,
					scripted: false,
					at: { x: v.x, y: v.y, z: v.z },
					reach: this.cutting.impactReach,
					lens: this.cutting.impactLens,
				});
			}
			if (e.type === "hit" && e.damage > 0) this.shaking = Math.max(this.shaking, this.cutting.shake * e.strength);
			if (e.type === "ko") {
				this.ended = true;
				const kind = this.cutting.koShot ?? "orbit";
				const { koBlow, impactReach, impactLens } = this.cutting;
				if (koBlow && this.blow?.on === e.victim) {
					const { at } = this.blow;
					const close = { at, reach: impactReach, lens: impactLens };
					this.cut({ kind: "impact", on: e.victim, hold: koBlow, scripted: false, ...close });
					return;
				}
				this.cut({ kind, on: e.victim, hold: Number.POSITIVE_INFINITY, scripted: false });
				return;
			}
			if (this.ended) continue;
			const free = this.mayCut();
			if (e.type === "superHurl") {
				if (!this.holding())
					this.cut({ kind: "flight", on: e.victim, hold: 0.6, scripted: false, dirX: e.dirX, dirZ: e.dirZ });
			} else if (e.type === "hit" && free && this.sinceImpact >= this.cutting.impactEvery && e.damage > 0) {
				const told = !this.cutting.weightOnly && (e.counter || e.ender);
				if (e.strength >= this.cutting.impactStrength || told || (this.cutting.launch && e.launch)) {
					this.sinceImpact = 0;
					const v = e.point;
					this.cut({
						kind: "impact",
						on: e.victim,
						hold: this.cutting.impactFor,
						scripted: false,
						at: { x: v.x, y: v.y, z: v.z },
						reach: this.cutting.impactReach,
						lens: this.cutting.impactLens,
					});
				}
			} else if (e.type === "knockdown" && free && this.take?.kind !== "impact") {
				this.cut({ kind: this.cutting.downShot, on: e.who, hold: this.cutting.downFor, scripted: false });
			} else if (
				free &&
				(e.type === "explosion" ||
					e.type === "clap" ||
					e.type === "fault" ||
					(e.type === "collapse" && e.landed && e.strength >= 0.5))
			) {
				this.cut({ kind: this.cutting.wideShot, on: this.striker, hold: this.cutting.wideFor, scripted: false });
			}
		}
	}

	/** Is a scripted shot still being held? */
	private holding(): boolean {
		if (this.pending?.scripted) return true;
		const t = this.pending ?? this.take;
		return t?.scripted === true && this.since < t.hold;
	}

	/** May the director cut away by itself now? */
	private mayCut(): boolean {
		if (this.pending?.scripted) return false;
		const t = this.pending ?? this.take;
		if (!t) return true;
		if (this.since < this.cutting.minShot) return false;
		return !(t.scripted && this.since < t.hold);
	}

	private cut(next: Omit<Take, "t" | "side" | "baseX" | "baseZ">): void {
		this.pending = next;
	}

	/**
	 * Place the camera for this frame. `dt`: real seconds (the camera moves at its own pace in slow motion).
	 * `still`: the picture's held still for a blow to be seen (see impact.ts): the shake waits.
	 */
	update(camera: PerspectiveCamera, s: Readonly<Subjects>, dt: number, still = false): void {
		this.since += dt;
		this.sinceImpact += dt;
		this.clock += dt;
		this.sinceAction += dt;
		if (!still) this.shaking *= Math.exp(-9 * dt);
		const take = this.take;
		if (take) take.t += dt;
		// Behind someone flying for as long as they fly, and a moment after.
		if (take?.kind === "flight" && s.flying[take.on]) take.hold = this.since + DIRECTING.flightAfter;
		// The director's own next shot, once this one has run its length.
		if (!this.pending && !this.ended && (!take || this.since >= take.hold)) this.next();
		// (A knockout seen close to: now the one who's down.)
		if (!this.pending && this.ended && take && this.since >= take.hold)
			this.cut({ kind: this.cutting.koShot ?? "orbit", on: take.on, hold: Number.POSITIVE_INFINITY, scripted: false });
		// (No cut sooner than `minShot` after the last, but for the knockout's: a beat over quickly waits a moment for its shot.)
		// (And the script's shot of a face waits for whoever's lying there to be up again.)
		const next = this.pending;
		const waits = !!take && !!next?.waits && faceDown(next.kind, next.on, s);
		if (next && !waits && (!take || this.ended || this.since >= this.cutting.minShot)) this.start(next, s);
		const now = this.take;
		if (!now) return;
		const want = this.framed(now, s);
		const far = lengthOf(want);
		const pushed = isPushed(placeClear(want, this.sight, this.blocked), far) && !this.cramped;
		// Lost sight of them (gone through a wall, behind a van, off their feet in a shot of their face), or right on top
		// of them, for more than a moment: another shot.
		const seen = this.sees(want.eye, now, s) && !faceDown(now.kind, now.on, s);
		this.hidden = seen && !pushed ? 0 : this.hidden + dt;
		// (Even the script's own shot: the nearest one that sees them, for what's left of its hold.)
		if (this.hidden > DIRECTING.lost && !this.pending) {
			if (this.holding())
				this.cut({ ...now, waits: false, hold: Math.max(this.cutting.minShot, now.hold - this.since) });
			else if (!this.ended) this.next();
			else this.cut({ ...now });
		}
		// (On its way round to where it sees them both, and something's in the way for more than a moment: straight there.)
		if (this.cutting.keeps && TWO_SHOTS.has(now.kind)) {
			this.behind = this.seesBoth(this.eye, s) ? 0 : this.behind + dt;
			if (this.behind > BEHIND && this.seesBoth(want.eye, s)) this.snap = true;
		} else this.behind = 0;
		if (this.snap) {
			this.behind = 0;
			Object.assign(this.eye, want.eye);
			Object.assign(this.look, want.look);
			this.fov = want.fov;
			this.roll = want.roll;
			this.aside = want.aside ?? 0;
			this.snap = false;
		} else {
			// (A flight is fast: it keeps right up with it.)
			const fast = now.kind === "flight" || now.kind === "alone" || now.kind === "fist" || now.kind === "eyes";
			const k = fast ? 14 : DIRECTING.follow;
			const e = ease(k, dt);
			const l = ease(fast ? 20 : DIRECTING.aim, dt);
			this.eye.x += (want.eye.x - this.eye.x) * e;
			this.eye.y += (want.eye.y - this.eye.y) * e;
			this.eye.z += (want.eye.z - this.eye.z) * e;
			this.look.x += (want.look.x - this.look.x) * l;
			this.look.y += (want.look.y - this.look.y) * l;
			this.look.z += (want.look.z - this.look.z) * l;
			this.fov += (want.fov - this.fov) * e;
			this.roll += (want.roll - this.roll) * e;
			// (Somebody swung right round, or past the lens: it goes round the two of them, never in between.)
			if (this.cutting.keeps && TWO_SHOTS.has(now.kind)) {
				const [a, b] = s.feet;
				const [mx, mz] = [(a.x + b.x) / 2, (a.z + b.z) / 2];
				const least = ROUND * Math.hypot(want.eye.x - mx, want.eye.z - mz);
				const off = Math.hypot(this.eye.x - mx, this.eye.z - mz);
				if (off < least && off > 1e-3) {
					this.eye.x = mx + ((this.eye.x - mx) * least) / off;
					this.eye.z = mz + ((this.eye.z - mz) * least) / off;
				}
			}
		}
		// Eased, it could have swung through a wall's corner: kept out of it again.
		const placed: Framing = { eye: { ...this.eye }, look: this.look, fov: this.fov, roll: this.roll };
		placeClear(placed, this.sight);
		Object.assign(this.eye, placed.eye);
		// (After the easing, so nobody's ever out of the picture for being quick; and not carried over to the next frame,
		// so the shot's still the one it was.)
		if (this.cutting.keeps) {
			placed.look = { ...this.look };
			keepIn(placed, mustSee(now, s), camera.aspect, FILLS[now.kind] ?? 0);
		}
		// A blow shakes the picture (a few centimetres, gone in a moment).
		const a = still ? 0 : this.shaking * this.shake;
		const c = this.clock;
		const jx = a * (Math.sin(c * 71) + 0.6 * Math.sin(c * 43 + 1)) * 0.6;
		const jy = a * (Math.sin(c * 59 + 2) + 0.6 * Math.sin(c * 37)) * 0.6;
		camera.position.set(this.eye.x + jx, this.eye.y + jy, this.eye.z);
		camera.up.set(0, 1, 0);
		camera.lookAt(placed.look.x + jx * 0.5, placed.look.y + jy * 0.5, placed.look.z);
		// (Looking past them, not at them: worked out with them in the middle, so that a wall beside them is nothing to it.)
		if (this.aside !== 0) {
			const across = Math.tan((this.fov * DEG) / 2) * camera.aspect;
			camera.rotateOnWorldAxis(camera.up, Math.atan(this.aside * across));
		}
		if (this.roll !== 0) camera.rotateZ(this.roll);
		if (Math.abs(camera.fov - placed.fov) > 0.01) {
			camera.fov = placed.fov;
			camera.updateProjectionMatrix();
		}
	}

	/**
	 * A shot as it's to be, before what's in the way of it is seen to: or, of two people who have both to be seen
	 * (`Cutting.keeps`), from as little further round them, and higher, as it takes to see them both. Once it has gone
	 * round it stays there till something's in the way again.
	 */
	private framed(take: Take, s: Readonly<Subjects>): Framing {
		const f = frameShot(take, s);
		const both = TWO_SHOTS.has(take.kind);
		if (!this.cutting.keeps || !(both || GOES_ROUND.has(take.kind))) return f;
		const a = s.feet[take.on];
		const b = both ? (s.feet[1 - take.on] as Vec3) : a;
		const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
		const at = ([turn, rise]: readonly [number, number]): Vec3 => {
			const [c, n] = [Math.cos(turn), Math.sin(turn)];
			const [x, z] = [f.eye.x - mid.x, f.eye.z - mid.z];
			return { x: mid.x + x * c + z * n, y: f.eye.y + rise, z: mid.z + z * c - x * n };
		};
		const eye = at(take.round ?? NO_WAY_ROUND);
		// (From where it ends up, that is: brought in from anything that's between it and them.)
		const sees = (from: Vec3) => {
			const kept = { ...f, eye: { ...from }, look: { ...f.look } };
			placeClear(kept, this.sight, this.blocked);
			return this.seesBoth(kept.eye, s, both ? null : take.on);
		};
		if (sees(eye)) return { ...f, eye };
		// (The way it has gone already, first: not to and fro.)
		const way = Math.sign(take.round?.[0] ?? 0) || take.side;
		for (const [turn, rise] of WAYS_ROUND) {
			const to = [turn * way, rise] as const;
			const there = at(to);
			if (!sees(there)) continue;
			take.round = to;
			return { ...f, eye: there };
		}
		return { ...f, eye };
	}

	/** Are they both there to be seen from here, head and hips: no wall in between, nor anything in the street? (Or is the `only` one it's about?) */
	private seesBoth(eye: Readonly<Vec3>, s: Readonly<Subjects>, only: 0 | 1 | null = null): boolean {
		for (const i of [0, 1] as const) {
			if (only !== null && i !== only) continue;
			const f = s.feet[i];
			// (Right up against one of them, the other's behind them or it's between the two.)
			if (only === null && Math.hypot(eye.x - f.x, eye.y - f.y - 1, eye.z - f.z) < TOO_NEAR) return false;
			const head = s.heads?.[i] ?? { x: f.x, y: f.y + s.height[i] - 0.2, z: f.z };
			const hips = { x: f.x, y: Math.min(f.y + s.height[i] * 0.45, head.y), z: f.z };
			for (const p of [head, hips]) {
				if (this.sight && this.sight(eye, p) < 0.97) return false;
				if (this.blocked && this.blocked(p, eye) < 1) return false;
			}
		}
		return true;
	}

	/** The next shot in the rotation, on whoever struck last (or now and then the other one). */
	private next(): void {
		// (While they're at it, the fighting shots; the rest are for between.)
		const fighting = this.sinceAction < this.cutting.calmAfter;
		const rotation = fighting ? this.cutting.fighting : this.cutting.rotation;
		const kind = rotation[this.turn % rotation.length] as ShotKind;
		const on = (this.turn % 3 === 2 ? 1 - this.striker : this.striker) as 0 | 1;
		const hold = this.cutting.lengths[this.turn % this.cutting.lengths.length] as number;
		this.turn++;
		this.cut({ kind, on, hold, scripted: false });
	}

	/**
	 * Make the cut. The shot asked for, from whichever side has more room;
	 * but if from there it can't see who it's about (behind a wall, inside a
	 * building, behind a van), the nearest shot that can: over a shoulder,
	 * low beside them, in close.
	 */
	private start(p: Omit<Take, "t" | "side" | "baseX" | "baseZ">, s: Readonly<Subjects>): void {
		this.pending = null;
		const a = s.feet[p.on];
		const b = s.feet[1 - p.on] as Vec3;
		let baseX = b.x - a.x;
		let baseZ = b.z - a.z;
		if (Math.hypot(baseX, baseZ) < 1e-3) {
			baseX = this.take?.baseX ?? 1;
			baseZ = this.take?.baseZ ?? 0;
		}
		interface Choice {
			take: Take;
			room: number;
			seen: boolean;
			pushed: boolean;
		}
		const tryShot = (kind: ShotKind, on: 0 | 1, side: 1 | -1): Choice => {
			// Under a ceiling there's no shot from high above: one from beside them instead.
			const k = FROM_ABOVE.has(kind) && this.underRoof(s.feet[on], s.height[on]) ? "lowAngle" : kind;
			const take: Take = { ...p, kind: k, on, t: 0, side, baseX, baseZ };
			const f = this.framed(take, s);
			const want = lengthOf(f);
			const height = f.eye.y;
			// (Having to rise over something in the way counts against a side: the shot isn't what was asked.)
			const rose = (y: number) => (y - height > 0.5 ? 0.8 : 1);
			const len = placeClear(f, this.sight, this.blocked);
			const room = (len / want) * rose(f.eye.y);
			const seen = this.sees(f.eye, take, s) && !faceDown(k, on, s);
			return { take, room, seen, pushed: isPushed(len, want) };
		};
		// (Alternate which side is tried first, so the cuts don't all come from one side of the street.)
		// (A profile keeps to the side the last was shot from: crossing the line would swap them on screen.)
		// (Which side that is, is told from the first fighter: seen from the other, it's the other way round.)
		const turned = p.on === 0 ? this.axis : (-this.axis as 1 | -1);
		const first: 1 | -1 = SIDE_ON.has(p.kind) ? turned : this.cuts % 2 === 0 ? 1 : -1;
		const sides = [first, (first === 1 ? -1 : 1) as 1 | -1];
		const other = (1 - p.on) as 0 | 1;
		const choices: [ShotKind, 0 | 1][] = [
			[p.kind, p.on],
			["overShoulder", p.on],
			["overShoulder", other],
			["lowAngle", p.on],
			["closeUp", p.on],
			["lowAngle", other],
		];
		// Of two sides: the first if it has the room, otherwise the roomier.
		const better = (one: Choice, two: Choice) => (one.room >= 0.95 || one.room + 0.05 >= two.room ? one : two);
		const of = (good: Choice[]) => (good.length === 2 ? better(good[0] as Choice, good[1] as Choice) : good[0]);
		// (With none that sees them from any way off, from right by them; and with none of those either, the one asked for.)
		let pick: Choice | undefined;
		let near: Choice | undefined;
		let fallback: Choice | undefined;
		for (const [kind, on] of choices) {
			const both = sides.map((side) => tryShot(kind, on, side));
			const seen = both.filter((c) => c.seen);
			fallback ??= of(both);
			near ??= of(seen);
			pick = of(seen.filter((c) => !c.pushed));
			if (pick) break;
		}
		this.cramped = !pick;
		this.take = ((pick ?? near ?? fallback) as Choice).take;
		if (this.take.kind === "profile") this.axis = this.take.on === 0 ? this.take.side : (-this.take.side as 1 | -1);
		this.hidden = 0;
		this.since = 0;
		this.snap = true;
		this.cuts++;
	}

	/**
	 * Can a camera at `eye` see who the shot is about (their chest, past walls
	 * and whatever stands in the street)? Both of them for a shot of the two,
	 * the one it's on otherwise. (As low as they are just now: somebody lying
	 * there, or down on a knee, isn't to be seen over what hides them.)
	 */
	private sees(eye: Readonly<Vec3>, take: Readonly<Take>, s: Readonly<Subjects>): boolean {
		const both = TWO_SHOTS.has(take.kind);
		for (const i of [0, 1] as const) {
			if (!both && i !== take.on) continue;
			const f = s.feet[i];
			const up = s.height[i] * 0.62;
			const head = s.heads?.[i].y ?? Number.POSITIVE_INFINITY;
			const chest = { x: f.x, y: Math.min(f.y + up, Math.max(f.y + up / 3, head - s.height[i] * 0.2)), z: f.z };
			if (this.sight && this.sight(eye, chest) < 0.97) return false;
			// (From them to it: what they're up against doesn't hide them, and what the camera's up against does.)
			if (this.blocked && this.blocked(chest, eye) < 1) return false;
		}
		return true;
	}

	private underRoof(feet: Readonly<Vec3>, height: number): boolean {
		if (!this.sight) return false;
		const chest = { x: feet.x, y: feet.y + height * 0.62, z: feet.z };
		return this.sight(chest, { x: chest.x, y: chest.y + DIRECTING.roofProbe, z: chest.z }) < 1;
	}
}
