import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CAUSES } from "../src/content/coach";
import { heroes } from "../src/content/fighters";
import { LESSONS, wordsOf } from "../src/content/lessons";
import { OWN_POWER, POWER_NAMES } from "../src/content/power";
import { SITUATIONS } from "../src/content/situations";
import { type ThumbButton, TOUCH, UNDER_THUMB } from "../src/content/touch";
import { takeUp } from "../src/input/inHand";
import { breakKeys, hurlKeys, keyFor, keysOf, moveKeys, withKeys } from "../src/input/keyboard";
import { type Insets, layTouch, roomAt, type TouchChoice, type TouchLayout, TouchSource } from "../src/input/touch";
import { setOwnPower } from "../src/input/touchPictures";
import { BUTTON_NAMES, Button } from "../src/sim/input";
import { moveListHtml } from "../src/ui/hud";
import { controls } from "../src/ui/menu";

/** A touch screen as something to play with: the buttons and the stick on it, and fingers (see input/touch.ts). */

const NONE: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
/** An iPhone's, held sideways: the notch's width kept clear at both sides, and the home bar along the foot. */
const NOTCH: Insets = { top: 0, right: 59, bottom: 21, left: 59 };
const USUAL: TouchChoice = { big: false, left: false };

/** Phones held sideways: the page they give, and what their edges keep. The last three have the browser's bars up. */
const PHONES: readonly [string, number, number, Insets][] = [
	["a small Android", 640, 360, NONE],
	["an iPhone SE", 667, 375, NONE],
	["a usual one", 844, 390, NONE],
	["a big one", 932, 430, NONE],
	["an iPhone 15, full screen", 852, 393, NOTCH],
	["an iPhone 15 in Safari", 852, 343, NOTCH],
	["an iPhone 15 Pro Max in Safari", 932, 380, NOTCH],
	["a small Android with its bars", 640, 304, NONE],
];

const CHOICES: readonly TouchChoice[] = [
	USUAL,
	{ big: true, left: false },
	{ big: false, left: true },
	{ big: true, left: true },
];

const spotOf = (page: TouchLayout, button: ThumbButton) => {
	const spot = page.spots.find((s) => s.button === button);
	if (!spot) throw new Error(`no ${button}`);
	return spot;
};

