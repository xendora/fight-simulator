/**
 * The shops' signs, painted onto their walls: all of them on one sheet, and where each is on its wall (see `signPlans`).
 */

import { abs, clamp, dFdx, dFdy, Fn, float, If, max, mix, step, texture, vec2, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { StructureDef } from "../content/city";
import { SIGN_GLOW, SIGNS, type SignDef } from "../content/signs";
import { css } from "../paint/walls";
import type { Ask } from "./alike";
import { pbr } from "./buildingColours";
import { muted } from "./look";
import { signPlans } from "./signPlans";
import { WEATHER } from "./weather";

/** The sheet: every sign painted once, the board and its letters in its cell. Its alpha says which of them lights. */
const SIGN_SHEET = { width: 2048, height: 1024, board: [1024, 112] as const, down: [128, 512] as const };
/** Alpha on the sheet, of what doesn't light: the board (or, on a lit box, the letters). What does is opaque. */
const UNLIT = 0.5;

let signSheet: { texture: THREE.CanvasTexture; cells: Map<string, [number, number, number, number]> } | null = null;

/**
 * Every sign, painted once on one sheet (each board in a cell of its own, each sign down a front in a column), as
 * the look has them (muted in the gritty one). The letters are opaque and the board half so (the other way round on
 * a lit box: `SignDef.box`): that's how the shader knows which lights.
 */
function signs(): NonNullable<typeof signSheet> {
	if (signSheet) return signSheet;
	const canvas = document.createElement("canvas");
	canvas.width = SIGN_SHEET.width;
	canvas.height = SIGN_SHEET.height;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const cells = new Map<string, [number, number, number, number]>();
	const tint = (c: number) => css(pbr() ? muted(c, 0.6) : c);
	const [bw, bh] = SIGN_SHEET.board;
	const [dw, dh] = SIGN_SHEET.down;
	let board = 0;
	let down = 0;
	const fontOf = (sign: SignDef, size: number) =>
		sign.serif ? `bold ${size}px Georgia, "Times New Roman", serif` : `900 ${size}px Impact, "Arial Black", sans-serif`;
	g.textAlign = "center";
	g.textBaseline = "middle";
	g.lineWidth = 4;
	/** One sign in the cell at (x, y), `w` by `h`: its board, then a frame `inset` from its edge and what `letter` draws, in its ink. */
	const paint = (
		key: string,
		sign: SignDef,
		[x, y, w, h]: [number, number, number, number],
		inset: number,
		letter: () => void,
	) => {
		const inked = () => {
			g.strokeRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset);
			letter();
		};
		g.globalAlpha = sign.box ? 1 : UNLIT;
		g.fillStyle = tint(sign.board);
		g.fillRect(x + 2, y + 2, w - 4, h - 4);
		g.globalAlpha = 1;
		g.fillStyle = tint(sign.ink);
		g.strokeStyle = tint(sign.ink);
		inked();
		if (sign.box) {
			// (Dark letters on a board that lights: they're the part that doesn't.)
			g.globalCompositeOperation = "destination-out";
			g.globalAlpha = 1 - UNLIT;
			inked();
			g.globalCompositeOperation = "source-over";
			g.globalAlpha = 1;
		}
		cells.set(key, [
			x / SIGN_SHEET.width,
			1 - (y + h) / SIGN_SHEET.height,
			(x + w) / SIGN_SHEET.width,
			1 - y / SIGN_SHEET.height,
		]);
	};
	for (const [name, sign] of Object.entries(SIGNS)) {
		const x = (board % 2) * bw;
		const y = Math.floor(board / 2) * bh;
		board++;
		let size = bh * 0.8;
		g.font = fontOf(sign, size);
		const fit = (bw * 0.9) / g.measureText(sign.text).width;
		if (fit < 1) size *= fit;
		g.font = fontOf(sign, size);
		paint(name, sign, [x, y, bw, bh], 7, () => g.fillText(sign.text, x + bw / 2, y + bh * 0.53));
		if (!sign.down) continue;
		// Down the front: the letters one over another, on a board of its own.
		const dx = SIGN_SHEET.width - (down + 1) * dw;
		const dy = SIGN_SHEET.height - dh;
		down++;
		const letters = sign.down.split("");
		const step = (dh - 24) / letters.length;
		g.font = fontOf(sign, Math.floor(Math.min(step * 0.82, dw * 0.7)));
		paint(`${name}:down`, sign, [dx, dy, dw, dh], 8, () => {
			for (const [i, ch] of letters.entries()) g.fillText(ch, dx + dw / 2, dy + 12 + step * (i + 0.55));
		});
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 8;
	signSheet = { texture, cells };
	return signSheet;
}

/**
 * A building's signs, as nodes: how far a point is on a sign (`mask`: 0 or 1, and between the two along its edge) and
 * on what lights of it (`lit`, for as long as it's `powered`: 0 or 1), and the colour there. Per building in uniforms
 * (two signs at the most; one it hasn't is nowhere), so every building's walls stay one program. Where each goes is
 * `signPlans`.
 */
export function signNodes(
	structure: StructureDef,
	ask: Ask,
	at: THREE.Node<"vec3">,
	face: THREE.Node<"vec3">,
	powered: THREE.Node<"float">,
) {
	const plans = signPlans(structure);
	const { texture: sheet, cells } = signs();
	let mask: THREE.Node<"float"> = float(0);
	let lit: THREE.Node<"float"> = float(0);
	let colour: THREE.Node<"vec3"> = vec3(0, 0, 0);
	for (let k = 0; k < 2; k++) {
		const plan = plans[k];
		const corner = ask.value(new THREE.Vector3(...(plan?.corner ?? [0, -1e4, 0])));
		const right = ask.value(new THREE.Vector2(...(plan?.right ?? [1, 0])));
		const out = ask.value(new THREE.Vector2(...(plan?.out ?? [0, 1])));
		const size = ask.value(new THREE.Vector2(...(plan?.size ?? [1, 1])));
		const cell = ask.value(new THREE.Vector4(...((plan && cells.get(plan.key)) ?? [0, 0, 0, 0])));
		const rel = at.sub(corner);
		const u = rel.x.mul(right.x).add(rel.z.mul(right.y)).div(size.x);
		const v = rel.y.div(size.y);
		// (On the wall's outer face only, looking out: not its inner face, nor anything broken off it.)
		const depth = abs(rel.x.mul(out.x).add(rel.z.mul(out.y)));
		const looking = step(0.9, face.x.mul(out.x).add(face.z.mul(out.y)));
		const on = step(0, u).mul(step(u, 1)).mul(step(0, v)).mul(step(v, 1)).mul(step(depth, 0.03)).mul(looking);
		// (Read off the sheet only where there's a sign: almost all of a wall has none, and the reading is what costs.
		// Its slopes are taken outside that, so from far off it's read as small as it's drawn: read at its full size,
		// a sign's frame broke up into dots.)
		const t = Fn(() => {
			const read = vec4(0, 0, 0, 0).toVar();
			const from = vec2(mix(cell.x, cell.z, u), mix(cell.y, cell.w, v)).toVar();
			const gx = dFdx(from).toVar();
			const gy = dFdy(from).toVar();
			If(on.greaterThan(0.5), () => {
				read.assign(texture(sheet, from).grad(gx, gy));
			});
			return read;
		})();
		const here = on.mul(clamp(t.a.div(UNLIT), 0, 1));
		colour = mix(colour, t.rgb, here);
		mask = max(mask, here);
		lit = max(lit, on.mul(clamp(t.a.sub(UNLIT).div(1 - UNLIT), 0, 1)));
	}
	// (Lit a little by day; as the lamps are by night.)
	const glow = WEATHER.lamps
		.mul(SIGN_GLOW.night - SIGN_GLOW.day)
		.add(SIGN_GLOW.day)
		.mul(powered);
	return { mask, lit, colour, glow, bare: float(1).sub(mask) };
}

/**
 * Paint a building's signs over what a material draws there, their letters lit. A sign is a board: nothing of the
 * wall behind it shows, not its light (a lit room's) nor, in the gritty look, its relief (which goes by `bare` in
 * `facade`: how far a point isn't on a sign).
 */
export function signed(m: THREE.MeshStandardNodeMaterial, sign: ReturnType<typeof signNodes>, rough: number): void {
	const col = m.colorNode as THREE.Node<"vec3"> | null;
	if (col) m.colorNode = mix(col, sign.colour, sign.mask);
	const glow = sign.colour.mul(sign.lit).mul(sign.glow);
	const light = m.emissiveNode as THREE.Node<"vec3"> | null;
	m.emissiveNode = light ? light.mul(sign.bare).add(glow) : glow;
	const r = m.roughnessNode as THREE.Node<"float"> | null;
	if (r) m.roughnessNode = mix(r, float(rough), sign.mask);
}
