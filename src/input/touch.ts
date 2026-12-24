import { type ThumbButton, TOUCH, UNDER_THUMB } from "../content/touch";
import type { ActionKind } from "../sim/fighter";
import { Button } from "../sim/input";
import type { PadSample } from "./keyboard";

/** What the edges of the screen keep for themselves, the notch and the home bar (px). */
export interface Insets {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

/** One of the buttons, where it is on the page: its middle, and how far it goes out from there (px). */
export interface Spot {
	readonly button: ThumbButton;
	readonly x: number;
	readonly y: number;
	readonly r: number;
}

/** Where everything there is to touch is, on a page this size. */
export interface TouchLayout {
	readonly width: number;
	readonly height: number;
	/** How many times as big as they're written down (see `UNDER_THUMB`). */
	readonly scale: number;
	readonly spots: readonly Spot[];
	/** The stick's half of the page (from here to here, across), and where its ring waits for a thumb. */
	readonly stick: readonly [from: number, to: number];
	readonly rest: { readonly x: number; readonly y: number };
}

/** What they've chosen: bigger buttons, and to have them under the left thumb and the stick under the right. */
export interface TouchChoice {
	big: boolean;
	left: boolean;
}

const between = (v: number, least: number, most: number) => Math.min(most, Math.max(least, v));
const spots = Object.entries(UNDER_THUMB) as [ThumbButton, readonly [number, number, number]][];
/** How far in from the side, and up from the foot, all of the buttons together go. */
const ALL = spots.reduce((a, [, [x, y, r]]) => ({ x: Math.max(a.x, x + r), y: Math.max(a.y, y + r) }), { x: 0, y: 0 });

/** Work out where it all goes on a page this size, clear of what its edges keep for themselves. */
export function layTouch(width: number, height: number, safe: Insets, choice: TouchChoice): TouchLayout {
	const { aside, foot, usual, big, stick } = TOUCH;
	const edge = (size: number, m: typeof aside | typeof foot, inset: number) =>
		Math.max(between(size * m.share, m.least, m.most), inset);
	// (The buttons' side of the page, and the other one.)
	const near = edge(width, aside, choice.left ? safe.left : safe.right);
	const far = edge(width, aside, choice.left ? safe.right : safe.left);
	const low = edge(height, foot, safe.bottom);
	let scale = between(height / usual.height, 1, usual.most);
	if (choice.big) {
		const room = Math.min((height - low - big.top - safe.top) / ALL.y, (width * big.share - near) / ALL.x);
		scale = Math.max(scale, Math.min(scale * big.times, room));
	}
	const across = (x: number) => (choice.left ? x : width - x);
	return {
		width,
		height,
		scale,
		spots: spots.map(([button, [x, y, r]]) => ({
			button,
			x: across(near + x * scale),
			y: height - low - y * scale,
			r: r * scale,
		})),
		stick: choice.left ? [width / 2, width] : [0, width / 2],
		rest: { x: width - across(far + stick.rest[0]), y: height - low - stick.rest[1] },
	};
}

/**
 * How much of the picture there's nothing to press in the way of, across, in the rows so far either side of `y`: what's
 * there to be read (or to point) keeps to it. In the stick's half that's as far as its ring where it waits: a thumb that
 * has put it elsewhere is never far off.
 */
export function roomAt(page: TouchLayout, y: number, half: number): [from: number, to: number] {
	let from = 0;
	let to = page.width;
	for (const s of [...page.spots, { ...page.rest, r: TOUCH.stick.r }]) {
		if (Math.abs(s.y - y) >= half + s.r) continue;
		// (The buttons go no further over than the middle.)
		if (s.x < page.width / 2) from = Math.max(from, s.x + s.r);
		else to = Math.min(to, s.x - s.r);
	}
	return [from, to];
}

/** How it is with their fighter just now, for the two buttons that do one thing or another by it. */
export type Plight = "free" | "caught" | "holding" | "carrying";

const PLIGHTS: Partial<Record<ActionKind, Plight>> = {
	hitstun: "caught",
	launched: "caught",
	held: "caught",
	hold: "holding",
	carry: "carrying",
};
export const plightOf = (doing: ActionKind): Plight => PLIGHTS[doing] ?? "free";

/** What each button presses, as the fight has them. */
function pressedBy(button: ThumbButton, at: Plight): number {
	// (With nothing to break out of, it's a guard: that's what somebody in trouble can use. A grab isn't.)
	if (button === "Break") return at === "caught" ? Button.Block | Button.Grab : Button.Block;
	// (Holding them, it's the hurl; with nobody in hand, it takes hold of them first; and what's overhead is thrown.)
	if (button === "Hurl") return at === "holding" ? Button.Jump : at === "carrying" ? Button.Kick : Button.Grab;
	return Button[button];
}

/** One finger on the screen. */
interface Finger {
	/** The button it's on, and what that presses. */
	on: ThumbButton | null;
	bits: number;
	/** It has the stick: where the middle of that is now, and how far over it's pushed (−1..1; y: up the screen). */
	stick: { x: number; y: number; right: number; up: number } | null;
	x: number;
	y: number;
}

/**
 * A touch screen as a device like the others (see `KeyboardSource`, `GamepadSource`): fingers go down, move and come up
 * whenever they do, and once a frame it says how the stick is and which buttons are down. What a finger does goes by
 * where it's put down: on a button (or the nearest one, a little outside it), or anywhere else in the stick's half of
 * the screen, where the stick then is. It doesn't look at the page: whoever does tells it (ui/touchPad.ts).
 *
 * - A button that's been down and up again between two samples is a press for one tick (`taps`), as a key's is; and one
 *   let go of and pressed again between them is let go of for one sample first, or the fight would never know.
 * - A finger that slides off a button onto another presses that one, and has them both down for that one tick: a glide's
 *   still a glide as it goes from Jump to Punch, and from Block to Grab it's the two of them together. Slid off onto
 *   nothing, it's still on the one it was: nobody feels the edge of a button they can't feel.
 * - The stick's as far over as the thumb is from where it was put down. A thumb that goes on past that takes the middle
 *   of it along, so it's never a long way back.
 */
export class TouchSource {
	/** Where everything is; nothing at all, till that's been said. */
	layout: TouchLayout | null = null;
	/** See `pressedBy`. */
	plight: Plight = "free";
	/**
	 * Had a finger been put down, as of the last sample, since the one before? And was that a press of something: a
	 * button, or the picture, and not only the stick (unless `anywhere` will do)?
	 */
	touched = false;
	pressed = false;
	anywhere = false;
	private put = { down: false, pressed: false };
	private readonly fingers = new Map<number, Finger>();
	/** Gone down since the last sample; slid off since then; and held, as of the last one. */
	private tapped = 0;
	private slid = 0;
	private last = 0;
	private hit = new Set<ThumbButton>();

