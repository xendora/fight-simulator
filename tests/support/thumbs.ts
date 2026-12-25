import type { ThumbButton } from "../../src/content/touch";
import { layTouch, plightOf, type Spot, type TouchLayout, TouchSource } from "../../src/input/touch";
import type { FighterState } from "../../src/sim/fighter";
import { BUTTON_NAMES, Button, type InputFrame, makeInput } from "../../src/sim/input";

/** How a thumb goes: ticks a tap lasts and there are at least between two, and how far it gets in one (px, six to a mm). */
export const THUMB = { tap: 4, off: 3, speed: 9 } as const;

/** A blow out of a glide or off a run: the thumb slides off what that's held with, onto it. (Otherwise it's lifted.) */
const HELD: ReadonlySet<ThumbButton> = new Set(["Jump", "Dodge"]);
const BLOWS: ReadonlySet<ThumbButton> = new Set(["Punch", "Kick"]);
/** Which finger's which. */
const STICK = 1;
const BUTTONS = 2;
/** All of a push of the stick (px), and how far off it may be and still be where it's meant to be. */
const PUSH = 48;
const THERE = 6;

interface At {
	x: number;
	y: number;
}

/** A step from here toward there, no further than that. */
function toward(from: At, to: At, speed: number): At {
	const d = Math.hypot(to.x - from.x, to.y - from.y);
	const k = d <= speed ? 1 : speed / d;
	return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
}

/**
 * Two thumbs on a phone, no quicker than thumbs are. They're told what's to be pressed as a script would press it on
 * anything else, tick by tick (a stick and buttons), and do it on the screen: the one has the stick; the other has all
 * of the buttons, one at a time, and it takes it as long as it takes to get to each. With one held and another to be
 * pressed as well it slides from the one onto the other. A press that goes with a direction waits for the stick to be
 * there. What the fight's given is what the screen makes of where the two of them are (see input/touch.ts).
 */
export class Thumbs {
	readonly touch = new TouchSource();
	private readonly page: TouchLayout;
	/** The stick's thumb, if it's down; and the other one, wherever it is, and since when it's been down or up. */
	private left: At | null = null;
	private right: At;
	private on: ThumbButton | null = null;
	private since = 0;
	/** What's still to be pressed, and which way the stick's to be then. */
	private readonly next: { button: ThumbButton; bits: number; x: number; y: number }[] = [];
	private was = 0;
	private bits = 0;

	constructor(
		width = 844,
		height = 390,
		private readonly speed: number = THUMB.speed,
	) {
		const edges = { top: 0, right: 0, bottom: 0, left: 0 };
		this.page = this.touch.layout = layTouch(width, height, edges, { big: false, left: false });
		this.right = this.resting;
	}

	/** Between Punch and Kick, over the two of them. */
	private get resting(): At {
		const [p, k] = [this.spot("Punch"), this.spot("Kick")];
		return { x: (p.x + k.x) / 2, y: (p.y + k.y) / 2 };
	}

	private spot(button: ThumbButton): Spot {
		return this.page.spots.find((s) => s.button === button) as Spot;
	}

	/** To be pressed as soon as it can be. (Asked again for what it's on its way to, that's still the one press.) */
	private ask(button: ThumbButton, bits: number, way: At): void {
		if (this.next.at(-1)?.button !== button) this.next.push({ button, bits, ...way });
	}

	/** A tick: what they'd have pressed, by whoever's fighter this is; and what comes of it. */
	play(want: InputFrame, self: Readonly<FighterState>): InputFrame {
		this.touch.plight = plightOf(self.action.kind);
		const fresh = want.buttons & ~this.was;
		this.was = want.buttons;
		const way = { x: want.moveX, y: want.moveZ };
		const both = Button.Block | Button.Grab;
		if ((fresh & both) === both) this.ask("Break", both, way);
		else for (const name of BUTTON_NAMES) if (fresh & Button[name]) this.ask(name, Button[name], way);
		this.steer(this.next[0] ?? way);
		this.press(want.buttons);
		const s = this.touch.sample();
		return makeInput(s.x, -s.y, s.buttons);
	}

	/** The stick's thumb: put down where it is, slid the way it's to go, and off again with nowhere to. */
	private steer(to: At): void {
		const far = Math.hypot(to.x, to.y);
		if (far < 0.1) {
			if (this.left) this.touch.up(STICK);
			this.left = null;
			return;
		}
		const { rest } = this.page;
		if (!this.left) {
			this.left = { ...rest };
			this.touch.down(STICK, rest.x, rest.y);
			return;
		}
		const middle = this.touch.steering ?? rest;
		this.left = toward(this.left, { x: middle.x + to.x * PUSH, y: middle.y + to.y * PUSH }, 2 * this.speed);
		this.touch.move(STICK, this.left.x, this.left.y);
	}

	/** Is the stick where this press is to have it? */
	private pushed(to: At): boolean {
		const at = this.touch.steering;
		if (Math.hypot(to.x, to.y) < 0.1) return at === null;
		return !!at && Math.hypot(at.atX - at.x - to.x * PUSH, at.atY - at.y - to.y * PUSH) < THERE;
	}

	/** The buttons' thumb. */
	private press(wanted: number): void {
		this.since++;
		const next = this.next[0];
		if (this.on) {
			const done = (wanted & this.bits) === 0 && this.since >= THUMB.tap;
			// (Still to be held, with something else to be pressed: from the one onto the other. And out of a glide, or a run.)
			if (next && ((wanted & this.bits) !== 0 || (HELD.has(this.on) && BLOWS.has(next.button)))) {
				this.go(this.spot(next.button));
				this.touch.move(BUTTONS, this.right.x, this.right.y);
				const { x, y, r } = this.spot(next.button);
				if (Math.hypot(this.right.x - x, this.right.y - y) <= r) this.pressed();
			} else if (done) {
				this.touch.up(BUTTONS);
				this.on = null;
				this.since = 0;
			}
			return;
		}
		this.go(next ? this.spot(next.button) : this.resting);
		if (!next || this.since < THUMB.off || !this.pushed(next)) return;
		const { x, y, r } = this.spot(next.button);
		if (Math.hypot(this.right.x - x, this.right.y - y) > r / 2) return;
		this.touch.down(BUTTONS, this.right.x, this.right.y);
		this.pressed();
	}

	private go(to: At): void {
		this.right = toward(this.right, to, this.speed);
	}

	private pressed(): void {
		const now = this.next.shift();
		this.on = now?.button ?? null;
		this.bits = now?.bits ?? 0;
		this.since = 0;
	}
}
