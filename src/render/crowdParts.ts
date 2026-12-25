import * as THREE from "three/webgpu";
import { IN_FULL } from "./crowdDetail";
import { addFabricAttributes, FABRIC, fabricOf, faceOf, type Look } from "./crowdMaterial";
import { changed } from "./uploads";

/** So many of one shape, laid afresh each frame from the first on: as many are drawn, and sent, as were laid. */
export class Row {
	/** How many have been laid. */
	count = 0;

	constructor(readonly mesh: THREE.InstancedMesh) {
		mesh.frustumCulled = false;
		mesh.count = 0;
		mesh.visible = false;
	}

	/** One more of it, here. Returns which of them it is. */
	add(at: Readonly<THREE.Matrix4>): number {
		at.toArray(this.mesh.instanceMatrix.array, this.count * 16);
		return this.count++;
	}

	/** That's all of them for this frame. (With none it isn't drawn at all.) */
	fill(): void {
		this.mesh.count = this.count;
		this.mesh.visible = this.count > 0;
		if (this.count > 0) changed(this.mesh.instanceMatrix, 0, this.count);
	}

	/** The one in this place, as it's drawn (for tests). */
	placed(place: number): Placed {
		const at = new THREE.Matrix4();
		this.mesh.getMatrixAt(place, at);
		return { shape: this.mesh.geometry, place, at };
	}

	/** Drawn, however few there are of it (`on`), and as it was again: for warming up. */
	showExtras(on: boolean): void {
		this.mesh.count = on ? Math.max(1, this.count) : this.count;
		this.mesh.visible = on || this.count > 0;
	}
}

/** Where a part of somebody's drawn (for tests): which shape, which instance of it (-1: none), and where that is. */
export interface Placed {
	shape: THREE.BufferGeometry;
	place: number;
	at: THREE.Matrix4;
}

/** One shape of a part: who's where in it, and as they looked when they were put there. */
class Shape extends Row {
	readonly who: Int16Array;
	/** (By `Part.made`.) */
	readonly has: Int32Array;
	/** The places whose looks the card hasn't had. */
	private from = Number.POSITIVE_INFINITY;
	private to = 0;

	constructor(
		mesh: THREE.InstancedMesh,
		private readonly looks: THREE.InterleavedBuffer | THREE.InstancedBufferAttribute,
	) {
		super(mesh);
		this.who = new Int16Array(looks.count).fill(-1);
		this.has = new Int32Array(looks.count).fill(-1);
	}

	/** What's in this place looks like this (`each` numbers from `at`). */
	wear(place: number, of: Float32Array, at: number, each: number): void {
		const to = this.looks.array as Float32Array;
		for (let n = 0; n < each; n++) to[place * each + n] = of[at + n] as number;
		this.from = Math.min(this.from, place);
		this.to = Math.max(this.to, place + 1);
	}

	override fill(): void {
		super.fill();
		if (this.to <= this.from) return;
		changed(this.looks, this.from, this.to - this.from);
		this.from = Number.POSITIVE_INFINITY;
		this.to = 0;
	}
}

/**
 * One part of people (a forearm, a coat's skirt, one kind of hair) for everybody who has it: an instanced mesh of it in
 * full, and one of it simply (`crowdFar`) for whoever's small in the picture.
 *
 * Both are laid afresh each frame with whoever's to be drawn, from the first instance on (`empty`, `put`, `fill`): so
 * nobody's ever in both, or left where they were in either. How each person looks is kept here, by who they are, and
 * goes with them: it's written into the place they're put in only when that isn't who was there last, looking the same.
 */
export class Part {
	/** Simply and in full; or the one shape there is of it, for both. */
	private readonly shapes: readonly Shape[];
	/** How each person looks: so many numbers each, and which making of anyone's look that was. */
	private readonly looks: Float32Array;
	private readonly each: number;
	private readonly made: Int32Array;
	private makings = 0;

	/**
	 * @param shapes the part in full; and simply, if it's worth it
	 * @param people how many people there can be, and how many of it each of them has
	 */
	constructor(
		[full, simple]: readonly [THREE.BufferGeometry, THREE.BufferGeometry?],
		material: THREE.Material,
		gritty: boolean,
		people: number,
		has: 1 | 2,
	) {
		this.each = gritty ? FABRIC : 3;
		this.looks = new Float32Array(people * this.each);
		this.made = new Int32Array(people);
		this.shapes = (simple ? [simple, full] : [full]).map((geometry) => {
			const looks = gritty ? addFabricAttributes(geometry, people * has) : null;
			const mesh = new THREE.InstancedMesh(geometry, material, people * has);
			if (looks) return new Shape(mesh, looks);
			mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(people * has * 3), 3);
			return new Shape(mesh, mesh.instanceColor);
		});
	}

	get meshes(): THREE.InstancedMesh[] {
		return this.shapes.map((s) => s.mesh);
	}

	/** What theirs is like: what it's made of (the gritty look), or its colour. */
	dress(who: number, look: Readonly<Look> | Readonly<THREE.Color>): void {
		if (look instanceof THREE.Color) look.toArray(this.looks, who * this.each);
		else fabricOf(look as Look, this.looks, who * this.each);
		this.made[who] = ++this.makings;
	}

	/** How their face is, on a head: how open their mouth is and how far shut their eyes, each 0 to 1. */
	face(who: number, mouth: number, lids: number): void {
		faceOf(this.looks, who * this.each, mouth, lids);
		this.made[who] = ++this.makings;
	}

	/** Nobody's in it yet, this frame. */
	empty(): void {
		for (const s of this.shapes) s.count = 0;
	}

	/** Theirs is here, drawn so (`SIMPLY` or `IN_FULL`). */
	put(who: number, as: number, at: Readonly<THREE.Matrix4>): void {
		const s = this.shapes[as === IN_FULL ? this.shapes.length - 1 : 0] as Shape;
		const place = s.add(at);
		s.who[place] = who;
		const made = this.made[who] as number;
		if (s.has[place] === made) return;
		s.has[place] = made;
		s.wear(place, this.looks, who * this.each, this.each);
	}

	/** Everybody who's in it this frame has been put there. */
	fill(): void {
		for (const s of this.shapes) s.fill();
	}

	/** Every shape of it drawn (`on`), and as they were again: for warming up. */
	showExtras(on: boolean): void {
		for (const s of this.shapes) s.showExtras(on);
	}

	/** The shape of it in full (for tests). */
	get full(): THREE.BufferGeometry {
		return (this.shapes.at(-1) as Shape).mesh.geometry;
	}

	/** Where theirs are drawn (for tests): all of them, whichever shape they're in. */
	of(who: number): Placed[] {
		const there = (s: Shape) => [...s.who.subarray(0, s.count).keys()].filter((place) => s.who[place] === who);
		return this.shapes.flatMap((s) => there(s).map((place) => s.placed(place)));
	}
}