	/** A finger put down. */
	down(id: number, x: number, y: number): void {
		const page = this.layout;
		this.put.down = true;
		if (!page) return;
		const finger: Finger = { on: null, bits: 0, stick: null, x, y };
		this.fingers.set(id, finger);
		const spot = nearest(page, x, y, TOUCH.slop);
		const steering = [...this.fingers.values()].some((f) => f.stick);
		if (spot) this.press(finger, spot.button);
		else if (!steering && x >= page.stick[0] && x < page.stick[1]) finger.stick = { x, y, right: 0, up: 0 };
		this.put.pressed ||= this.anywhere || !finger.stick;
	}

	/** It has moved. */
	move(id: number, x: number, y: number): void {
		const page = this.layout;
		const finger = this.fingers.get(id);
		if (!page || !finger) return;
		finger.x = x;
		finger.y = y;
		if (finger.stick) push(finger.stick, x, y, page);
		else {
			const spot = nearest(page, x, y, 0);
			if (spot && spot.button !== finger.on) this.press(finger, spot.button);
		}
	}

	/** It's come up, or been lost: taken for a scroll, or by a call. */
	up(id: number): void {
		this.fingers.delete(id);
	}

	/** Every one of them's gone, and nothing's pressed: there's a menu up, or nobody's looking. */
	drop(): void {
		this.fingers.clear();
		this.hit.clear();
		this.tapped = this.slid = this.last = 0;
		this.put = { down: false, pressed: false };
	}

