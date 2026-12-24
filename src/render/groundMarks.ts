import {
	attribute,
	cameraPosition,
	float,
	mix,
	positionGeometry,
	positionWorld,
	smoothstep,
	step,
	texture,
	uniform,
	varying,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { keptArrays, type PutBack } from "../anim/kept";
import type { Terrain } from "../anim/terrain";
import type { Mark } from "../anim/traces";
import { STAINS } from "../content/stains";
import { noiseTexture } from "./fireView";
import { onRoad } from "./roads";
import { changed } from "./uploads";

/** What each shape's number is, in the shader. */
const SHAPES: Record<Mark["shape"], number> = { left: 0, right: 1, scores: 2, rubber: 3 };
/** How far over the ground they're laid, and how far from the camera they begin to go and are gone (metres): they're small. */
const OVER = 0.012;
const SEEN = [16, 32] as const;
/** Something that dries does it in the last of its time (from this share of it on). */
const DRIES = 0.25;

/**
 * The marks on the ground, drawn (see src/anim/traces.ts): the prints of wet, oily and dusty feet, the scores under
 * something heavy that has slid, and a tyre's rubber. One instanced mesh for all of them, laid flat on the ground as it
 * is, the oldest taken up for the next once there are `STAINS.marks`. A mark only makes what's under it so much darker
 * or paler (the picture times its tone), so it needs no light of its own: it's lit, shaded and rained on as the stones
 * it's on are, in any light. The fighters' alpha is left as it is (as `OVER_FIGHTERS` does). One is always drawn, at no
 * size, so its shader's ready before the first.
 */
export class GroundMarks {
	readonly mesh: THREE.InstancedMesh;
	private readonly clock = uniform(0);
	/**
	 * Each one's half length and width, shape and number (`Mark.seed`); its tone and how much of it; and when it was laid,
	 * how long it lasts (0: it stays), how far along its slide it is (`Mark.run`), and whether it's up on a pavement (1):
	 * it stops at the edge of that.
	 */
	private readonly shape: THREE.InstancedBufferAttribute;
	private readonly tone: THREE.InstancedBufferAttribute;
	private readonly times: THREE.InstancedBufferAttribute;
	/** Where each lies (x, z), and which way it goes. */
	private readonly at = new Float32Array(STAINS.marks * 3);
	private next = 0;
	private used = 0;
	private ground = -1;
	private readonly m = new THREE.Matrix4();
	private readonly p = new THREE.Vector3();
	private readonly n = new THREE.Vector3();
	private readonly s = new THREE.Vector3();
	private readonly q = new THREE.Quaternion();
	private readonly turn = new THREE.Quaternion();
	private static readonly UP = new THREE.Vector3(0, 1, 0);
	private static readonly NONE = new THREE.Matrix4().makeScale(0, 0, 0);

	constructor() {
		const geometry = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
		const told = (name: string, size: number) => {
			const a = new THREE.InstancedBufferAttribute(new Float32Array(STAINS.marks * size), size);
			geometry.setAttribute(name, a);
			return a;
		};
		this.shape = told("markShape", 4);
		this.tone = told("markTone", 4);
		this.times = told("markTimes", 4);
		this.mesh = new THREE.InstancedMesh(geometry, this.material(), STAINS.marks);
		for (let i = 0; i < STAINS.marks; i++) this.mesh.setMatrixAt(i, GroundMarks.NONE);
		this.mesh.count = 1;
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 1;
		this.mesh.name = "marks on the ground";
	}

	private material(): THREE.Material {
		const m = new THREE.MeshBasicNodeMaterial({
			transparent: true,
			depthWrite: false,
			polygonOffset: true,
			polygonOffsetFactor: -2,
			// (What's there, times the mark's colour; and its alpha as it was.)
			blending: THREE.CustomBlending,
			blendSrc: THREE.DstColorFactor,
			blendDst: THREE.ZeroFactor,
			blendSrcAlpha: THREE.ZeroFactor,
			blendDstAlpha: THREE.OneFactor,
		});
		m.name = "marks on the ground";
		m.fog = false;
		const told = attribute<"vec4">("markShape", "vec4");
		const tone = varying(attribute<"vec4">("markTone", "vec4"));
		const times = attribute<"vec4">("markTimes", "vec4");
		const wide = varying(told.y);
		const shape = varying(told.z);
		const seed = varying(told.w);
		// Along it (toward the toe) and across it, from -1 to 1; and along it in metres.
		const y = varying(positionGeometry.z);
		const x = varying(positionGeometry.x);
		const run = varying(positionGeometry.z.mul(told.x).add(times.z));
		const noise = noiseTexture();
		// The ground's own unevenness, which it's thin over.
		const uneven = texture(noise, vec2(positionWorld.x, positionWorld.z).mul(1.7)).g;

		// A sole: the heel, the ball of the foot (nearer the inside of it), and the outside edge that joins them, cut
		// across by its tread. (Facing along it, a left foot's inside is on the -x side.)
		const isSole = step(shape, 1.5);
		const inner = x.mul(step(shape, 0.5).mul(-2).add(1));
		const round = (cx: number, cy: number, w: number, h: number) =>
			float(1).sub(vec2(inner.sub(cx).div(w), y.sub(cy).div(h)).length());
		const joined = float(1).sub(vec2(inner.add(0.42).abs().sub(0.1).max(0).div(0.34), y.add(0.12).div(0.5)).length());
		const pressed = round(-0.06, -0.62, 0.74, 0.38)
			.max(round(0.03, 0.4, 0.94, 0.6))
			.max(joined);
		const tread = smoothstep(0.1, 0.3, y.mul(6.5).add(inner.abs().mul(0.5)).fract().sub(0.5).abs());
		const sole = smoothstep(0, 0.16, pressed).mul(tread.mul(0.7).add(0.3));

		// Scores: lines along it, each as deep and as long as it happened to bite. Rubber: a band, ribbed by the tread.
		const across = x.mul(wide);
		const lines = texture(noise, vec2(across.mul(4.6).add(seed), run.mul(0.07).add(seed.mul(3.1)))).g;
		const scores = smoothstep(0.54, 0.6, lines).mul(float(1).sub(x.abs().pow(3)));
		const ribs = smoothstep(0.08, 0.2, x.mul(2.2).add(0.5).fract().sub(0.5).abs());
		const rubber = smoothstep(1, 0.75, x.abs()).mul(ribs.mul(0.55).add(0.45));
		const there = mix(mix(scores, rubber, step(2.5, shape)), sole, isSole);

		// Less and less of it as it wears off, or dries: thin first where the ground's uneven.
		const age = this.clock.sub(times.x).div(times.y.max(0.001));
		const left = varying(tone.w.mul(float(1).sub(smoothstep(DRIES, 1, age).mul(step(0.001, times.y)))));
		const patchy = smoothstep(float(0.62).sub(left.mul(0.6)), float(0.78).sub(left.mul(0.3)), uneven.add(0.18));
		const far = smoothstep(SEEN[0], SEEN[1], cameraPosition.sub(positionWorld).length());
		const over = varying(times.w).mul(onRoad(positionWorld.xz));
		const much = there.mul(patchy).mul(left).mul(float(1).sub(far)).mul(float(1).sub(over)).clamp();
		m.colorNode = vec4(mix(vec3(1), tone.xyz, much), 1);
		return m;
	}

	/** Lay a mark on the ground (`dark`: on the roads' dark setts, not paler stone). */
	lay(mark: Mark, dark: boolean, terrain: Terrain): void {
		const i = this.next;
		this.next = (i + 1) % STAINS.marks;
		this.used = Math.max(this.used, i + 1);
		const tone = STAINS.tones[mark.of];
		const [r, g, b] = dark ? tone.road : tone.pale;
		const now = this.clock.value as number;
		this.shape.setXYZW(i, mark.long, mark.wide, SHAPES[mark.shape], mark.seed);
		this.tone.setXYZW(i, r, g, b, tone.much * mark.much);
		const up = terrain.levels?.highAt(mark.x, mark.z) ? 1 : 0;
		this.times.setXYZW(i, now, Number.isFinite(mark.lasts) ? mark.lasts : 0, mark.run, up);
		this.at.set([mark.x, mark.z, mark.yaw], i * 3);
		for (const a of [this.shape, this.tone, this.times]) changed(a, i, 1);
		this.set(i, terrain);
		changed(this.mesh.instanceMatrix, i, 1);
		this.mesh.count = this.used;
	}

	/** Dust has settled over what's there: `much` of it (0..1) at a point, out as far as `reach`. */
	cover(x: number, z: number, reach: number, much: number): void {
		for (let i = 0; i < this.used; i++) {
			const d = Math.hypot((this.at[i * 3] as number) - x, (this.at[i * 3 + 1] as number) - z) / reach;
			if (d >= 1) continue;
			this.tone.setW(i, this.tone.getW(i) * (1 - much * (1 - d * d)));
			changed(this.tone, i, 1);
		}
	}

	/** On by `dt` seconds, and down onto the ground as it is now. */
	update(dt: number, terrain: Terrain | null): void {
		this.clock.value = (this.clock.value as number) + dt;
		if (!terrain || terrain.version === this.ground || this.used === 0) return;
		this.ground = terrain.version;
		for (let i = 0; i < this.used; i++) this.set(i, terrain);
		changed(this.mesh.instanceMatrix, 0, this.used);
	}

	/** One of them, flat on the ground where it lies (as that's been dug: a kerb is a step, not a slope). */
	private set(i: number, terrain: Terrain): void {
		const [x, z, yaw] = this.at.subarray(i * 3, i * 3 + 3) as unknown as [number, number, number];
		const d = 0.1;
		const slope = (dx: number, dz: number) => (terrain.dugAt(x + dx, z + dz) - terrain.dugAt(x - dx, z - dz)) / (2 * d);
		this.n.set(-slope(d, 0), 1, -slope(0, d)).normalize();
		this.q.setFromUnitVectors(GroundMarks.UP, this.n).multiply(this.turn.setFromAxisAngle(GroundMarks.UP, yaw));
		this.p.set(x, terrain.heightAt(x, z) + OVER, z);
		this.m.compose(this.p, this.q, this.s.set(this.shape.getY(i), 1, this.shape.getX(i)));
		this.mesh.setMatrixAt(i, this.m);
	}

	/** How many there are (for tests). */
	get count(): number {
		return this.used;
	}

	/** Clean ground (a new fight). */
	reset(): void {
		for (let i = 0; i < this.used; i++) this.mesh.setMatrixAt(i, GroundMarks.NONE);
		if (this.used > 0) changed(this.mesh.instanceMatrix, 0, this.used);
		this.next = 0;
		this.used = 0;
		this.mesh.count = 1;
		this.clock.value = 0;
	}

	/** Those there are now, to be put back so. */
	asItIs(): PutBack {
		const all = [this.shape, this.tone, this.times, this.mesh.instanceMatrix];
		const arrays = keptArrays([...all.map((a) => a.array as Float32Array), this.at]);
		const { next, used } = this;
		const clock = this.clock.value as number;
		return () => {
			arrays();
			this.next = next;
			this.used = used;
			this.clock.value = clock;
			this.mesh.count = Math.max(1, used);
			for (const a of all) changed(a, 0, STAINS.marks);
		};
	}

	/** All of them drawn (at no size): for warming up. */
	showExtras(on: boolean): void {
		this.mesh.count = on ? STAINS.marks : Math.max(1, this.used);
	}
}
