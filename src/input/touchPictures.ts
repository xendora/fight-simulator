import { OWN_POWER, type OwnPower, POWER_NAMES } from "../content/power";
import { OWN_ICONS, POWERS } from "../content/powerIcons";
import type { ThumbButton } from "../content/touch";
import type { ButtonName } from "../sim/input";
import { inHand, renamed } from "./inHand";
import { DARK, face, LETTERS, PALE, picture, solid, writing } from "./padPictures";

/**
 * The buttons there are on a touch screen, drawn as they are there (see ui/touchPad.ts), to stand in the writing
 * wherever a key's name would: a letter in a circle for the six that are a blow, a guard or a step, and for the powers
 * the drawing each has in the HUD. What a screen reader says for one is its name.
 */

/** What each of the six says. */
export const THUMB_LETTERS: Partial<Record<ThumbButton, string>> = {
	Punch: "P",
	Kick: "K",
	Grab: "G",
	Block: "B",
	Jump: "J",
	Dodge: "D",
};

/** A letter by itself, for the button on the screen. */
export const thumbLetter = (button: ThumbButton): string =>
	`<svg viewBox="-1.5 -1.5 11 13" aria-hidden="true"><path d="${LETTERS[THUMB_LETTERS[button] ?? ""]}"/></svg>`;

/** Which button each of the HUD's icons for the powers is. */
export const POWER_ICONS: Readonly<Record<string, ThumbButton>> = {
	tear: "Tear",
	clap: "Clap",
	slow: "Slow",
	burst: "Break",
	hurl: "Hurl",
};

/** Whose power the button for it is: the one the player's hero has. */
let own: OwnPower = OWN_POWER.kestrel;
export function setOwnPower(now: OwnPower): void {
	if (now === own) return;
	own = now;
	if (inHand() === "touch") renamed();
}

/** A power's drawing and what it's called, as short as there's room for. */
export function powerDrawn(button: ThumbButton, whose = own): { name: string; icon: string } | null {
	if (button === "Clap") return { name: POWER_NAMES[whose].short, icon: OWN_ICONS[whose] };
	return POWERS.find((p) => POWER_ICONS[p.id] === button) ?? null;
}

/** What's on a button, letter or drawing, for a bigger drawing than those in the writing: its middle here, so many times the size. */
export function thumbMark(button: ThumbButton, x: number, y: number, size: number): string {
	const letter = THUMB_LETTERS[button];
	if (letter) return writing(letter, x, y, size);
	const icon = `translate(${x - 12 * size} ${y - 12 * size}) scale(${size})`;
	return `<g transform="${icon}" class="icon">${powerDrawn(button)?.icon}</g>`;
}

/** The picture of a button: as the hero with this power has it, for the one that's theirs. */
export function thumbPicture(button: ButtonName | ThumbButton, whose = own): string {
	const letter = THUMB_LETTERS[button];
	if (letter) return face(button, writing(letter, 12, 12));
	const power = powerDrawn(button, whose);
	const lines = `fill="none" stroke="${PALE}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"`;
	return face(power?.name ?? button, `<g transform="translate(4.6 4.6) scale(.62)" ${lines}>${power?.icon}</g>`);
}

/** What moves: a thumb on it, pushed. */
export const THUMB_STICK = picture(
	"the stick",
	24,
	`<circle cx="12" cy="12" r="11" fill="${DARK}" stroke="${PALE}" stroke-width="1.5"/>` +
		`<circle cx="12" cy="12" r="4.2" fill="${PALE}" stroke="none"/>` +
		solid("M12 2.6L14.2 5.6H9.8ZM12 21.4L9.8 18.4H14.2ZM2.6 12L5.6 9.8V14.2ZM21.4 12L18.4 14.2V9.8Z"),
);

/** The pause button, up in the corner. */
export const PAUSE = face("Pause", solid("M7.6 6.5H10.6V17.5H7.6ZM13.4 6.5H16.4V17.5H13.4Z"));
