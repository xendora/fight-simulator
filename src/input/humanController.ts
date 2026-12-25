import { type InputFrame, makeInput, NEUTRAL } from "../sim/input";
import { angleDelta } from "../sim/vec";
import { GamepadSource, makeOf } from "./gamepad";
import { type PlaysOn, takeUp } from "./inHand";
import { boundTo, KEPT_KEYS, KeyboardSource, type PadSample } from "./keyboard";
import { Latch } from "./latch";
import { TouchSource } from "./touch";

/** What a device that isn't theirs has to say. */
const NOTHING: PadSample = { x: 0, y: 0, buttons: 0 };

/** What a menu is worked with on a keyboard, besides the keys that write something. */
const MENU_KEYS: ReadonlySet<string> = new Set(
	"ArrowUp ArrowDown ArrowLeft ArrowRight Enter NumpadEnter Tab".split(" "),
);

/**
 * Turn a stick direction on screen into a direction on the ground. viewYaw
 * is the camera's yaw (0 = camera on +z looking toward −z).
 */
export function screenToWorld(x: number, y: number, viewYaw: number): { x: number; z: number } {
	const fx = -Math.sin(viewYaw);
	const fz = -Math.cos(viewYaw);
	// right = forward × up
	const rx = -fz;
	const rz = fx;
	return { x: rx * x + fx * y, z: rz * x + fz * y };
}

/**
 * Forward stays where it was for as long as a direction's held, though the camera goes round for a wall meanwhile
 * (radians): up to `most` off what the picture says it is, and from there on it goes along with it. A direction as far
 * as `fresh` off the one that was pressed is a new one, and goes by the picture as it is then; as the stick is moved
 * from `same` to there it comes over to that bit by bit. And it stays where it was through a cut (as much as `cut` from
 * one frame to the next), however far round that went: otherwise it turned them round and back the way they'd come.
 */
const HOLD = { most: Math.PI / 3, same: (15 * Math.PI) / 180, fresh: (40 * Math.PI) / 180, cut: Math.PI / 6 };

/** A stick pushed this far has a direction held on it. */
const PUSHED = 0.3;

/**
 * Keyboard, gamepad and touch screen merged into the same input frames the AI produces. With two people at the one
 * screen, each has a device of their own, and one of these that hears nothing else (`on`: see pair.ts).
 */
export class HumanController {
	readonly keyboard: KeyboardSource;
	readonly gamepad: GamepadSource;
	/** The buttons on the screen, for whoever has nothing else (ui/touchPad.ts tells it what the fingers do). */
	readonly touch = new TouchSource();
	/** Block and running kept up for them, if they've asked for that. */
	readonly latch = new Latch();
	/** Is something being done to their fighter just now: a blow on them, or on their guard (see `Latch.give`)? */
	felt = false;
	/** The buttons of the last sample that were only tapped (down and up again before it was taken). */
	private taps = 0;
	/** Is a menu up? What's pressed is the menu's then, not the fight's. */
	private menu = false;
	/** Buttons pressed for a menu and still held: nothing to the fight until they're let go of. */
	private spent = 0;
	/** Did a button go down in the last sample (with no menu up)? (Or a finger, anywhere but on the stick.) */
	pressed = false;
	/** The gamepad last played with (its index), or -1 if the last thing pressed wasn't on one. */
	onPad = -1;
	/** Has one been played with at all, this visit? */
	usedPad = false;
	/** Called as a button of the gamepad goes down (the browser says nothing when one does). */
	onPadPress: (() => void) | null = null;
	/** Has a key the game answers to gone down since the last sample? */
	keyed = false;
	/** There are two people playing, each with a controller of their own: all that's asked of this one is the menus. */
	aside = false;
	/** The direction being held (on the stick: radians, clockwise from up), if one is; and how far round the camera had gone for a wall as it was pressed. */
	private way: number | null = null;
	private round = 0;
	/** How far round it was in the frame before, and how much of that it went by cuts since the direction was pressed. */
	private was = 0;
	private cut = 0;

	/** @param on the one device it hears (null: whatever there is) */
	constructor(
		private readonly target: Window,
		public on: PlaysOn | null = null,
	) {
		this.keyboard = new KeyboardSource(target);
		this.gamepad = new GamepadSource(undefined, typeof on === "number" ? on : null);
		target.addEventListener("keydown", this.onKey);
	}

	/** Theirs is another gamepad from now on. */
	takeOver(index: number): void {
		this.on = index;
		this.gamepad.only = index;
	}

	/**
	 * A menu has come up, or gone. While one is up, nothing pressed is a move, and nothing pressed for it is one
	 * afterwards: tapped, it's forgotten, and held on, it does nothing till it's let go of. (Every button tapped in
	 * the pause menu once came out as moves on Resume, all at once.) What was held from before it came up, a guard
	 * or a charge, is still held after if it is; and a direction counts whenever it's held.
	 */
	set inMenu(up: boolean) {
		// (Going, by a press: that was the menu's too, and may not have been read yet.)
		if (this.menu && !up) this.sample();
		// (Coming up, it's over the buttons: no finger's on one any more.)
		if (up && !this.menu) this.touch.drop();
		this.menu = up;
	}

	get inMenu(): boolean {
		return this.menu;
	}

