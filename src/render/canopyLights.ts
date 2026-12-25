import * as THREE from "three/webgpu";
import { type CityDef, tallest } from "../content/city";
import { type Destruction, INTACT } from "../sim/destruction";
import { LAMPS_AT, type LampHead, lampGlass } from "./weather";

/** A panel of light in a roof: how wide it is, and how far it stands down from it (metres: next to nothing, as a head can come right up to a roof). */
const PANEL = { wide: 0.62, down: 0.012 };
/**
 * Where their light comes from: halfway between the roof and the ground (as a share of how high the roof is), no brighter
 * nearer than so many metres. So it's as if from all of them, and off the ground again: even on the ground, on the
 * underside of the roof and on whoever's in there. (From up at the roof it was a bright spot on the middle of that, where
 * there's no lamp.)
 */
const FROM = { up: 0.52, near: 2.5 };

interface Roof {
	/** Its panels: the chunk of the roof each is in. */
	chunks: number[];
	/** Where its light comes from: the middle of them, and how high the roof is. */
	middle: THREE.Vector3;
	/** How many of its panels are still up, as a share of them. */
	up: number;
}

/**
 * The lights under a roof on posts (a petrol station's canopy: `StructureDef.lights`), as lit as the street lamps are.
 * Each goes with the bit of the roof it's in. What they lay on the ground is one more pool of light like a lamp's
 * (`LAMPS_AT`), as bright as so many of them are still up: so it costs the street's shader nothing.
 */
export class CanopyLights {
	readonly mesh: THREE.InstancedMesh;
	private readonly roofs: Roof[] = [];
	private readonly m = new THREE.Matrix4();
	private readonly was: Uint8Array;

	constructor(city: CityDef) {
		const geo = new THREE.BoxGeometry(PANEL.wide, PANEL.down * 2, PANEL.wide);
		let first = 0;
		for (const s of city.structures) {
			const at = s.lights ?? [];
			if (at.length > 0) {
				const chunks = at.map(({ x, z }) => {
					const k = s.chunks.findIndex(
						(c) =>
							(c.kind === "roof" || c.kind === "trim") &&
							Math.abs(c.center.x - x) <= c.half.x &&
							Math.abs(c.center.z - z) <= c.half.z,
					);
					if (k < 0) throw new Error(`${s.name} has no roof at ${x}, ${z}`);
					return first + k;
				});
				const middle = new THREE.Vector3(0, tallest(s), 0);
				for (const p of at) middle.add(new THREE.Vector3(p.x, 0, p.z).divideScalar(at.length));
				this.roofs.push({ chunks, middle, up: 1 });
			}
			first += s.chunks.length;
		}
		const count = this.roofs.reduce((n, r) => n + r.chunks.length, 0);
		this.mesh = new THREE.InstancedMesh(geo, lampGlass(), Math.max(1, count));
		this.mesh.name = "canopy lights";
		this.mesh.count = count;
		this.mesh.visible = count > 0;
		this.mesh.frustumCulled = false;
		// (Drawn afresh the first time it's looked at.)
		this.was = new Uint8Array(count).fill(2);
	}

	/** Follow the roofs: a panel's there for as long as its bit of the roof is, and isn't on its way down. */
	update(d: Destruction): void {
		let i = 0;
		for (const roof of this.roofs) {
			let up = 0;
			for (const chunk of roof.chunks) {
				const there = d.state(chunk) === INTACT && !d.failing(chunk) ? 1 : 0;
				up += there;
				if (there !== this.was[i]) {
					this.was[i] = there;
					const { center: c, half } = d.def(chunk);
					if (there) this.m.makeTranslation(c.x, c.y - half.y, c.z);
					else this.m.makeScale(0, 0, 0);
					this.mesh.setMatrixAt(i, this.m);
					this.mesh.instanceMatrix.needsUpdate = true;
				}
				i++;
			}
			roof.up = up / roof.chunks.length;
		}
	}

	/**
	 * What they light: each roof's light goes in with the street's after the lamps' own (`k` of them), and into `heads`
	 * after the lit ones (`lit`), for whatever else they light. How many of those there are now.
	 */
	lampsAt(heads: readonly LampHead[], k: number, lit: number): number {
		for (const { middle, up } of this.roofs) {
			LAMPS_AT[k++]?.value.set(middle.x, up, middle.z);
			if (up <= 0 || lit >= heads.length) continue;
			heads[lit++]?.put({ x: middle.x, y: middle.y * FROM.up, z: middle.z }, FROM.near);
		}
		return lit;
	}
}
