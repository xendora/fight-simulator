import { CROWD } from "../content/crowd";
import type { Person } from "../sim/crowd";

/**
 * Where the street's people are looking, what their faces are doing, and which of them is filming it: a head turned to
 * the fight as far as a neck goes, a mouth open to cheer or to scream, eyes that blink.
 *
 * Only to look at. Metres, radians and seconds.
 */

/**
 * A head on its shoulders: how far it turns to either side, up and down; how far round from the way they're going
 * somebody passing by still looks; and the share of what's left of the way it goes, a second.
 */
export const NECK = { turn: Math.PI / 3, up: 0.45, down: 0.7, passing: 2, eases: 6.5 } as const;
/** With the two of them this near each other there's one thing to look at; from this far apart, there's one of them. */
const APART = [3, 5] as const;
/** A blink: how long it takes, and the least and the most there is from one to the next. */
export const BLINK = { takes: 0.14, least: 2.4, most: 6 } as const;

interface Point {
	x: number;
	y: number;
	z: number;
}

/** Which way a head goes: turned to their left from the way the body faces, and bowed. */
export interface Gaze {
	turn: number;
	nod: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/**
 * What somebody watching the fight looks at, into `out`: the middle of it, or, with the two of them well apart, the one
 * they're for (the nearer, if they're for neither). False with nobody to look at.
 */
export function watched(
	p: Readonly<Pick<Person, "x" | "z" | "fan">>,
	fight: readonly Readonly<Point>[],
	out: Point,
): boolean {
	const [a, b] = fight;
	if (!a) return false;
	const c = b ?? a;
	const off = (f: Readonly<Point>) => Math.hypot(f.x - p.x, f.z - p.z);
	const first = p.fan >= 0 ? p.fan === 0 : off(a) <= off(c);
	const apart = clamp((Math.hypot(a.x - c.x, a.z - c.z) - APART[0]) / (APART[1] - APART[0]), 0, 1);
	const share = 0.5 + (first ? -0.5 : 0.5) * apart;
	out.x = a.x + (c.x - a.x) * share;
	out.y = a.y + (c.y - a.y) * share;
	out.z = a.z + (c.z - a.z) * share;
	return true;
}

const spot: Point = { x: 0, y: 0, z: 0 };

/**
 * The way somebody's head would go by itself, into `out`: to the fight, for whoever's watching it, and for anyone
 * passing it who hasn't got it behind them. `facing`: the way their body faces (world); `eyes`: where their head is.
 */
export function gazeOf(
	p: Readonly<Person>,
	facing: number,
	eyes: Readonly<Point>,
	fight: readonly Readonly<Point>[],
	out: Gaze,
): void {
	out.turn = out.nod = 0;
	const watching = p.mood === "watch" || p.mood === "peep";
	// (Sat in a parked car, they look round at it as anybody passing does; under way, at the road.)
	const passing = p.mood === "walk" || (p.mood === "drive" && p.vx === 0 && p.vz === 0);
	if ((!watching && !passing) || !watched(p, fight, spot)) return;
	const far = Math.hypot(spot.x - eyes.x, spot.z - eyes.z);
	const round = wrap(Math.atan2(spot.x - eyes.x, spot.z - eyes.z) - facing);
	if (!watching && (far > CROWD.noticeRange || Math.abs(round) > NECK.passing)) return;
	out.turn = clamp(round, -NECK.turn, NECK.turn);
	out.nod = clamp(Math.atan2(eyes.y - spot.y, far), -NECK.up, NECK.down);
}

/** Is somebody filming it? One in three of those with nothing else in their hands, stood there or at a window. */
export function films(p: Readonly<Person>): boolean {
	if (p.look % 3 !== 0 || p.banner > 0.03 || p.cheer > 0 || p.act || p.job) return false;
	if (p.mood === "peep") return p.lean > 0.7 && p.duck <= 0;
	return p.mood === "watch" && Math.hypot(p.vx, p.vz) < 1;
}
/** Half of them with the phone on its side, in both hands; the rest hold it up in one. */
export const bothHands = (p: Readonly<Pick<Person, "look">>): boolean => p.look % 2 === 0;

/** How open somebody's mouth is, 0 (shut) to 1. `t`: seconds, their own. */
export function mouthOf(p: Readonly<Person>, t: number): number {
	/** From `least` to so much more and back, `at` radians a second. */
	const going = (least: number, more: number, at: number) => least + more * (0.5 + 0.5 * Math.sin(t * at));
	switch (p.mood) {
		case "fly":
		case "held":
			return going(0.8, 0.2, 9);
		case "dead":
			return 0.3;
		case "down":
			return p.hurt || p.doomed ? going(0.2, 0.25, 2.6) : 0.1;
		case "flee":
			return going(0.5, 0.5, 5);
		case "hobble":
			return going(0.12, 0.25, 3.1);
		default:
	}
	if (p.cheer > 0) return going(0.5, 0.5, 11);
	switch (p.act) {
		case "flinch":
		case "ward":
			return 0.7;
		case "crouch":
		case "mouth":
			return 0.6;
		case "point":
			return going(0.25, 0.6, 7);
		case "ears":
			return 0.35;
		case "duck":
		case "kneel":
			return 0.2;
		default:
			return 0;
	}
}

/** A number from 0 to 1 that's always the same for the same two. */
function roll(a: number, b: number): number {
	const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
	return s - Math.floor(s);
}

/** How far down somebody's lids are, 0 (open) to 1: a blink every few seconds, each to their own time. */
export function lidsOf(p: Readonly<Pick<Person, "mood" | "act" | "look">>, time: number): number {
	if (p.mood === "dead") return 1;
	// (Screwed shut, with their arms over their head.)
	if (p.act === "duck" || p.act === "ears") return 0.85;
	const every = BLINK.least + (BLINK.most - BLINK.least) * roll(p.look, 1);
	const on = time / every + roll(p.look, 2);
	const n = Math.floor(on);
	// (Somewhere in this stretch of it, never at the same place in the next.)
	const since = (on - n - 0.05 - 0.8 * roll(p.look, n)) * every;
	if (since <= 0 || since >= BLINK.takes) return 0;
	return Math.min(1, 2.5 * (1 - Math.abs((2 * since) / BLINK.takes - 1)));
}