describe("where the buttons are", () => {
	/** Every phone, however they've asked for it. */
	const all = (check: (page: TouchLayout, safe: Insets, name: string, choice: TouchChoice) => void) => {
		for (const [name, w, h, safe] of PHONES)
			for (const choice of CHOICES)
				check(layTouch(w, h, safe, choice), safe, `${name}, ${JSON.stringify(choice)}`, choice);
	};

	it("each is big enough for a thumb, with room between it and the next", () => {
		all((page, _, name) => {
			expect(page.spots).toHaveLength(Object.keys(UNDER_THUMB).length);
			for (const [i, a] of page.spots.entries()) {
				expect(a.r * 2, `${name}: ${a.button}`).toBeGreaterThanOrEqual(48);
				for (const b of page.spots.slice(i + 1)) {
					const gap = Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;
					expect(gap, `${name}: ${a.button} and ${b.button}`).toBeGreaterThanOrEqual(9);
				}
			}
			// (The two pressed most are the biggest there are, and the nearest to where the thumb comes in.)
			const [punch, kick, grab] = (["Punch", "Kick", "Grab"] as const).map((b) => spotOf(page, b));
			expect(Math.min(punch?.r ?? 0, kick?.r ?? 0), name).toBeGreaterThan(grab?.r ?? 99);
		});
	});

	it("they're all on the page, clear of the notch, the home bar and the top of the picture, and out of the stick's half", () => {
		all((page, safe, name, choice) => {
			for (const s of page.spots) {
				const at = `${name}: ${s.button}`;
				expect(s.x - s.r, at).toBeGreaterThanOrEqual(safe.left + 8);
				expect(page.width - s.x - s.r, at).toBeGreaterThanOrEqual(safe.right + 8);
				expect(page.height - s.y - s.r, at).toBeGreaterThanOrEqual(safe.bottom + 8);
				expect(choice.left ? page.stick[0] - s.x : s.x - page.stick[1], at).toBeGreaterThan(s.r + 12);
				// (What's said of the two of them, and their bars, is up there: see ui/hud.ts.)
				if (page.height >= 343) expect(s.y - s.r, at).toBeGreaterThanOrEqual(80);
			}
			const { rest, stick } = page;
			expect(rest.x, name).toBeGreaterThan(stick[0] + 60);
			expect(rest.x, name).toBeLessThan(stick[1] - 60);
			expect(rest.y, name).toBeLessThan(page.height - safe.bottom - 60);
		});
	});

	it("within a thumb's reach of the corner: 45 mm, at six pixels to one", () => {
		for (const [name, w, h, safe] of PHONES) {
			const page = layTouch(w, h, safe, USUAL);
			for (const s of page.spots) {
				const far = Math.hypot(w - safe.right - s.x, h - safe.bottom - s.y);
				expect(far, `${name}: ${s.button}`).toBeLessThan(45 * 6 * page.scale);
			}
		}
	});

	it("under the left thumb it's all the other way round, and bigger is as much bigger as there's room for", () => {
		const right = layTouch(844, 390, NONE, USUAL);
		const left = layTouch(844, 390, NONE, { big: false, left: true });
		for (const s of right.spots) expect(spotOf(left, s.button).x).toBeCloseTo(844 - s.x);
		expect(left.rest.x).toBeCloseTo(844 - right.rest.x);
		expect([left.stick, right.stick]).toEqual([
			[422, 844],
			[0, 422],
		]);
		const punch = (w: number, h: number, big: boolean) => spotOf(layTouch(w, h, NONE, { big, left: false }), "Punch").r;
		expect(punch(844, 390, true)).toBeGreaterThan(punch(844, 390, false) * 1.15);
		expect(punch(640, 360, true)).toBeGreaterThan(punch(640, 360, false) * 1.02);
		// (No room for it at all, they're as big as ever, and never smaller.)
		expect(punch(640, 304, true)).toBe(punch(640, 304, false));
	});
});

describe("what's to be read beside them", () => {
	it("has all there is of a row between the stick and the buttons, and nothing to press in the way of any of it", () => {
		for (const [name, w, h, safe] of PHONES)
			for (const choice of CHOICES) {
				const page = layTouch(w, h, safe, choice);
				const round = [...page.spots, { ...page.rest, r: TOUCH.stick.r }];
				for (let y = 0; y <= h; y += 7)
					for (const half of [8, 20, 40]) {
						const [from, to] = roomAt(page, y, half);
						const at = `${name}, ${JSON.stringify(choice)}: ${half} px either side of ${y}`;
						expect([from >= 0, to <= w, from < to], at).toEqual([true, true, true]);
						const inWay = round.filter((s) => Math.abs(s.y - y) < half + s.r);
						for (const s of inWay) expect(s.x + s.r <= from || s.x - s.r >= to, at).toBe(true);
						// (And no less than there is: it ends at one of them, or at the edge of the page.)
						const ends = (x: number) => round.some((s) => Math.abs(Math.abs(s.x - x) - s.r) < 0.001);
						expect([from === 0 || ends(from), to === w || ends(to)], at).toEqual([true, true]);
					}
				// (Along the top, where the bars are, it's nearly all of it.)
				const [from, to] = roomAt(page, 30, 30);
				expect(to - from, name).toBeGreaterThan(w * 0.7);
			}
	});
});

