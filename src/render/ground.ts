import * as THREE from "three/webgpu";
import type { CityDef } from "../content/city";
import { canvasTexture, FLOORS } from "./facade";
import { look } from "./look";
import { beyondMaterial, streetMaterial } from "./street";
import { wallMaterial } from "./wallMaterial";

/**
 * The street, as painted: where the asphalt, pavements, plaza, lane
 * markings and the floors of the buildings' ground storeys are (one canvas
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

/** Streets, pavements and a paved plaza, 60 m square. */
export function groundTexture(city: CityDef): THREE.CanvasTexture {
	const size = 2048;
	const half = city.halfSize;
	const px = (m: number) => ((m + half) / (2 * half)) * size;
	return canvasTexture(size, size, (g) => {
		// Asphalt with a little grain.
		g.fillStyle = "#3d3f43";
		g.fillRect(0, 0, size, size);
		let seed = 3;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		for (let i = 0; i < 9000; i++) {
			g.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.06)";
			g.fillRect(rand() * size, rand() * size, 3, 3);
		}
		// Pavements round each building.
		g.fillStyle = "#8d8a84";
		for (const s of city.structures) {
			const pad = 2.5;
			g.fillRect(
				px(s.center.x - s.size.x / 2 - pad),
				px(s.center.z - s.size.z / 2 - pad),
				((s.size.x + 2 * pad) / (2 * half)) * size,
				((s.size.z + 2 * pad) / (2 * half)) * size,
			);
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
		// Paved plaza in the middle.
		const p0 = px(-11);
		const p1 = px(11);
		g.fillStyle = "#a59d8f";
		g.fillRect(p0, p0, p1 - p0, p1 - p0);
		g.strokeStyle = "rgba(60,55,50,0.35)";
		g.lineWidth = 2;
		for (let m = -11; m <= 11; m += 1.5) {
			g.beginPath();
			g.moveTo(px(m), p0);
			g.lineTo(px(m), p1);
			g.moveTo(p0, px(m));
			g.lineTo(p1, px(m));
			g.stroke();
		}
		// Lane markings along the streets that cross the block.
		g.strokeStyle = "#e8d56a";
		g.lineWidth = 6;
		g.setLineDash([40, 30]);
		for (const m of [-12.5, 12.5]) {
			g.beginPath();
			g.moveTo(px(m), 0);
			g.lineTo(px(m), size);
			g.moveTo(0, px(m));
			g.lineTo(size, px(m));
			g.stroke();
		}
		g.setLineDash([]);
	});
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
	// (In the gritty look: dark wet asphalt, and the walls worn concrete as their faces are.)
	const gritty = look().shading === "pbr";
	const beyond = gritty ? beyondMaterial() : new THREE.MeshStandardMaterial({ color: 0x45474b, roughness: 1 });
	const far = 200;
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
			geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3));
		}
		const mesh = new THREE.Mesh(geo, barrier);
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
