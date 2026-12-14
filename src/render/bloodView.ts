import * as THREE from "three/webgpu";
import { BLOOD, type Blood, STAIN } from "../anim/blood";
import type { Terrain } from "../anim/terrain";
import { look } from "./look";

/** A splash of blood as seen from above: a ragged blot with a few spots thrown off it. Drawn once. */
function splatTexture(): THREE.CanvasTexture {
	const size = 128;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	let seed = 23;
	const rand = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	g.fillStyle = "#ffffff";
	g.beginPath();
	const lobes = 22;
	for (let i = 0; i <= lobes; i++) {
		const a = (i / lobes) * Math.PI * 2;
		const r = 30 + rand() * 14 + (i % 4 === 0 ? 10 : 0);
		const x = 64 + Math.cos(a) * r;
		const y = 64 + Math.sin(a) * r;
		if (i === 0) g.moveTo(x, y);
		else g.lineTo(x, y);
	}
	g.closePath();
	g.fill();
	for (let i = 0; i < 9; i++) {
		const a = rand() * Math.PI * 2;
		const r = 46 + rand() * 14;
		g.beginPath();
		g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 2 + rand() * 4, 0, Math.PI * 2);
		g.fill();
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

/**
 * Blood, drawn: the drops in the air and the stains on the ground, each one
 * instanced mesh for all of them (so thousands of stains cost one draw
 * call, and nothing is made when blood is spilled).
 */
export class BloodView {
	readonly group = new THREE.Group();
	private readonly drops: THREE.InstancedMesh;
	private readonly stains: THREE.InstancedMesh;
	private seen = -1;
	private ground = -1;
	private readonly m = new THREE.Matrix4();
	private readonly v = new THREE.Vector3();
	private readonly s = new THREE.Vector3();
	private readonly q = new THREE.Quaternion();
	private readonly e = new THREE.Euler();

	constructor(private readonly blood: Blood) {
		this.group.name = "blood";
		// Comic: flat red paint. Gritty: lit, dark, and wet (glossy), so it sits in the light like the rest.
		const gore = look().blood;
		const stain = {
			color: gore.stain,
			alphaMap: splatTexture(),
			transparent: true,
			opacity: 0.92,
			depthWrite: false,
			polygonOffset: true,
			polygonOffsetFactor: -3,
		};
		this.drops = new THREE.InstancedMesh(
			new THREE.SphereGeometry(1, 6, 5),
			gore.lit
				? new THREE.MeshStandardMaterial({ color: gore.drop, roughness: gore.roughness })
				: new THREE.MeshBasicMaterial({ color: gore.drop }),
			BLOOD.maxDrops,
		);
		const flat = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
		this.stains = new THREE.InstancedMesh(
			flat,
			gore.lit
				? new THREE.MeshStandardMaterial({ ...stain, roughness: gore.roughness, metalness: 0 })
				: new THREE.MeshBasicMaterial(stain),
			BLOOD.maxStains,
		);
		this.stains.receiveShadow = gore.lit;
		this.stains.renderOrder = 2;
		// (One of each is always drawn, out of sight, so their shaders are ready before the first blow.)
		this.m.makeScale(0, 0, 0);
		for (const mesh of [this.drops, this.stains]) {
			mesh.frustumCulled = false;
			mesh.setMatrixAt(0, this.m);
			mesh.count = 1;
			this.group.add(mesh);
		}
	}

	/** Draw the blood as it is now. Stains lie on the ground as it is (down in a crater dug since). */
	update(terrain: Terrain | null): void {
		const b = this.blood;
		const d = b.drops;
		for (let i = 0; i < b.dropCount; i++) {
			const o = i * 8;
			const size = d[o + 6] as number;
			this.m.makeScale(size, size, size);
			this.m.setPosition(d[o] as number, d[o + 1] as number, d[o + 2] as number);
			this.drops.setMatrixAt(i, this.m);
		}
		if (b.dropCount === 0) {
			this.m.makeScale(0, 0, 0);
			this.drops.setMatrixAt(0, this.m);
		}
		this.drops.count = Math.max(1, b.dropCount);
		this.drops.instanceMatrix.needsUpdate = true;

		const ground = terrain?.version ?? 0;
		if (b.version === this.seen && ground === this.ground) return;
		this.seen = b.version;
		this.ground = ground;
		const st = b.stains;
		for (let i = 0; i < b.stainCount; i++) {
			const o = i * STAIN;
			const x = st[o] as number;
			const z = st[o + 1] as number;
			const floor = st[o + 2] as number;
			const size = st[o + 3] as number;
			this.q.setFromEuler(this.e.set(0, st[o + 4] as number, 0));
			this.m.compose(
				this.v.set(x, floor + (terrain && floor < 0.6 ? terrain.heightAt(x, z) : 0) + 0.03, z),
				this.q,
				this.s.set(size, 1, size * (st[o + 5] as number)),
			);
			this.stains.setMatrixAt(i, this.m);
		}
		if (b.stainCount === 0) {
			this.m.makeScale(0, 0, 0);
			this.stains.setMatrixAt(0, this.m);
		}
		this.stains.count = Math.max(1, b.stainCount);
		this.stains.instanceMatrix.needsUpdate = true;
	}
}
