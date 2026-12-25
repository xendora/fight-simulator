import { float, mix, smoothstep, step, uv, vec2, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { Pattern } from "../content/suits";
import { NOTHING_DRAWN, onSheetAt, type PartName, ROUND_LIMB, ROUND_TRUNK, SHEET, TONES } from "../paint/patterns";
import { Alike, type Ask } from "./alike";
import { noPattern, patternSheet } from "./heroSuit";

/**
 * What a hero's suit is drawn in, in the comic look: flat colour, and over it whatever's drawn on the one they've got on
 * (see `SuitMake`), in flat inks. A pattern's sheet is the same in both looks; here it's laid on the simple shapes their
 * body's made of (`laidOn`).
 */

/** Three-step toon shading ramp, generated rather than loaded: one for everything shaded so. */
export function toonRamp(): THREE.DataTexture {
	if (ramp) return ramp;
	const data = new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]);
	ramp = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
	ramp.minFilter = THREE.NearestFilter;
	ramp.magFilter = THREE.NearestFilter;
	ramp.generateMipmaps = false;
	ramp.needsUpdate = true;
	return ramp;
}
let ramp: THREE.DataTexture | null = null;

/** A colour, and what's drawn on it in which two inks (null: nothing). */
export interface Flat {
	color: number;
	drawn: { pattern: Pattern; inks: readonly [number, number] } | null;
}

/** What it's made of: whatever's one suit's and not another's asked for. (For the tests to write out by itself.) */
export function flatNodes({ color, drawn }: Flat, { value, picture }: Ask): THREE.MeshToonNodeMaterial {
	const m = new THREE.MeshToonNodeMaterial({ gradientMap: toonRamp() });
	const at = uv();
	const texel = picture(drawn ? patternSheet(drawn.pattern) : noPattern()).sample(at);
	// (Its edges are cut hard, as ink's are: but less so the smaller it is in the picture, or its fine lines would come and go.)
	const size = at.mul(vec2(SHEET.width, SHEET.height)).fwidth().length();
	const soft = smoothstep(0.7, 2.6, size).mul(0.42).add(0.08);
	const cut = (much: THREE.Node<"float">) => smoothstep(float(0.5).sub(soft), float(0.5).add(soft), much);
	const [, , plain] = NOTHING_DRAWN;
	// (And it's as light as it is, or a step up or down.)
	const tone = texel.z.sub(plain / 255).mul(TONES);
	const stepped = step(0.13, tone).mul(0.17).sub(step(tone, -0.13).mul(0.22)).add(1);
	const [one, two] = drawn?.inks ?? [0, 0];
	const ink = (hex: number) => value(new THREE.Color(hex));
	const col = mix(mix(ink(color).mul(stepped), ink(one), cut(texel.x)), ink(two), cut(texel.y));
	m.colorNode = vec4(col, 1);
	return m;
}

/** All of a suit is one shader, whichever it is and whatever part of it: so there's none to be built for putting one on (see `Alike`). */
const suits = new Alike((its: Flat, ask) => ({ suit: flatNodes(its, ask) }));
export const flatSuit = (its: Flat): THREE.MeshToonNodeMaterial => suits.of(its).suit;

/**
 * One of the comic look's shapes with a pattern's sheet laid on it: its texture coordinates are where on that its points
 * are. `where` says how far round the part it's on a point is (radians: see `Spot` in src/paint/patterns.ts), and how far
 * along that (metres: down a limb, up the trunk).
 */
export function laidOn(
	geo: THREE.BufferGeometry,
	part: Exclude<PartName, "cape">,
	where: (x: number, y: number, z: number) => readonly [round: number, along: number],
): THREE.BufferGeometry {
	const { scale, off } = onSheetAt(part);
	const across = part === "trunk" ? ROUND_TRUNK : ROUND_LIMB;
	const [p, n] = [geo.getAttribute("position"), geo.getAttribute("normal")];
	const index = geo.getIndex();
	const ids = new Map<string, number>();
	const out = { position: [] as number[], normal: [] as number[], uv: [] as number[], index: [] as number[] };
	const count = index?.count ?? p.count;
	for (let t = 0; t < count; t += 3) {
		const at = [t, t + 1, t + 2].map((k) => index?.getX(k) ?? k);
		const spots = at.map((i) => {
			const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
			const [round, along] = where(x, y, z);
			// (At the very end of one there's no telling which way round it is: it's as the rest of its triangle.)
			return { i, round: Math.hypot(x, z) < 1e-4 ? null : round, along };
		});
		const known = spots.flatMap((s) => s.round ?? []);
		const least = Math.min(...known);
		// (Round the back it goes on past where it begins again: the ones a triangle has must be side by side.)
		const whole = known.map((r) => (r - least > Math.PI ? r - Math.PI * 2 : r));
		const over = Math.min(...whole) < -Math.PI ? Math.PI * 2 : 0;
		const mean = whole.reduce((sum, r) => sum + r, 0) / whole.length;
		for (const { i, round, along } of spots) {
			const r = (round === null ? mean : round - least > Math.PI ? round - Math.PI * 2 : round) + over;
			const key = `${i} ${r.toFixed(4)}`;
			let id = ids.get(key);
			if (id === undefined) {
				id = ids.size;
				ids.set(key, id);
				out.position.push(p.getX(i), p.getY(i), p.getZ(i));
				out.normal.push(n.getX(i), n.getY(i), n.getZ(i));
				out.uv.push(r * across * scale[0] + off[0], (part === "trunk" ? along : -along) * scale[1] + off[1]);
			}
			out.index.push(id);
		}
	}
	const laid = new THREE.BufferGeometry();
	laid.setAttribute("position", new THREE.Float32BufferAttribute(out.position, 3));
	laid.setAttribute("normal", new THREE.Float32BufferAttribute(out.normal, 3));
	laid.setAttribute("uv", new THREE.Float32BufferAttribute(out.uv, 2));
	laid.setIndex(out.index);
	return laid;
}
