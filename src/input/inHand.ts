/** Whose make a gamepad is, by what's printed on its buttons (see padPictures.ts). */
export type PadMake = "xbox" | "playstation" | "nintendo";
/** What the game's being played with. */
export type Device = "keyboard" | PadMake;
/** What one of two people at the same screen has to play with: the keyboard, or a gamepad, by its index. */
export type PlaysOn = "keyboard" | number;

let device: Device = "keyboard";

/**
 * Bumped whenever a key or a button would be written another way: one's been given to something else, or the player
 * has picked up the other device. For anything that writes them out once and keeps it.
 */
export let namesVersion = 0;

/**
 * What the player has in their hands: the keyboard, till a gamepad's been touched, and from then on whichever of the
 * two was touched last (`HumanController` says). Everything that names a key asks (`keyFor` and the rest, in
 * keyboard.ts), so what's on screen changes over as they pick up the other.
 */
export const inHand = (): Device => device;

export function takeUp(now: Device): void {
	if (now === device) return;
	device = now;
	renamed();
}

/** Something has another name now. */
export function renamed(): void {
	namesVersion++;
}