	/**
	 * Sample devices once per rendered frame (while a menu's up too: what it's given has to be seen to go by). `viewYaw`
	 * is the camera's, and `round` how much of that is only its having gone round for a wall's sake.
	 */
	read(viewYaw: number, round = 0): InputFrame {
		const { x, y, buttons } = this.sample();
		if (this.menu) return NEUTRAL;
		const w = screenToWorld(x, y, viewYaw - round + this.steady(x, y, round));
		return makeInput(w.x, w.z, buttons);
	}

	/**
	 * How much of the camera's having gone round a wall goes for this direction (see HOLD). Forward turned with the
	 * picture as it did, under a stick nobody had moved: whoever was running at their opponent ran off along the wall.
	 */
	private steady(x: number, y: number, round: number): number {
		const way = Math.hypot(x, y) > 0.1 ? Math.atan2(x, y) : null;
		const moved = way === null || this.way === null ? HOLD.fresh : Math.abs(angleDelta(this.way, way));
		const went = angleDelta(this.was, round);
		this.was = round;
		if (Math.abs(went) > HOLD.cut) {
			this.cut += went;
			this.round += went;
		}
		if (moved >= HOLD.fresh) {
			this.way = way;
			this.round = round;
			this.cut = 0;
		}
		const off = angleDelta(round, this.round);
		const kept = Math.sign(off) * Math.min(Math.abs(off), HOLD.most);
		this.round = round + kept;
		return round + (kept - this.cut) * Math.min(1, Math.max(0, (HOLD.fresh - moved) / (HOLD.fresh - HOLD.same)));
	}

	private sample(): PadSample {
		const k = typeof this.on === "number" ? NOTHING : this.keyboard.sample();
		const p: PadSample | null = this.on === "keyboard" ? null : this.gamepad.sample();
		const t = this.on === null ? this.touch.sample() : NOTHING;
		const all = k.buttons | (p?.buttons ?? 0) | t.buttons;
		const fresh = (k.fresh ?? 0) | (p?.fresh ?? 0) | (t.fresh ?? 0);
		this.pressed = !this.menu && (fresh !== 0 || this.touch.pressed);
		// (Let go of, or pressed again for the fight, a button is the fight's again.)
		this.spent = this.menu ? (this.spent | fresh) & all : this.spent & all & ~fresh;
		this.pickUp();
		// (A button that one of them still holds is held, whatever was done on another.)
		const held = (k.buttons & ~(k.taps ?? 0)) | (p?.buttons ?? 0) | (t.buttons & ~(t.taps ?? 0));
		this.taps = this.menu ? 0 : all & ~held;
		const x = k.x + (p?.x ?? 0) + t.x;
		const y = k.y + (p?.y ?? 0) + t.y;
		let buttons = all & ~this.spent;
		if (!this.menu) {
			// (With a menu up it's left as it is, like a guard they hold themselves: it's still there after.)
			buttons = this.latch.give(buttons, fresh, Math.hypot(x, y) > PUSHED, performance.now() / 1000, this.felt);
			this.taps &= ~this.latch.kept;
		}
		return { x, y, buttons };
	}

	/**
	 * Which of them is in their hands: the one touched last, so what's held on one doesn't take it back from another.
	 * Everything on screen that names a key goes by it (see inHand.ts), and whether there are buttons on the screen.
	 */
	private pickUp(): void {
		const pad = this.gamepad.touched ? this.gamepad.pad : null;
		if (this.gamepad.pressed) this.onPadPress?.();
		// (With two playing, on two things, there's no one thing in hand: each side of the screen is written for its own.)
		if (this.on !== null || (this.aside && !this.menu)) this.usedPad ||= pad !== null;
		else if (this.keyed) {
			this.onPad = -1;
			takeUp("keyboard");
		} else if (pad) {
			this.onPad = pad.index;
			this.usedPad = true;
			takeUp(makeOf(pad.id));
		} else if (this.touch.touched) this.byTouch();
		this.keyed = false;
	}

	/** It's the screen they're playing with. */
	byTouch(): void {
		this.onPad = -1;
		takeUp("touch");
	}

	/** (A key that's nothing to the game, one that turns the sound up, say, isn't playing with the keyboard.) */
	private readonly onKey = (e: KeyboardEvent) => {
		if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
		const menus = this.menu && (e.key?.length === 1 || MENU_KEYS.has(e.code));
		if (menus || boundTo(e.code) !== null || KEPT_KEYS.has(e.code)) this.keyed = true;
	};

	/**
	 * The last sample as it stands after its first tick: without the buttons that were only tapped. A frame
	 * that runs several ticks (a slow machine runs up to fifteen) gives the first tick the sample and the rest
	 * this, so a tap is a press for one tick, as it is at full speed. Reused for them all it would be a hold:
	 * a tapped punch held past `CHARGE.min` becomes a charged one, and a tapped dodge a sprint.
	 */
	held(sample: InputFrame): InputFrame {
		if (this.taps === 0) return sample;
		return { moveX: sample.moveX, moveZ: sample.moveZ, buttons: sample.buttons & ~this.taps };
	}

	dispose(): void {
		this.keyboard.dispose();
		this.target.removeEventListener("keydown", this.onKey);
	}
}
