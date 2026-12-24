import type { PadMake } from "./inHand";

/**
 * A gamepad's buttons, drawn: a letter in a circle or one of PlayStation's shapes, a bumper, a trigger, a stick. They
 * stand in the writing wherever a key's name would, as tall as it is, so each is a dark plate of its own with a pale
 * edge, to be read over the fight as well as on a panel; what a screen reader says for it is its label. (Inline SVG,
 * with the letters drawn as strokes: the same on every machine, and nothing to fetch.)
 */

/** Where each button is in the browser's standard layout (`Gamepad.buttons`); 0 to 3 are the four under the right thumb. */
export const BACK = 8;
export const START = 9;
export const LEFT_STICK = 10;
export const RIGHT_STICK = 11;
/** The D-pad's four: up, down, left, right. */
export const DPAD: readonly number[] = [12, 13, 14, 15];
/** The one in the middle, with the maker's mark on it. */
export const GUIDE = 16;
/** What picks and what goes back in the menus (Xbox's A and B), whatever they do in a fight. */
export const PAD_PICK = 0;
export const PAD_BACK = 1;

export const DARK = "#15181e";
export const PALE = "#e9e9e3";
const GREEN = "#7fd66c";
const RED = "#f4695f";
const BLUE = "#6bb4f7";
const YELLOW = "#f6cf4f";
const PINK = "#ec9bd3";
const TEAL = "#62d2b1";

/** The writing on them, as strokes in a box 8 wide and 10 high. */
export const LETTERS: Readonly<Record<string, string>> = {
	A: "M0 10L4 0L8 10M1.4 6.6H6.6",
	B: "M.8 0V10H4.7A2.75 2.75 0 0 0 4.7 4.5H.8M4.4 4.5A2.25 2.25 0 0 0 4.4 0H.8",
	X: "M.4 0L7.6 10M7.6 0L.4 10",
	Y: "M.2 0L4 5.2L7.8 0M4 5.2V10",
	L: "M1.2 0V10H7.2",
	R: "M1 10V0H4.6A2.8 2.8 0 0 1 4.6 5.6H1M4.4 5.6L7.6 10",
	T: "M0 0H8M4 0V10",
	Z: "M.6 0H7.4L.6 10H7.4",
	P: "M1 10V0H4.6A2.9 2.9 0 0 1 4.6 5.8H1",
	K: "M1 0V10M7.3 0L1.2 6.3M3.6 4L7.6 10",
	G: "M7.1 2A4 5 0 1 0 7.4 7.4V5.4H4.4",
	J: "M6.6 0V6.9A2.9 3.1 0 0 1 .8 7.4",
	D: "M1 0V10H3.2A4.4 5 0 0 0 3.2 0H.2",
	"1": "M1.6 2.2L4.6 0V10",
	"2": "M.9 2.8A3.1 2.8 0 0 1 7.1 2.8C7.1 5.4 .9 7.2 .9 10H7.4",
};

/** Some of them side by side, with their middle here. */
export function writing(text: string, x: number, y: number, size = 1, colour = PALE): string {
	const from = x - ((text.length * 11 - 3) / 2) * size;
	return [...text]
		.map((c, i) => {
			const at = `translate(${from + i * 11 * size} ${y - 5 * size}) scale(${size})`;
			return `<path transform="${at}" d="${LETTERS[c]}" fill="none" stroke="${colour}" stroke-width="${2.3 / size ** 0.5}" stroke-linejoin="round"/>`;
		})
		.join("");
}