	private press(finger: Finger, button: ThumbButton): void {
		const was = finger.bits;
		finger.on = button;
		this.hit.add(button);
		finger.bits = pressedBy(button, this.plight);
		// (Slid from one that presses the same, and more or less besides, that's held on through it: Block, onto Break.)
		this.slid |= was;
		this.tapped |= finger.bits & ~was;
	}

	/** How it all is now, and what's been pressed since the last time. */
	sample(): PadSample {
		let held = 0;
		let x = 0;
		let y = 0;
		for (const f of this.fingers.values()) {
			held |= f.bits;
			if (f.stick) [x, y] = [f.stick.right, f.stick.up];
		}
		// (Held at the last sample, and pressed again since: it's up for this one, and down in the next.)
		const again = this.tapped & this.last;
		const fresh = this.tapped & ~again;
		const buttons = (held | this.tapped | this.slid) & ~again;
		const taps = buttons & ~held;
		this.last = held & ~again;
		this.tapped = again;
		this.slid = 0;
		this.touched = this.put.down;
		this.pressed = this.put.pressed;
		this.put = { down: false, pressed: false };
		return { x, y, buttons, taps, fresh };
	}

	/** The buttons to be drawn pressed: those with a finger on them, and any that has had one since this was last asked. */
	lit(): ReadonlySet<ThumbButton> {
		const { hit } = this;
		this.hit = new Set();
		for (const f of this.fingers.values()) if (f.on) hit.add(f.on);
		return hit;
	}

	/** The stick, if there's a thumb on it: where its middle is, and where the thumb is (px). */
	get steering(): { x: number; y: number; atX: number; atY: number } | null {
		for (const f of this.fingers.values()) if (f.stick) return { x: f.stick.x, y: f.stick.y, atX: f.x, atY: f.y };
		return null;
	}
}

/** The button here: the nearest whose edge is no more than `slop` px off. */
function nearest(page: TouchLayout, x: number, y: number, slop: number): Spot | null {
	let best: Spot | null = null;
	let least = slop;
	for (const s of page.spots) {
		const off = Math.hypot(x - s.x, y - s.y) - s.r;
		if (off <= least) [best, least] = [s, off];
	}
	return best;
}

/** How far over the stick is with the thumb here; and past all of it, the middle of it goes along. */
function push(stick: NonNullable<Finger["stick"]>, x: number, y: number, page: TouchLayout): void {
	const { full, dead, least, edge } = TOUCH.stick;
	const dx = x - stick.x;
	const dy = y - stick.y;
	// (Put down near the edge of the screen, there may not be the room for all of a push that way: as far as there is,
	// then, is all of it.)
	const room = (to: number) => between(to - edge, least, full);
	const ux = dx / room(dx < 0 ? stick.x : page.width - stick.x);
	const uy = dy / room(dy < 0 ? stick.y : page.height - stick.y);
	const far = Math.hypot(ux, uy);
	const none = dead / full;
	// (From nothing at the edge of the dead zone, so that it's never a jump from a stand to a stride.)
	const over = far <= none ? 0 : Math.min(1, (far - none) / (1 - none)) / far;
	stick.right = ux * over + 0;
	stick.up = 0 - uy * over;
	if (far > 1) {
		stick.x += dx * (1 - 1 / far);
		stick.y += dy * (1 - 1 / far);
	}
}
