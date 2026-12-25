import { connected } from "./gamepad";

/** Is there a screen here to touch at all, whatever else there may be? */
export const hasTouch = (): boolean => navigator.maxTouchPoints > 0;

/** Is it a phone or a tablet: a screen to touch, and no mouse (nor the keyboard that goes with one)? */
export const handheld = (): boolean =>
	matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;

/** One of those, and no gamepad either: a touch screen and nothing else to play with. */
export const touchOnly = (): boolean => handheld() && connected().length === 0;