const line = (d: string, colour = PALE, width = 2.3) =>
	`<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;
export const solid = (d: string) => `<path d="${d}" fill="${PALE}" stroke="none"/>`;
const plate = (d: string) => `<path d="${d}" fill="${DARK}" stroke="${PALE}" stroke-width="1.5"/>`;
const disc = (r: number, y = 12) =>
	`<circle cx="12" cy="${y}" r="${r}" fill="${DARK}" stroke="${PALE}" stroke-width="1.5"/>`;

export const picture = (label: string, wide: number, drawn: string) =>
	`<svg class="pad-pic" viewBox="0 0 ${wide} 24" role="img" aria-label="${label}">${drawn}</svg>`;

export const face = (label: string, mark: string) => picture(label, 24, disc(11) + mark);
const lettered = (letter: string, colour: string) => face(letter, writing(letter, 12, 12, 1, colour));

/** The four under the right thumb: the nearest, the right, the left and the far one. */
const FACES: Record<PadMake, readonly string[]> = {
	xbox: [lettered("A", GREEN), lettered("B", RED), lettered("X", BLUE), lettered("Y", YELLOW)],
	playstation: [
		face("Cross", line("M7.7 7.7L16.3 16.3M16.3 7.7L7.7 16.3", BLUE)),
		face("Circle", line("M12 6.9A5.1 5.1 0 1 1 11.99 6.9Z", RED)),
		face("Square", line("M7.7 7.7H16.3V16.3H7.7Z", PINK)),
		face("Triangle", line("M12 6.2L17.4 15.4H6.6Z", TEAL)),
	],
	// (The same four letters as Xbox's, and each of them somewhere else.)
	nintendo: [lettered("B", PALE), lettered("A", PALE), lettered("Y", PALE), lettered("X", PALE)],
};

/** What's on the bumpers and the triggers: left and right of each. */
const SHOULDERS: Record<PadMake, readonly string[]> = {
	xbox: ["LB", "RB", "LT", "RT"],
	playstation: ["L1", "R1", "L2", "R2"],
	nintendo: ["L", "R", "ZL", "ZR"],
};

/** The bumpers are flat, with a corner rounded off to the outside; the triggers are deeper, and curve over. */
const SHAPES = [
	"M9 4H29A3.5 3.5 0 0 1 32.5 7.5V16.5A3.5 3.5 0 0 1 29 20H5A3.5 3.5 0 0 1 1.5 16.5V11.5A7.5 7.5 0 0 1 9 4Z",
	"M25 4H5A3.5 3.5 0 0 0 1.5 7.5V16.5A3.5 3.5 0 0 0 5 20H29A3.5 3.5 0 0 0 32.5 16.5V11.5A7.5 7.5 0 0 0 25 4Z",
	"M13 1.5H29A3.5 3.5 0 0 1 32.5 5V22.5H1.5V13A11.5 11.5 0 0 1 13 1.5Z",
	"M21 1.5H5A3.5 3.5 0 0 0 1.5 5V22.5H32.5V13A11.5 11.5 0 0 0 21 1.5Z",
];

/** The two small ones in the middle, View (or Back, or Share) and Start (or Menu, or Options). */
const SMALL: Record<PadMake, readonly [string, string]> = {
	xbox: [
		face("View", line("M7 7.5H13.5V13H7ZM10.5 16.5H17V11", PALE, 1.8)),
		face("Menu", line("M7.5 8H16.5M7.5 12H16.5M7.5 16H16.5", PALE, 2)),
	],
	playstation: [
		picture(
			"Share",
			24,
			plate("M5.5 2.5H18.5V21.5H5.5Z") + line("M12 6.5V11.5M8.3 9.5L10 14M15.7 9.5L14 14", PALE, 1.8),
		),
		picture("Options", 24, plate("M5.5 2.5H18.5V21.5H5.5Z") + line("M9 8H15M9 12H15M9 16H15", PALE, 2)),
	],
	nintendo: [face("Minus", line("M7 12H17")), face("Plus", line("M7 12H17M12 7V17"))],
};

/** A stick pressed in: seen from above, with an arrow down onto it. */
const pressed = (label: string, letter: string) =>
	picture(label, 24, disc(8.8, 14.4) + writing(letter, 12, 14.4, 0.85) + solid("M7.6 0H16.4L12 5.2Z"));
const LEFT_PRESSED = pressed("left stick pressed in", "L");
const RIGHT_PRESSED = pressed("right stick pressed in", "R");

/** What moves: the left stick, pushed, and the D-pad. */
export const STICK = picture(
	"left stick",
	24,
	disc(7.2) +
		writing("L", 12.3, 12, 0.7) +
		solid("M12 .3L14.8 3.3H9.2ZM12 23.7L9.2 20.7H14.8ZM.3 12L3.3 9.2V14.8ZM23.7 12L20.7 14.8V9.2Z"),
);
export const CROSS = picture(
	"D-pad",
	24,
	plate("M8.7 2H15.3V8.7H22V15.3H15.3V22H8.7V15.3H2V8.7H8.7Z") +
		solid("M12 4.2L14 7H10ZM12 19.8L10 17H14ZM4.2 12L7 10V14ZM19.8 12L17 14V10Z"),
);

/** The picture of a button, as this make of gamepad has it. */
export function padPicture(button: number, make: PadMake): string {
	if (button < 4) return FACES[make][button] as string;
	if (button < BACK) return SHOULDER_PICTURES[make][button - 4] as string;
	if (button === BACK) return SMALL[make][0];
	if (button === START) return SMALL[make][1];
	if (button === LEFT_STICK) return LEFT_PRESSED;
	if (button === RIGHT_STICK) return RIGHT_PRESSED;
	return CROSS;
}

const shoulders = (make: PadMake) =>
	SHOULDERS[make].map((name, i) => picture(name, 34, plate(SHAPES[i] as string) + writing(name, 17, i < 2 ? 12 : 13)));
const SHOULDER_PICTURES: Record<PadMake, readonly string[]> = {
	xbox: shoulders("xbox"),
	playstation: shoulders("playstation"),
	nintendo: shoulders("nintendo"),
};
