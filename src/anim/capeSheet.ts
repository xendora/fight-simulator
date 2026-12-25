import type { FighterDef } from "../content/fighters";
import { OWN_POWER } from "../content/power";
import type { FighterState } from "../sim/fighter";
import { CAPE_COLS, CAPE_ROWS, Cape, type CapePlace, type CapeSpec, type KeepOut } from "./cape";
import type { Clearance } from "./clearance";
import type { Flesh } from "./flesh";
import type { V } from "./ik";
import { type Caught, caughtIn, newCaught, Scarf } from "./scarf";
import type { Joints } from "./skeleton";

/**
 * What's drawn of a cape: a finer sheet laid smoothly by the cloth's own points, hanging in folds. Its points are
 * worked out here, not where they're drawn, since every one of them has to be out of the wearer and of anything solid.
 */

/** How much finer than the cloth it is: down it, and across it for each fold it hangs in (the points a fold is drawn by), at least so much. */
const FINE = { down: 2, fold: 6, least: 3 } as const;
/** How far off its wearer it's kept (metres): there's room for it under the cloth's own points, and the folds stand out from it. */
const LIES = 0.008;
/** How far off things its points are kept, one after another for as long as one is still in something (metres). */
const THIN = [0.007, 0.0068, 0.003, 0.001] as const;
/** How deep its folds are at the hem (metres, for an ordinary body), and no more than this share of how wide each is there, or a narrow cape's would be pleats. */
const DEEP = { most: 0.028, wide: 0.27 } as const;

/** Of the balls their ends are (see `capeInputs`), the hand a scarf is lashed out with. */
const RIGHT_FIST = 5;

/** Points along a smooth curve by a row of others: for each, the first of the four of those it's made of, and how much of each. */
interface Along {
	first: Int32Array;
	share: Float32Array;
}

