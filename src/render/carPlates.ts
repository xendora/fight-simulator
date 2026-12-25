import * as THREE from "three/webgpu";
import { PLATE_NUMBERS } from "../content/plates";

/**
 * The cars' number plates: every number there is on one sheet, black on
 * white, painted once. A car's paint is told which of them is its own
 * (`plateCell`), and lays the letters on its plates as it's drawn
 * (`ownColour` in `carModel.ts`), so they're sharp close to and no car is
 * drawn any other way for them. Under them all is what it says on the
 * police's (`ON_DOORS`).
 */

const SIZE = 512;
const TALL = 640;
const COLS = 2;
/** A plate on the sheet (pixels): as long for its height as one on a car. */
const PLATE = { w: SIZE / COLS, h: 54 } as const;
/** The letters as a real plate has them, in millimetres on a plate of 520 by 111, all as wide as each other. */
const LETTER = { wide: 50, high: 79, gap: 11, space: 33 } as const;

let sheet: THREE.CanvasTexture | null = null;
/** The sheet of them (made the first time it's asked for, and kept). */
export function plateSheet(): THREE.CanvasTexture {
	if (sheet) return sheet;
	const canvas = document.createElement("canvas");
	canvas.width = SIZE;
	canvas.height = TALL;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	g.fillStyle = "#ffffff";
	g.fillRect(0, 0, SIZE, TALL);
	for (const [k, number] of PLATE_NUMBERS.entries())
		paintNumber(g, number, (k % COLS) * PLATE.w, Math.floor(k / COLS) * PLATE.h);
	paintWord(g);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.NoColorSpace;
	tex.anisotropy = 8;
	sheet = tex;
	return tex;
}

function paintNumber(g: CanvasRenderingContext2D, number: string, x: number, y: number): void {
	const mm = PLATE.w / 520;
	// Its edge, a little darker, so that a white plate is seen on a white van.
	g.strokeStyle = "#8a8a8a";
	g.lineWidth = 3;
	g.strokeRect(x + 1.5, y + 1.5, PLATE.w - 3, PLATE.h - 3);
	const letters = [...number.replace(" ", "")];
	const all = letters.length * LETTER.wide + (letters.length - 2) * LETTER.gap + LETTER.space;
	const size = 100;
	g.font = `bold ${size}px "Arial Narrow", "Liberation Sans Narrow", "DejaVu Sans Condensed", sans-serif`;
	g.fillStyle = "#000000";
	g.textAlign = "center";
	g.textBaseline = "alphabetic";
	let at = (520 - all) / 2;
	for (const [i, letter] of letters.entries()) {
		// (Drawn to the size a plate's letters are, whatever the font: a 1 and an I are narrower.)
		const slim = letter === "1" || letter === "I";
		const wide = g.measureText(letter).width || size * 0.6;
		const sx = ((slim ? LETTER.wide * 0.6 : LETTER.wide) * mm) / wide;
		const sy = (LETTER.high * mm) / (size * 0.72);
		g.save();
		g.translate(x + (at + LETTER.wide / 2) * mm, y + PLATE.h / 2 + (LETTER.high * mm) / 2);
		g.scale(sx, sy);
		g.fillText(letter, 0, 0);
		g.restore();
		// (The gap in a number comes after its fourth: `CK07 RXV`.)
		at += LETTER.wide + (i === 3 ? LETTER.space : LETTER.gap);
	}
}

/** What's painted on the police's doors: where it is on the sheet (pixels), and so how long it is for its height. */
const WORD = { y: 504, h: 118, says: "POLICE" } as const;
export const WORD_LONG = SIZE / WORD.h;
function paintWord(g: CanvasRenderingContext2D): void {
	const size = 100;
	g.font = `bold ${size}px "Arial", "Liberation Sans", "DejaVu Sans", sans-serif`;
	g.fillStyle = "#000000";
	g.textAlign = "center";
	g.textBaseline = "alphabetic";
	const wide = g.measureText(WORD.says).width || size * 4;
	g.save();
	g.translate(SIZE / 2, WORD.y + WORD.h * 0.9);
	// (From end to end of it, whatever the font.)
	g.scale((SIZE * 0.96) / wide, (WORD.h * 0.8) / (size * 0.72));
	g.fillText(WORD.says, 0, 0);
	g.restore();
}
/** Where that is, as `plateCell` has it. */
export const ON_DOORS = new THREE.Vector4(0, 1 - (WORD.y + WORD.h) / TALL, 1, WORD.h / TALL);

/** Where on the sheet the `k`th number is: its near corner across and up, and how much of the sheet it takes. */
export function plateCell(k: number): THREE.Vector4 {
	const n = ((k % PLATE_NUMBERS.length) + PLATE_NUMBERS.length) % PLATE_NUMBERS.length;
	const wide = PLATE.w / SIZE;
	const high = PLATE.h / TALL;
	return new THREE.Vector4((n % COLS) * wide, 1 - (Math.floor(n / COLS) + 1) * high, wide, high);
}
