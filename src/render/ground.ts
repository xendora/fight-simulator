import * as THREE from "three/webgpu";
import { type FlagLay, PAVING, Paving, pavements, stoneOf } from "../anim/paving";
import type { CityDef } from "../content/city";
import { beyondMaterial, OUTSKIRTS } from "./beyond";
import { FLOORS } from "./buildingColours";
import { canvasTexture } from "./facade";
import { look } from "./look";
import { big } from "./shadows";
import { streetMaterial } from "./street";
import { forecourt } from "./streetPaint";
import { wallMaterial } from "./wallMaterial";

/**
 * The street, as painted: where the cobbled roads, pavements, kerbs, plaza
 * and the floors of the buildings' ground storeys are (one canvas
 * over the whole block), and what lies round the block (the world beyond,
 * and the boundary walls). The ground itself, which craters, is
 * `TerrainView`.
 */

/** A steady pseudo-random number in 0..1. */
function steady(n: number): number {
	let h = Math.imul(n | 0, 374761393);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

/** What's set into the street in the comic look (src/content/streetMarks.ts), in flat colours. */
const SET_IN = {
	white: "#d8d4c6",
	ochre: "#d9a441",
	buff: "#cdb67c",
	iron: "#3d3b3a",
	dark: "#1d1c1c",
	worn: "#6b6764",
};

/** Streets cobbled, pavements of flags with their kerbs, and a paved plaza, 60 m square (as `src/anim/paving.ts` lays them). */
export function groundTexture(city: CityDef): THREE.CanvasTexture {
	const size = 2048;
	const half = city.halfSize;
	const px = (m: number) => ((m + half) / (2 * half)) * size;
	const per = size / (2 * half);
	return canvasTexture(size, size, (g) => {
		// Setts: course by course, each its own length and offset, a few lighter or darker, and the joints between;
		// laid along x, then over the blocks where they're laid along z, those.
		const paving = new Paving(city);
		g.fillStyle = "#4a4c51";
		g.fillRect(0, 0, size, size);
		g.lineWidth = 1;
		setts(true);
		g.save();
		g.beginPath();
		const n = PAVING.blocks;
		for (let j = 0; j < n; j++) {
			for (let i = 0; i < n; i++) {
				if (paving.settLay[j * n + i] === 1) continue;
				g.rect(px(-half + i * paving.block), px(-half + j * paving.block), paving.block * per, paving.block * per);
			}
		}
		g.clip();
		g.fillStyle = "#4a4c51";
		g.fillRect(0, 0, size, size);
		setts(false);
		g.restore();
		/** Every sett over the sheet, laid one way: `alongX`, or along z (drawn with x and z swapped). */
		function setts(alongX: boolean) {
			const S = PAVING.sett;
			// (Across: courses; along: setts.)
			const at = (along: number, across: number, w: number, d: number) =>
				alongX
					? ([px(along), px(across), w * per, d * per] as const)
					: ([px(across), px(along), d * per, w * per] as const);
			g.strokeStyle = "rgba(18,18,20,0.6)";
			for (let j = Math.floor(-half / S.course); j * S.course < half; j++) {
				const b = j * S.course;
				const mid = b + S.course / 2;
				const first = alongX ? stoneOf("sett", -half, mid, true) : stoneOf("sett", mid, -half, false);
				const len = 2 * (alongX ? first.hx : first.hz);
				const start = (alongX ? first.cx : first.cz) - len / 2;
				g.beginPath();
				const [x0, y0] = at(-half, b, 0, 0);
				const [x1, y1] = at(half, b, 0, 0);
				g.moveTo(x0, y0);
				g.lineTo(x1, y1);
				for (let a = start; a < half; a += len) {
					const s = alongX ? stoneOf("sett", a + len / 2, mid, true) : stoneOf("sett", mid, a + len / 2, false);
					if (s.id > 0.75 || s.id < 0.12) {
						g.fillStyle = s.id > 0.75 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.12)";
						g.fillRect(...at(a, b, len, S.course));
					}
					const [sx, sy] = at(a, b, 0, 0);
					const [ex, ey] = at(a, b + S.course, 0, 0);
					g.moveTo(sx, sy);
					g.lineTo(ex, ey);
				}
				g.stroke();
			}
		}
		// The markings: paler setts among them.
		for (const s of paving.markedSetts()) {
			g.fillStyle = s.inlay === "ochre" ? SET_IN.ochre : SET_IN.white;
			g.fillRect(px(s.cx - s.hx) + 1, px(s.cz - s.hz) + 1, s.hx * 2 * per - 1, s.hz * 2 * per - 1);
		}
		// Pavements round each building: kerb stones round the edge, then flags in a stretcher bond.
		const paved = pavements(city);
		const K = PAVING.kerb;
		g.fillStyle = "#9b978f";
		for (const r of paved) g.fillRect(px(r.x0), px(r.z0), (r.x1 - r.x0) * per, (r.z1 - r.z0) * per);
		g.strokeStyle = "rgba(50,48,44,0.5)";
		for (const r of paved) {
			g.beginPath();
			for (let x = Math.ceil(r.x0 / K.length) * K.length; x < r.x1; x += K.length) {
				for (const z of [r.z0, r.z1 - K.width]) {
					g.moveTo(px(x), px(z));
					g.lineTo(px(x), px(z + K.width));
				}
			}
			for (let z = Math.ceil(r.z0 / K.length) * K.length; z < r.z1; z += K.length) {
				for (const x of [r.x0, r.x1 - K.width]) {
					g.moveTo(px(x), px(z));
					g.lineTo(px(x + K.width), px(z));
				}
			}
			g.stroke();
		}
		for (const [at, r] of paved.entries()) {
			const [x0, z0, x1, z1] = [r.x0 + K.width, r.z0 + K.width, r.x1 - K.width, r.z1 - K.width];
			const F = paving.flags[at] as FlagLay;
			// (Cast in slabs: only the joints round each of those.)
			const cast = F.bond === "cast";
			const [w, d] = cast ? [F.w * PAVING.cast.stones, F.d * PAVING.cast.stones] : [F.w, F.d];
			if (cast) forecourt(g, px, per, r, "#8f8c84");
			else {
				g.fillStyle = "#8d8a84";
				g.fillRect(px(x0), px(z0), (x1 - x0) * per, (z1 - z0) * per);
			}
			g.save();
			g.beginPath();
			g.rect(px(x0), px(z0), (x1 - x0) * per, (z1 - z0) * per);
			g.clip();
			g.strokeStyle = cast ? "rgba(40,38,34,0.7)" : "rgba(60,57,52,0.4)";
			g.beginPath();
			for (let j = 0; z0 + j * d < z1; j++) {
				const z = z0 + j * d;
				g.moveTo(px(x0), px(z));
				g.lineTo(px(x1), px(z));
				for (let x = x0 - (cast ? 0 : (j % 2) * 0.5 * w); x < x1; x += w) {
					g.moveTo(px(x), px(z));
					g.lineTo(px(x), px(z + d));
				}
			}
			g.stroke();
			g.restore();
		}
		// The ground floor of everything that can be gone into: what its upstairs floors are laid with.
		for (const s of city.structures) {
			const space = s.inside?.space;
			if (!space) continue;
			const F = FLOORS[s.use];
			const [x, z] = [px(space.min.x), px(space.min.z)];
			const [w, d] = [px(space.max.x) - x, px(space.max.z) - z];
			const css = (hex: number) => `#${hex.toString(16).padStart(6, "0")}`;
			g.fillStyle = css(F.a);
			g.fillRect(x - 2, z - 2, w + 4, d + 4);
			g.save();
			g.beginPath();
			g.rect(x - 2, z - 2, w + 4, d + 4);
			g.clip();
			// Its boards or tiles: every other one the darker, and a line between.
			const [cw, cd] = [(F.cell[0] / (2 * half)) * size, (F.cell[1] / (2 * half)) * size];
			const n0 = Math.floor(space.min.x / F.cell[0]);
			const n1 = Math.ceil(space.max.x / F.cell[0]);
			const m0 = Math.floor(space.min.z / F.cell[1]) - 1;
			const m1 = Math.ceil(space.max.z / F.cell[1]);
			for (let n = n0; n < n1; n++) {
				const shift = F.stagger ? steady(n * 17 + 5) : 0;
				for (let m = m0; m < m1; m++) {
					const tx = px(n * F.cell[0]);
					const tz = px((m + (1 - shift)) * F.cell[1]);
					const dark = F.chequer ? (n + m) % 2 !== 0 : steady(n * 131 + m * 7) > 0.5;
					if (dark) {
						g.fillStyle = css(F.b);
						g.globalAlpha = F.chequer ? 1 : 0.4 + 0.6 * steady(n * 31 + m * 3);
						g.fillRect(tx, tz, cw, cd);
						g.globalAlpha = 1;
					}
					if (cw >= 4) {
						g.fillStyle = "rgba(0,0,0,0.22)";
						g.fillRect(tx, tz, 1, cd);
						g.fillRect(tx, tz, cw, 1);
					}
				}
			}
			g.restore();
		}
		// Paved plaza in the middle: big square slabs, with a kerb of its own.
		const P = PAVING.plazaHalf - K.width;
		const p0 = px(-P);
		const p1 = px(P);
		g.fillStyle = "#9b978f";
		const edge = paving.plazaKerb();
		for (const r of edge) g.fillRect(px(r.x0), px(r.z0), (r.x1 - r.x0) * per, (r.z1 - r.z0) * per);
		g.strokeStyle = "rgba(50,48,44,0.5)";
		g.beginPath();
		for (const r of edge) {
			const alongX = r.x1 - r.x0 > r.z1 - r.z0;
			const [from, to] = alongX ? [r.x0, r.x1] : [r.z0, r.z1];
			for (let t = Math.ceil(from / K.length) * K.length; t < to; t += K.length) {
				g.moveTo(px(alongX ? t : r.x0), px(alongX ? r.z0 : t));
				g.lineTo(px(alongX ? t : r.x1), px(alongX ? r.z1 : t));
			}
		}
		g.stroke();
		g.fillStyle = "#a59d8f";
		g.fillRect(p0, p0, p1 - p0, p1 - p0);
		g.strokeStyle = "rgba(60,55,50,0.35)";
		g.lineWidth = 2;
		for (let m = PAVING.origin; m <= P; m += PAVING.plaza.size) {
			if (m < -P) continue;
			g.beginPath();
			g.moveTo(px(m), p0);
			g.lineTo(px(m), p1);
			g.moveTo(p0, px(m));
			g.lineTo(p1, px(m));
			g.stroke();
		}
		g.strokeRect(p0, p0, p1 - p0, p1 - p0);
		letIn(g, paving, px, per);
	});
}