describe("what they're called", () => {
	afterEach(() => {
		takeUp("keyboard");
		setOwnPower(OWN_POWER.kestrel);
	});
	const pictured = (html: string) =>
		[...html.matchAll(/<svg class="pad-pic"[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
	const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, " ").replace(/<[^>]*>/g, " ");

	it("each by its own name, as it's drawn on the screen; and what takes two buttons elsewhere is the one", () => {
		takeUp("touch");
		const six = ["Punch", "Kick", "Grab", "Block", "Jump", "Dodge"] as const;
		expect(six.map((b) => pictured(keyFor(b)))).toEqual(six.map((b) => [b]));
		expect([pictured(keyFor("pause")), pictured(moveKeys())]).toEqual([["Pause"], ["the stick"]]);
		expect(pictured(keysOf("→P P K"))).toEqual(["Punch", "Punch", "Kick"]);
		expect(breakKeys().flatMap(pictured)).toEqual(["Break"]);
		expect(hurlKeys().flatMap(pictured)).toEqual(["Hurl", "Hurl"]);
		expect(pictured(withKeys("press {Break}"))).toEqual(["Break"]);
		// (The power that's a hero's own has that one's name, and its drawing.)
		for (const { moveset } of heroes()) {
			setOwnPower(OWN_POWER[moveset]);
			expect(pictured(keyFor("Clap"))).toEqual([POWER_NAMES[OWN_POWER[moveset]].short]);
		}
		// (Everywhere else it's the two of them.)
		takeUp("keyboard");
		expect([breakKeys(), hurlKeys()]).toEqual([
			["L", "I"],
			["I", "Space"],
		]);
		expect(withKeys("press {Break}:")).toBe("press <kbd>L</kbd> and <kbd>I</kbd> together:");
	});

	it("nothing there is to read names a key, or a button that isn't there, and all of them are named somewhere", () => {
		takeUp("touch");
		const usual = /(?<![\w'’.])(J|K|I|L|U|N|M|Esc|Space|Shift|W A S D)(?![\w'’])/g;
		const told = [
			...heroes().map((h) => moveListHtml(h)),
			...controls().flat(),
			...LESSONS.flatMap((l) => heroes().map((h) => withKeys(wordsOf(l, h.moveset, true).say))),
			...SITUATIONS.map((l) => withKeys(l.say)),
			...Object.values(CAUSES).flatMap((c) => [c.what, withKeys(c.answer), withKeys(c.drill.say)]),
		];
		for (const text of told) expect(words(text).match(usual) ?? [], text).toEqual([]);
		const seen = new Set(told.flatMap(pictured));
		const theirs = heroes().map((h) => POWER_NAMES[OWN_POWER[h.moveset]].short);
		for (const b of [...BUTTON_NAMES.filter((n) => n !== "Clap"), "Break", "Hurl", "the stick", ...theirs])
			expect(seen, b).toContain(b);
		expect([...seen].filter((b) => /^(A|B|X|Y|LB|RB|LT|RT|left stick|right stick)$/.test(b ?? ""))).toEqual([]);
	});
});

describe("fingers", () => {
	let screen: TouchSource;
	let page: TouchLayout;
	beforeEach(() => {
		screen = new TouchSource();
		page = layTouch(844, 390, NONE, USUAL);
		screen.layout = page;
	});
	/** Put a finger on a button, a little off the middle of it. */
	const press = (id: number, button: ThumbButton) => {
		const s = spotOf(page, button);
		screen.down(id, s.x + 5, s.y - 4);
	};
	/** Slide one from where a button is to where another is, a few pixels at a time. */
	const slide = (id: number, from: ThumbButton, to: ThumbButton, read?: () => void) => {
		const [a, b] = [spotOf(page, from), spotOf(page, to)];
		for (let i = 1; i <= 20; i++) {
			screen.move(id, a.x + ((b.x - a.x) * i) / 20, a.y + ((b.y - a.y) * i) / 20);
			read?.();
		}
	};
	const { Punch, Kick, Grab, Block, Jump, Dodge, Tear, Clap } = Button;

	it("each button presses what it says, for as long as there's a finger on it", () => {
		for (const button of Object.keys(Button) as (keyof typeof Button)[]) {
			press(1, button);
			expect(screen.sample(), button).toMatchObject({ buttons: Button[button], fresh: Button[button], taps: 0 });
			expect(screen.sample(), button).toMatchObject({ buttons: Button[button], fresh: 0, taps: 0 });
			expect([...screen.lit()]).toEqual([button]);
			screen.up(1);
			expect(screen.sample(), button).toMatchObject({ buttons: 0, fresh: 0, taps: 0 });
			expect(screen.lit().size).toBe(0);
		}
	});

	it("tapped between two frames it's a press for one tick: never lost, never a hold", () => {
		press(1, "Punch");
		screen.up(1);
		expect(screen.sample()).toMatchObject({ buttons: Punch, fresh: Punch, taps: Punch });
		expect(screen.sample()).toMatchObject({ buttons: 0, fresh: 0, taps: 0 });
		// (And it's drawn pressed the once.)
		expect([[...screen.lit()], [...screen.lit()]]).toEqual([["Punch"], []]);
		// (Two of them in the one frame, a string pressed fast on a slow phone: both.)
		press(1, "Punch");
		screen.up(1);
		press(1, "Kick");
		expect(screen.sample()).toMatchObject({ buttons: Punch | Kick, fresh: Punch | Kick, taps: Punch });
		expect(screen.sample()).toMatchObject({ buttons: Kick, fresh: 0, taps: 0 });
	});

	it("let go of and pressed again between two frames, it's let go of for one, and then pressed", () => {
		press(1, "Block");
		screen.sample();
		screen.up(1);
		press(1, "Block");
		expect(screen.sample()).toMatchObject({ buttons: 0, fresh: 0 });
		expect(screen.sample()).toMatchObject({ buttons: Block, fresh: Block, taps: 0 });
		// (And if that one's come up again too, it was still a press.)
		screen.up(1);
		press(1, "Block");
		screen.up(1);
		expect(screen.sample()).toMatchObject({ buttons: 0, fresh: 0 });
		expect(screen.sample()).toMatchObject({ buttons: Block, fresh: Block, taps: Block });
		expect(screen.sample()).toMatchObject({ buttons: 0 });
	});

	it("a thumb a little outside a button is on it, and between two it's on the nearer", () => {
		const { x, y, r } = spotOf(page, "Kick");
		screen.down(1, x, y + r + 10);
		expect(screen.sample().buttons).toBe(Kick);
		screen.up(1);
		screen.down(1, x, y + r + 16);
		expect(screen.sample().buttons).toBe(0);
		screen.up(1);
		const punch = spotOf(page, "Punch");
		for (const [t, button] of [
			[0.45, Kick],
			[0.55, Punch],
		] as const) {
			screen.down(1, x + (punch.x - x) * t, y + (punch.y - y) * t);
			expect(screen.sample().buttons).toBe(button);
			screen.up(1);
		}
	});

	it("slid from one onto another it's both of them for one tick, and then the other", () => {
		press(1, "Jump");
		screen.sample();
		slide(1, "Jump", "Punch");
		expect(screen.sample()).toMatchObject({ buttons: Jump | Punch, fresh: Punch, taps: Jump });
		expect(screen.sample()).toMatchObject({ buttons: Punch, fresh: 0, taps: 0 });
		screen.up(1);
		expect(screen.sample().buttons).toBe(0);
	});

	it("every slide there's a use for has nothing else in the way of it", () => {
		for (const [from, to] of [
			["Dodge", "Punch"],
			["Dodge", "Kick"],
			["Jump", "Punch"],
			["Block", "Grab"],
			["Grab", "Block"],
			["Block", "Dodge"],
			["Block", "Punch"],
			["Block", "Kick"],
			["Block", "Break"],
			["Grab", "Hurl"],
		] as const) {
			for (const choice of CHOICES) {
				page = layTouch(640, 360, NONE, choice);
				screen.layout = page;
				screen.drop();
				press(1, from);
				let all = screen.sample().buttons;
				slide(1, from, to, () => {
					all |= screen.sample().buttons;
				});
				const press2 = to === "Break" ? Block : to === "Hurl" ? Grab : Button[to];
				expect(all, `${from} to ${to}`).toBe(Button[from] | press2);
			}
		}
	});

	it("slid off onto nothing, it's still held: a thumb can't feel where a button ends", () => {
		press(1, "Kick");
		screen.sample();
		const { x, y, r } = spotOf(page, "Kick");
		screen.move(1, x + r + 25, y + 10);
		expect(screen.sample()).toMatchObject({ buttons: Kick, fresh: 0 });
		screen.up(1);
		expect(screen.sample().buttons).toBe(0);
	});

	it("as many at once as there are fingers, and each lets go of its own", () => {
		screen.down(7, 120, 300);
		screen.move(7, 120, 240);
		press(1, "Block");
		press(2, "Grab");
		expect(screen.sample()).toMatchObject({ x: 0, y: 1, buttons: Block | Grab, fresh: Block | Grab });
		screen.up(1);
		expect(screen.sample()).toMatchObject({ y: 1, buttons: Grab });
		screen.up(7);
		expect(screen.sample()).toMatchObject({ x: 0, y: 0, buttons: Grab });
	});

	it("one that's lost lets go, and with a menu up they all have", () => {
		press(1, "Block");
		screen.down(2, 100, 300);
		screen.move(2, 160, 300);
		screen.sample();
		press(3, "Punch");
		screen.drop();
		expect(screen.sample()).toEqual({ x: 0, y: 0, buttons: 0, taps: 0, fresh: 0 });
		// (A finger that was down as that happened is nothing till it's been put down again.)
		screen.move(1, 700, 300);
		screen.move(2, 20, 300);
		expect(screen.sample()).toEqual({ x: 0, y: 0, buttons: 0, taps: 0, fresh: 0 });
		press(1, "Block");
		expect(screen.sample()).toMatchObject({ buttons: Block, fresh: Block });
	});

	it("Break is Block and Grab together for somebody being hit, and a guard for anybody else", () => {
		press(1, "Break");
		expect(screen.sample().buttons).toBe(Block);
		screen.up(1);
		screen.sample();
		screen.plight = "caught";
		press(1, "Break");
		expect(screen.sample()).toMatchObject({ buttons: Block | Grab, fresh: Block | Grab });
		screen.up(1);
		screen.sample();
		// (The same by hand: held on Block, and slid onto either of the two beside it.)
		for (const to of ["Grab", "Break"] as const) {
			press(1, "Block");
			screen.sample();
			slide(1, "Block", to);
			expect(screen.sample(), to).toMatchObject({ buttons: Block | Grab, fresh: Grab });
			screen.up(1);
			screen.sample();
		}
	});

	it("Hurl takes hold of them, and pressed again it's the hurl; and what's overhead it throws", () => {
		const pressed = () => {
			press(1, "Hurl");
			const { buttons } = screen.sample();
			screen.up(1);
			screen.sample();
			return buttons;
		};
		expect(pressed()).toBe(Grab);
		screen.plight = "holding";
		expect(pressed()).toBe(Jump);
		screen.plight = "carrying";
		expect(pressed()).toBe(Kick);
		// (Held on from the one to the other, it's still the one that was pressed.)
		screen.plight = "free";
		press(1, "Hurl");
		screen.sample();
		screen.plight = "holding";
		expect(screen.sample()).toMatchObject({ buttons: Grab, fresh: 0 });
	});

	it("Tear and the hero's own power are buttons like the rest", () => {
		press(1, "Clap");
		for (let i = 0; i < 3; i++) expect(screen.sample().buttons).toBe(Clap);
		press(2, "Tear");
		expect(screen.sample()).toMatchObject({ buttons: Clap | Tear, fresh: Tear });
		screen.up(1);
		expect(screen.sample().buttons).toBe(Tear);
	});

	it("held to run with the stick pushed, and slid from there onto the blow", () => {
		screen.down(1, 100, 300);
		screen.move(1, 100, 240);
		press(2, "Dodge");
		expect(screen.sample()).toMatchObject({ y: 1, buttons: Dodge });
		slide(2, "Dodge", "Kick");
		expect(screen.sample()).toMatchObject({ y: 1, buttons: Dodge | Kick, fresh: Kick, taps: Dodge });
	});

	describe("the stick", () => {
		const at = () => {
			const { x, y } = screen.sample();
			return [x, y] as const;
		};

		it("is wherever the thumb's put down in its half, and pushed as far as the thumb goes from there", () => {
			for (const [x, y] of [
				[100, 300],
				[60, 120],
				[400, 330],
			] as const) {
				screen.down(1, x, y);
				expect(at()).toEqual([0, 0]);
				screen.move(1, x + 48, y);
				expect(at()[0]).toBeCloseTo(1);
				screen.move(1, x, y - 28);
				expect(at()[1]).toBeCloseTo(0.5);
				screen.up(1);
				expect(at()).toEqual([0, 0]);
			}
		});

		it("a thumb that rolls a little where it lies isn't pushing, and just past that it's next to nothing", () => {
			screen.down(1, 200, 250);
			for (const [x, y] of [
				[7, 0],
				[-5, 5],
				[0, -8],
			] as const) {
				screen.move(1, 200 + x, 250 + y);
				expect(at().map(Math.abs)).toEqual([0, 0]);
			}
			screen.move(1, 210, 250);
			expect(at()[0]).toBeGreaterThan(0);
			expect(at()[0]).toBeLessThan(0.1);
			// (The fight takes a third of the way over for a direction, and less for none: a duck, or a plain punch.)
			screen.move(1, 218, 250);
			expect(at()[0]).toBeLessThan(0.3);
			screen.move(1, 224, 250);
			expect(at()[0]).toBeGreaterThan(0.3);
		});

		it("past all of a push the middle of it goes along, so it's never a long way back", () => {
			screen.down(1, 100, 300);
			screen.move(1, 260, 300);
			expect(at()[0]).toBeCloseTo(1);
			expect(screen.steering).toMatchObject({ x: 212, y: 300, atX: 260 });
			screen.move(1, 212, 300);
			expect(at()).toEqual([0, 0]);
			screen.move(1, 164, 300);
			expect(at()[0]).toBeCloseTo(-1);
			// (Never more than all of it, whichever way it's pushed.)
			screen.move(1, 90, 200);
			expect(Math.hypot(...at())).toBeCloseTo(1);
		});

		it("near the edge of the screen, all there's room for is all of a push", () => {
			screen.down(1, 34, 370);
			screen.move(1, 4, 370);
			expect(at()[0]).toBeCloseTo(-1);
			screen.up(1);
			screen.down(1, 34, 370);
			screen.move(1, 34, 389);
			expect(at()[1]).toBeLessThan(-0.6);
			screen.move(1, 82, 370);
			expect(at()[0]).toBeCloseTo(1);
		});

		it("one thumb has it: another put down beside it takes nothing over, and it doesn't slide onto buttons", () => {
			screen.down(1, 100, 300);
			screen.move(1, 100, 252);
			screen.down(2, 200, 300);
			screen.move(2, 260, 300);
			expect(at()).toEqual([0, 1]);
			const kick = spotOf(page, "Kick");
			screen.move(1, kick.x, kick.y);
			expect(screen.sample().buttons).toBe(0);
		});

		it("under the right thumb, if that's how they have it", () => {
			page = layTouch(844, 390, NONE, { big: false, left: true });
			screen.layout = page;
			screen.down(1, 700, 300);
			screen.move(1, 652, 300);
			expect(at()[0]).toBeCloseTo(-1);
			press(2, "Punch");
			expect(spotOf(page, "Punch").x).toBeLessThan(422);
			expect(screen.sample().buttons).toBe(Punch);
		});
	});

	it("says when a finger's been put down, and whether that was on a button or the picture, not the stick", () => {
		const said = () => {
			screen.sample();
			return [screen.touched, screen.pressed];
		};
		expect(said()).toEqual([false, false]);
		screen.down(1, 100, 300);
		expect(said()).toEqual([true, false]);
		expect(said()).toEqual([false, false]);
		screen.down(2, 500, 60);
		expect(said()).toEqual([true, true]);
		press(3, "Jump");
		screen.up(3);
		expect(said()).toEqual([true, true]);
		expect(said()).toEqual([false, false]);
		// (Between rounds the stick will do to get on with it.)
		screen.anywhere = true;
		screen.down(4, 100, 200);
		expect(said()).toEqual([true, true]);
	});

	it("with nowhere for anything to be yet, a finger's only been put down", () => {
		const bare = new TouchSource();
		bare.down(1, 700, 300);
		bare.move(1, 600, 300);
		expect(bare.sample()).toEqual({ x: 0, y: 0, buttons: 0, taps: 0, fresh: 0 });
		expect(bare.touched).toBe(true);
	});
});
