import { type ThumbButton, TOUCH } from "../content/touch";
import { layTouch } from "../input/touch";
import { powerDrawn, THUMB_LETTERS, thumbMark } from "../input/touchPictures";

/** The part of the screen there's something on, as big as life: all of the buttons, and the stick close by them (`spare`: nothing outside that). */
const PAGE = { width: 480, height: 252, spare: 44 } as const;
const NONE = { top: 0, right: 0, bottom: 0, left: 0 } as const;

/**
 * What there is on a touch screen, drawn, for the Controls: each button where it is (it's worked out as the real ones
 * are) and what it's called, which the powers' own don't say.
 */
export function touchDrawing(left: boolean): string {
	const page = layTouch(PAGE.width, PAGE.height, NONE, { big: false, left });
	const word = (text: string, x: number, y: number, how = "middle") =>
		`<text x="${x}" y="${y}" text-anchor="${how}">${text}</text>`;
	const button = (b: ThumbButton, x: number, y: number, r: number) => {
		const ring = `<circle cx="${x}" cy="${y}" r="${r}"/>`;
		if (THUMB_LETTERS[b]) return `${ring}${thumbMark(b, x, y - 7, 1.7)}${word(b, x, y + 18)}`;
		// (What the powers are called is said beside them, on the side there's nothing else.)
		const out = left ? r + 7 : -r - 7;
		return `${ring}${thumbMark(b, x, y, 1.05)}${word(powerDrawn(b)?.name ?? b, x + out, y + 5, left ? "start" : "end")}`;
	};
	const { x, y } = page.rest;
	const r = TOUCH.stick.r;
	const wide = PAGE.width - PAGE.spare;
	return `<svg class="touch-drawing" viewBox="${left ? 0 : PAGE.spare} 0 ${wide} ${PAGE.height}" role="img" aria-label="The buttons on the screen: ${left ? "under the left thumb, and the stick under the right" : "under the right thumb, and the stick under the left"}">
		<circle cx="${x}" cy="${y}" r="${r}"/><circle class="knob" cx="${x}" cy="${y}" r="${r * 0.45}"/>
		${word("Slide to move", x, y + r + 22)}
		${page.spots.map((s) => button(s.button, s.x, s.y, s.r)).join("")}</svg>`;
}