/** The covers, the grates and the slabs with blisters let into the ground, a few lines each. */
function letIn(g: CanvasRenderingContext2D, paving: Paving, px: (m: number) => number, per: number): void {
	g.lineWidth = 1;
	for (const { of, at, lay } of paving.insets) {
		for (let z = at.z0; z < at.z1 - lay.d / 2; z += lay.d) {
			for (let x = at.x0; x < at.x1 - lay.w / 2; x += lay.w) {
				const [x0, z0, w, d] = [px(x), px(z), lay.w * per, lay.d * per];
				g.fillStyle = of === "blisters" ? SET_IN.buff : of === "manhole" ? SET_IN.worn : SET_IN.iron;
				g.fillRect(x0, z0, w, d);
				g.strokeStyle = of === "blisters" ? "rgba(60,50,20,0.5)" : SET_IN.dark;
				g.strokeRect(x0 + 0.5, z0 + 0.5, w - 1, d - 1);
				if (of === "blisters") {
					g.fillStyle = "rgba(255,248,220,0.55)";
					for (let k = 0; k < 16; k++)
						g.fillRect(x0 + ((k % 4) + 0.35) * (w / 4), z0 + (Math.floor(k / 4) + 0.35) * (d / 4), 1.5, 1.5);
				} else if (of === "manhole") {
					const [cx, cz, r] = [x0 + w / 2, z0 + d / 2, Math.min(w, d) * 0.45];
					g.fillStyle = SET_IN.iron;
					g.beginPath();
					g.arc(cx, cz, r, 0, Math.PI * 2);
					g.fill();
					g.stroke();
					g.strokeStyle = SET_IN.worn;
					for (const k of [0.72, 0.36]) {
						g.beginPath();
						g.arc(cx, cz, r * k, 0, Math.PI * 2);
						g.stroke();
					}
				} else if (of === "hatch") {
					g.strokeStyle = SET_IN.worn;
					g.strokeRect(x0 + 2.5, z0 + 2.5, w - 5, d - 5);
					g.beginPath();
					g.moveTo(w > d ? x0 + w / 2 : x0 + 2, w > d ? z0 + 2 : z0 + d / 2);
					g.lineTo(w > d ? x0 + w / 2 : x0 + w - 2, w > d ? z0 + d - 2 : z0 + d / 2);
					g.stroke();
				} else {
					// (Its slots, across the shorter way.)
					g.fillStyle = SET_IN.worn;
					const bars = 6;
					for (let k = 0; k < bars; k++) {
						const t = (k + 0.5) / bars;
						if (w >= d) g.fillRect(x0 + t * w, z0 + 1, 1, d - 2);
						else g.fillRect(x0 + 1, z0 + t * d, w - 2, 1);
					}
				}
			}
		}
	}
}

