import * as THREE from "three/webgpu";
import type { ChunkDef } from "../content/city";
import { glassMaterial } from "./carModel";
import { carAttributes, FINISH } from "./carShapes";
import { canvasTexture } from "./facade";

/**
 * The sheets of glass that stand in the street, between two posts (a bus
 * shelter's: `ChunkDef.pane`): all of them one mesh, in the cars' glass, so in
 * its shader program. Each is a single face, since a box would be two sheets
 * one behind the other. What it stands in is boxes like any fitting's, and the
 * pieces of one that breaks are thrown by `CityView`.
 */

/** How much of a sheet's height is glass: from the rail at its foot to the one at its head (see `furnitureParts`). */
const GLASS_FROM = 0.055;
const GLASS_TO = 0.97;

/**
 * What's on the glass, clearer than a car's (whose own see-through this is a share of): a little dirt, more at its
 * foot, where rain has run down it, and two rows of frosted squares at eye height, so that people see it's there.
 */
function glassSheet(): THREE.CanvasTexture {
	const [w, h] = [256, 512];
	return canvasTexture(w, h, (g) => {
		let seed = 91;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		g.fillStyle = "rgba(150,170,168,0.3)";
		g.fillRect(0, 0, w, h);
		const foot = g.createLinearGradient(0, h * 0.74, 0, h);
		foot.addColorStop(0, "rgba(118,110,96,0)");
		foot.addColorStop(1, "rgba(118,110,96,0.55)");
		g.fillStyle = foot;
		g.fillRect(0, 0, w, h);
		for (let i = 0; i < 40; i++) {
			const long = 40 + rand() * 260;
			g.fillStyle = `rgba(196,200,192,${0.08 + 0.16 * rand()})`;
			g.fillRect(rand() * w, rand() * (h - long), 1 + rand() * 1.5, long);
		}
		g.fillStyle = "rgba(236,242,240,0.95)";
		for (const y of [0.37, 0.415]) {
			for (let x = 6; x < w; x += 16) g.fillRect(x, y * h, 8, 8);
		}
	});
}

export class Panes {
	readonly mesh: THREE.Mesh;
	private readonly corners: THREE.BufferAttribute;
	/** Where each corner is while its sheet's there. */
	private readonly built: Float32Array;

	constructor(sheets: readonly ChunkDef[]) {
		const at = new THREE.Vector3();
		for (const { center: c } of sheets) at.add(new THREE.Vector3(c.x, c.y, c.z).divideScalar(sheets.length));
		const points: number[] = [];
		const normals: number[] = [];
		const uv: number[] = [];
		const index: number[] = [];
		for (const [k, { center: c, half: h }] of sheets.entries()) {
			const alongX = h.x > h.z;
			for (const [u, v] of [
				[-1, GLASS_FROM],
				[1, GLASS_FROM],
				[1, GLASS_TO],
				[-1, GLASS_TO],
			] as const) {
				points.push(
					c.x - at.x + (alongX ? u * h.x : 0),
					c.y - at.y + (v * 2 - 1) * h.y,
					c.z - at.z + (alongX ? 0 : u * h.z),
				);
				normals.push(alongX ? 0 : 1, 0, alongX ? 1 : 0);
				// (Every other one the other way round, so that no two side by side have the same streaks.)
				uv.push(((k % 2 === 0 ? u : -u) + 1) / 2, (v - GLASS_FROM) / (GLASS_TO - GLASS_FROM));
			}
			index.push(...[0, 1, 2, 0, 2, 3].map((i) => i + 4 * k));
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
		g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
		g.setIndex(index);
		// (Round all of them as they stand: it's the same with any of them gone.)
		g.computeBoundingSphere();
		const glass = glassMaterial();
		glass.map = glassSheet();
		this.mesh = new THREE.Mesh(carAttributes(g, 0xffffff, FINISH.paint), glass);
		this.mesh.name = "panes";
		this.mesh.position.copy(at);
		this.mesh.receiveShadow = true;
		this.corners = g.getAttribute("position") as THREE.BufferAttribute;
		this.built = Float32Array.from(points);
	}

	/** Is this sheet there, or has it broken (and isn't drawn)? */
	show(k: number, there: boolean): void {
		const from = k * 12;
		for (let i = 0; i < 12; i++) {
			// (Broken, all of it is one point.)
			this.corners.array[from + i] = this.built[there ? from + i : from + (i % 3)] as number;
		}
		this.corners.needsUpdate = true;
	}
}
