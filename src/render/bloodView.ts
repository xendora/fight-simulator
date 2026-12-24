import { attribute, float, materialOpacity, positionWorld, varying } from "three/tsl";
import * as THREE from "three/webgpu";
import { BLOOD, type Blood, STAIN } from "../anim/blood";
import type { Terrain } from "../anim/terrain";
import { asFighter } from "./heroRig";
import { look } from "./look";
import { onRoad } from "./roads";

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

const UP = new THREE.Vector3(0, 1, 0);
/** A drop in the air: how big it's drawn (as a share of its size), how much longer for each m/s it's going, and at the most. */
const DRAWN = { size: 0.46, out: 0.3, most: 2.2 };

/**
 * Blood, drawn: the drops in the air and the stains on the ground, each one
 * instanced mesh for all of them (so thousands of stains cost one draw
 * call, and nothing is made when blood is spilled).
 */
export class BloodView {
	readonly group = new THREE.Group();
	private readonly drops: THREE.InstancedMesh;
	private readonly stains: THREE.InstancedMesh;
	/** Which of the stains are up on a pavement (1): one stops at the edge of that. */
	private readonly up = new THREE.InstancedBufferAttribute(new Float32Array(BLOOD.maxStains), 1);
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
		// (In the air it's still part of whoever it came off: what a heavy blow smears off them goes behind it too, not
		// over it, where it would cover what landed.)
		this.drops = new THREE.InstancedMesh(
			new THREE.SphereGeometry(1, 6, 5),
			gore.lit
				? asFighter(new THREE.MeshStandardNodeMaterial({ color: gore.drop, roughness: gore.roughness }))
				: new THREE.MeshBasicMaterial({ color: gore.drop }),
			BLOOD.maxDrops,
		);
		const flat = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
		flat.setAttribute("up", this.up);
		const material = gore.lit
			? new THREE.MeshStandardNodeMaterial({ ...stain, roughness: gore.roughness, metalness: 0 })
			: new THREE.MeshBasicNodeMaterial(stain);
		const over = varying(attribute<"float">("up", "float")).mul(onRoad(positionWorld.xz));
		material.opacityNode = materialOpacity.mul(float(1).sub(over));
		this.stains = new THREE.InstancedMesh(flat, material, BLOOD.maxStains);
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
			const size = (d[o + 6] as number) * DRAWN.size;
			// Drawn out along the way it's flying, and as much thinner: flung, not a ball.
			this.v.set(d[o + 3] as number, d[o + 4] as number, d[o + 5] as number);
			const speed = this.v.length();
			const long = 1 + Math.min(DRAWN.most, speed * DRAWN.out);
			if (speed > 0.01) this.q.setFromUnitVectors(UP, this.v.divideScalar(speed));
			else this.q.identity();
			const thin = size / Math.sqrt(long);
			this.m.compose(
				this.v.set(d[o] as number, d[o + 1] as number, d[o + 2] as number),
				this.q,
				this.s.set(thin, size * long, thin),
			);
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
			const street = floor < 0.6 ? terrain : null;
			this.up.setX(i, street?.levels?.highAt(x, z) ? 1 : 0);
			this.q.setFromEuler(this.e.set(0, st[o + 4] as number, 0));
			this.m.compose(
				this.v.set(x, floor + (street?.heightAt(x, z) ?? 0) + 0.03, z),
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
		this.up.needsUpdate = true;
	}
}