/** A flat ground for a city without a terrain (the street painted on a plane). */
export function flatGround(city: CityDef): THREE.Mesh {
	const size = city.halfSize * 2;
	const ground = new THREE.Mesh(
		new THREE.PlaneGeometry(size, size),
		look().shading === "pbr"
			? streetMaterial(city, null)
			: new THREE.MeshStandardMaterial({ map: groundTexture(city), roughness: 0.95 }),
	);
	ground.rotation.x = -Math.PI / 2;
	ground.position.y = 0.002;
	ground.receiveShadow = true;
	return ground;
}

/**
 * The world beyond the block, under the skyline (four strips round it:
 * nothing under the block itself, where a crater would otherwise show it
 * through the hole), and the boundary walls, drawn set back by `back` from
 * their true faces (which `WallView` draws, dents and all).
 */
export function surrounds(city: CityDef, back: number): THREE.Object3D[] {
	const out: THREE.Object3D[] = [];
	// (In the gritty look: the city's streets going on, cobbled, with their pavements (`beyond.ts`); the walls worn
	// concrete as their faces are.)
	const gritty = look().shading === "pbr";
	const beyond = gritty ? beyondMaterial() : new THREE.MeshStandardMaterial({ color: 0x45474b, roughness: 1 });
	const far = OUTSKIRTS.far;
	const half = city.halfSize;
	for (const [x, z, w, d] of [
		[0, -(half + far) / 2, far * 2, far - half],
		[0, (half + far) / 2, far * 2, far - half],
		[-(half + far) / 2, 0, far - half, half * 2],
		[(half + far) / 2, 0, far - half, half * 2],
	] as const) {
		const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, d), beyond);
		strip.rotation.x = -Math.PI / 2;
		strip.position.set(x, -0.01, z);
		out.push(strip);
	}
	out.push(...barriers(city, back));
	return out;
}

/** The four walls themselves, `back` behind the faces that take the dents. */
export function barriers(city: CityDef, back: number): THREE.Object3D[] {
	const out: THREE.Object3D[] = [];
	const gritty = look().shading === "pbr";
	const barrier = gritty ? wallMaterial() : new THREE.MeshStandardMaterial({ color: 0xb8b4ab, roughness: 0.9 });
	for (const block of city.blocks) {
		if (block.kind !== "wall") continue;
		const alongX = block.half.x > block.half.z;
		const side = alongX ? Math.sign(block.center.z) : Math.sign(block.center.x);
		const geo = new THREE.BoxGeometry(
			(block.half.x - (alongX ? 0 : back)) * 2,
			block.half.y * 2,
			(block.half.z - (alongX ? back : 0)) * 2,
		);
		// (The walls' material takes vertex colours, for the dented faces' broken concrete: these are whole.)
		if (gritty) {
			const count = geo.getAttribute("position").count;
			geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 4).fill(1), 4));
		}
		const mesh = big(new THREE.Mesh(geo, barrier));
		mesh.position.set(
			block.center.x + (alongX ? 0 : side * back),
			block.center.y,
			block.center.z + (alongX ? side * back : 0),
		);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		out.push(mesh);
	}
	return out;
}