/** Points at these places along a row of `count`, a step from each to the next (a cubic spline, through both ends). */
function spline(count: number, places: readonly number[]): Along {
	const first = new Int32Array(places.length);
	const share = new Float32Array(places.length * 4);
	for (const [i, at] of places.entries()) {
		const k = Math.min(count - 2, Math.floor(at));
		const t = at - k;
		const from = Math.max(0, Math.min(count - 4, k - 1));
		first[i] = from;
		const put = (n: number, w: number) => {
			const at = i * 4 + n - from;
			share[at] = (share[at] as number) + w;
		};
		for (const [n, w] of [
			[k - 1, (1 - t) ** 3 / 6],
			[k, (3 * t ** 3 - 6 * t ** 2 + 4) / 6],
			[k + 1, (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6],
			[k + 2, t ** 3 / 6],
		] as const) {
			if (n >= 0 && n < count) {
				put(n, w);
				continue;
			}
			// (Past an end: as far beyond it as the next one is before it.)
			const end = n < 0 ? 0 : count - 1;
			put(end, 2 * w);
			put(2 * end - n, -w);
		}
	}
	return { first, share };
}
/** So many to each step. */
const evenly = (count: number, fine: number) => Array.from({ length: (count - 1) * fine + 1 }, (_, i) => i / fine);

/** How much of a cape's length there is of it at `u` across it (0 to 1), by how its hem's cut: straight from each of those to the next. */
function hemAt(hem: readonly number[] | undefined, u: number): number {
	if (!hem) return 1;
	const at = u * (hem.length - 1);
	const k = Math.min(hem.length - 2, Math.floor(at));
	const [a, b] = [hem[k] as number, hem[k + 1] as number];
	return a + (b - a) * (at - k);
}

/** How far a fold stands out of the cloth at (u across it, v down it; 0 to 1), as a share of how deep they are: no two alike, wandering as they fall, deeper toward the hem. */
function foldAt(u: number, v: number, folds: number): number {
	const wander = 0.022 * Math.sin(6.3 * (0.8 * v + 0.33)) + 0.014 * Math.sin(6.3 * (1.7 * v + 2.3 * u));
	const at = folds * (u + wander) + 0.22 * Math.sin(6.3 * (1.37 * u + 0.21));
	const wave = 0.5 + 0.5 * Math.cos(2 * Math.PI * at);
	const each = 0.68 + 0.32 * Math.sin(6.3 * (1.73 * u + 0.64) + 1.4 * v);
	const s = Math.min(1, Math.max(0, (v - 0.045) / 0.2));
	return wave * wave * (3 - 2 * wave) * each * s * s * (3 - 2 * s) * (0.42 + 0.58 * v);
}

/** A cape as it's worn: its cloth moved on, and what's drawn of it laid, from the body as that's finally drawn. */
export class WornCape {
	readonly cloth: Cape;
	readonly sheet: CapeSheet;
	/** What there is of it past their hand, for whoever lashes it out (see LASH). */
	readonly scarf: Scarf | null;
	/** Whose it is: their body, as last drawn. */
	private readonly them: Caught;
	private readonly middle: V = { x: 0, y: 0, z: 0 };

	constructor(
		spec: CapeSpec,
		private readonly bulk: number,
		lashes = false,
	) {
		this.them = newCaught(spec.flesh, spec.clears);
		this.cloth = new Cape(spec);
		this.sheet = new CapeSheet(this.cloth);
		this.scarf = lashes ? new Scarf() : null;
	}

	/** Forget how it hung: the next frame hangs it afresh. */
	reset(): void {
		this.cloth.reset();
		this.cloth.held.much = 0;
		this.scarf?.reset();
	}

	/**
	 * On by `dt` seconds, on a body whose joints are these and which is drawn there; kept out of everything solid. `f`:
	 * whose it is, for whoever can have the end of it in their hand.
	 */
	update(
		dt: number,
		joints: Readonly<Joints>,
		at: Readonly<CapePlace>,
		clearance: Clearance,
		f: Readonly<FighterState> | null = null,
	): void {
		const { cloth, middle } = this;
		const { on } = caughtIn(joints, at, this.bulk, this.them);
		if (f) this.scarf?.takeHold(dt, f, on.balls[RIGHT_FIST] as V, cloth);
		middle.x = (on.left.x + on.right.x) / 2;
		middle.y = (on.left.y + on.right.y) / 2;
		middle.z = (on.left.z + on.right.z) / 2;
		// (It gives, but it never gets this far from them.)
		const keepOut = clearance.around(middle, (1.4 * cloth.spec.length + 0.3) * at.scale);
		cloth.step(dt, on, at.scale, keepOut);
		this.sheet.update(at.scale, keepOut);
	}

	/**
	 * And whatever there is of it past their hand, once both of them are as they'll be drawn (`other`: whoever it may be
	 * round; `alpha`: how far between the last two ticks). Is there any?
	 */
	lash(
		dt: number,
		alpha: number,
		f: Readonly<FighterState>,
		other: Readonly<Caught> | null,
		clearance: Clearance,
	): boolean {
		this.scarf?.update(dt, alpha, f, this.sheet, this.them, other, clearance);
		return this.scarf?.out ?? false;
	}
}

/** The cape a hero wears, if they wear one (and what they lash out of it, if that's their own power: see LASH), on whichever body they're drawn with. */
export function capeOf({ look, moveset }: Readonly<FighterDef>, flesh: Flesh = "skin"): WornCape | null {
	const { cape, bulk, gear } = look;
	return cape
		? new WornCape({ ...cape, bulk, flesh, clears: gear?.stands }, bulk, OWN_POWER[moveset] === "lash")
		: null;
}

export class CapeSheet {
	readonly rows: number;
	readonly cols: number;
	/** Its points, row by row from the shoulders down, and which way it faces at each: x, y, z each. */
	readonly points: Float32Array;
	readonly normals: Float32Array;
	/** How far down the cloth each of them is, and how far up from the hem below it (shares of its length). */
	readonly hangs: { readonly down: Float32Array; readonly up: Float32Array };
	private readonly downward: Along;
	private readonly across: Along;
	/** A hem that isn't level is cut out of it here: the cloth hangs whole, and each column's points go only so far down it. (Cut as cloth, it had slivers in it, which crumpled.) */
	private readonly cut: Along | null;
	private readonly folds: Float32Array;
	/** Which four of the cloth's points each of its own is between (the first of them), and what those are up against (see `Cape.against`). */
	private readonly between: Int32Array;
	private readonly near = new Uint8Array(CAPE_COLS * CAPE_ROWS);
	/** Its rows with only the cloth's own columns in them, and the sheet before it's folded. */
	private readonly part: Float32Array;
	private readonly flat: Float32Array;
	private readonly p: V = { x: 0, y: 0, z: 0 };
	private readonly push: V = { x: 0, y: 0, z: 0 };

	constructor(private readonly cape: Cape) {
		const { folds, hem } = cape.spec;
		const fine = Math.max(FINE.least, Math.round((folds * FINE.fold) / (CAPE_COLS - 1)));
		this.rows = (CAPE_ROWS - 1) * FINE.down + 1;
		this.cols = (CAPE_COLS - 1) * fine + 1;
		const { rows, cols } = this;
		this.points = new Float32Array(rows * cols * 3);
		this.normals = new Float32Array(rows * cols * 3);
		this.flat = new Float32Array(rows * cols * 3);
		this.part = new Float32Array(rows * CAPE_COLS * 3);
		this.downward = spline(CAPE_ROWS, evenly(CAPE_ROWS, FINE.down));
		this.across = spline(CAPE_COLS, evenly(CAPE_COLS, fine));
		this.folds = new Float32Array(rows * cols);
		this.between = new Int32Array(rows * cols);
		this.hangs = { down: new Float32Array(rows * cols), up: new Float32Array(rows * cols) };
		const places: number[] = [];
		for (let r = 0; r < rows; r++)
			for (let c = 0; c < cols; c++) {
				const long = hemAt(hem, c / (cols - 1));
				const place = (r / FINE.down) * long;
				places.push(place);
				const row = Math.min(CAPE_ROWS - 2, Math.floor(place));
				this.between[r * cols + c] = row * CAPE_COLS + Math.min(CAPE_COLS - 2, Math.floor(c / fine));
				const v = (r / (rows - 1)) * long;
				this.hangs.down[r * cols + c] = v;
				this.hangs.up[r * cols + c] = long - v;
				const each = (cape.wideAt(v) / folds) * DEEP.wide;
				this.folds[r * cols + c] = Math.min(DEEP.most, each) * foldAt(c / (cols - 1), v, folds);
			}
		this.cut = hem ? spline(CAPE_ROWS, places) : null;
	}

	/**
	 * Lay it by the cloth's points as they are now.
	 * @param keepOut moves a point out of the floor, walls and props (it has the last word)
	 */
	update(scale: number, keepOut?: KeepOut): void {
		const { rows, cols, cape, part, flat, folds, points: to, normals, p, push } = this;
		const from = cape.points;
		const wide = CAPE_COLS * 3;
		// Smooth down it, then across.
		const mix = (at: Float32Array, i: number, step: number, w: Float32Array, n: number) =>
			(at[i] as number) * (w[n] as number) +
			(at[i + step] as number) * (w[n + 1] as number) +
			(at[i + 2 * step] as number) * (w[n + 2] as number) +
			(at[i + 3 * step] as number) * (w[n + 3] as number);
		const { downward, across, cut, between, near } = this;
		const on = cape.against;
		for (let k = 0; k < CAPE_COLS * (CAPE_ROWS - 1) - 1; k++)
			near[k] =
				(on[k] as number) | (on[k + 1] as number) | (on[k + CAPE_COLS] as number) | (on[k + CAPE_COLS + 1] as number);
		if (!cut)
			for (let r = 0; r < rows; r++) {
				const top = (downward.first[r] as number) * wide;
				for (let c = 0; c < wide; c++) part[r * wide + c] = mix(from, top + c, wide, downward.share, r * 4);
			}
		for (let r = 0; r < rows; r++) {
			for (let c = 0; c < cols; c++) {
				const i = (r * cols + c) * 3;
				if (cut) {
					// (No two of its columns go down alike: each point by itself, the four across it and then down those.)
					const top = (cut.first[i / 3] as number) * wide + (across.first[c] as number) * 3;
					flat[i] = flat[i + 1] = flat[i + 2] = 0;
					for (let k = 0; k < 4; k++) {
						const much = cut.share[(i * 4) / 3 + k] as number;
						for (let d = 0; d < 3; d++)
							flat[i + d] = (flat[i + d] as number) + much * mix(from, top + k * wide + d, 3, across.share, c * 4);
					}
				} else {
					const left = r * wide + (across.first[c] as number) * 3;
					flat[i] = mix(part, left, 3, across.share, c * 4);
					flat[i + 1] = mix(part, left + 1, 3, across.share, c * 4);
					flat[i + 2] = mix(part, left + 2, 3, across.share, c * 4);
				}
				// (Out of one part of them it can be in another: an arm held up by their head.)
				const on = near[between[i / 3] as number] as number;
				if (r > 0 && on & 1 && cape.keepOff(flat, i, LIES)) cape.keepOff(flat, i, LIES);
			}
		}
		// Its folds stand out of it, away from the wearer (so none can go into them).
		this.facing(flat, normals);
		for (let n = 0; n < rows * cols; n++) {
			const i = n * 3;
			const deep = (folds[n] as number) * scale;
			to[i] = (flat[i] as number) + (normals[i] as number) * deep;
			to[i + 1] = (flat[i + 1] as number) + (normals[i + 1] as number) * deep;
			to[i + 2] = (flat[i + 2] as number) + (normals[i + 2] as number) * deep;
			if (!keepOut || !((near[between[n] as number] as number) & 2)) continue;
			p.x = to[i] as number;
			p.y = to[i + 1] as number;
			p.z = to[i + 2] as number;
			let inside = keepOut(p, THIN[0], push, cape.open);
			if (!inside) continue;
			for (let k = 1; inside && k < THIN.length; k++) {
				p.x += push.x;
				p.y += push.y;
				p.z += push.z;
				inside = keepOut(p, THIN[k] as number, push, cape.open);
			}
			// (No room for it anywhere near: up against the one above it, which there is.)
			const above = i - cols * 3;
			to[i] = !inside ? p.x : above < 0 ? cape.open.x : (to[above] as number);
			to[i + 1] = !inside ? p.y : above < 0 ? cape.open.y : (to[above + 1] as number);
			to[i + 2] = !inside ? p.z : above < 0 ? cape.open.z : (to[above + 2] as number);
		}
		this.facing(to, normals);
	}

	/** Which way each point faces (outward, from its wearer), from those either side of it, down it and across. */
	private facing(at: Float32Array, to: Float32Array): void {
		const { rows, cols } = this;
		for (let r = 0; r < rows; r++) {
			const up = Math.max(0, r - 1) * cols;
			const down = Math.min(rows - 1, r + 1) * cols;
			for (let c = 0; c < cols; c++) {
				const i = (r * cols + c) * 3;
				const a = (up + c) * 3;
				const b = (down + c) * 3;
				const d = (r * cols + Math.max(0, c - 1)) * 3;
				const e = (r * cols + Math.min(cols - 1, c + 1)) * 3;
				const ux = (at[b] as number) - (at[a] as number);
				const uy = (at[b + 1] as number) - (at[a + 1] as number);
				const uz = (at[b + 2] as number) - (at[a + 2] as number);
				const wx = (at[e] as number) - (at[d] as number);
				const wy = (at[e + 1] as number) - (at[d + 1] as number);
				const wz = (at[e + 2] as number) - (at[d + 2] as number);
				const nx = uy * wz - uz * wy;
				const ny = uz * wx - ux * wz;
				const nz = ux * wy - uy * wx;
				const k = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
				to[i] = nx * k;
				to[i + 1] = ny * k;
				to[i + 2] = nz * k;
			}
		}
	}
}
