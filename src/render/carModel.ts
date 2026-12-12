import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { INK, outline } from "./outline";

/**
 * A car drawn from simple shapes that shows its damage.
 *
 * Damage builds up two ways. Each hit leaves a dent where it landed (the
 * nearest bodywork pushed in, more the harder the hit). And the car's
 * overall state follows its health: panels buckle, the roof sags, the
 * glass cracks then shatters, the paint scuffs, the lights die. Wrecked, it
 * is charred, crushed, sits on flat tyres and smokes. Heavy hits knock bits
 * of bodywork flying.
 *
 * Purely visual: the simulation only knows the car's health.
 */

interface Panel {
	mesh: THREE.Mesh;
	/** Resting vertex positions, and each vertex's accumulated dent. */
	base: Float32Array;
	dent: Float32Array;
	half: THREE.Vector3;
	/** Sags as the car is crushed (the cabin and roof). */
	sags: boolean;
	/** The whole part this is a piece of (see `part`): where its middle is along the car, and half its length. */
	middle: number;
	reach: number;
}

interface Shard {
	mesh: THREE.Mesh;
	vel: THREE.Vector3;
	spin: THREE.Vector3;
	age: number;
}

interface Puff {
	sprite: THREE.Sprite;
	age: number;
	life: number;
	drift: THREE.Vector3;
}

/** The deepest any spot can be pushed in, however often it's hit (m). */
const MAX_DENT = 0.3;
const WRECKED_PAINT = new THREE.Color(0x231f1c);
const SCUFFED = new THREE.Color(0x5b534c);

/** A repeatable pseudo-random value in [-1, 1] for a position, so duplicate vertices move together. */
function hash(x: number, y: number, z: number, k: number): number {
	const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + k * 19.19) * 43758.5453;
	return (s - Math.floor(s)) * 2 - 1;
}

function canvasTexture(size: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	paint(canvas.getContext("2d") as CanvasRenderingContext2D);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	return tex;
}

/** Cracks spreading from a few impact points; more and denser when shattered. */
function crackTexture(shattered: boolean): THREE.CanvasTexture {
	return canvasTexture(256, (g) => {
		g.fillStyle = "#24303c";
		g.fillRect(0, 0, 256, 256);
		let seed = shattered ? 17 : 5;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		g.strokeStyle = shattered ? "rgba(225,235,245,0.85)" : "rgba(210,225,240,0.7)";
		const centres = shattered ? 6 : 2;
		for (let c = 0; c < centres; c++) {
			const cx = 30 + rand() * 196;
			const cy = 30 + rand() * 196;
			const rays = shattered ? 14 : 9;
			for (let r = 0; r < rays; r++) {
				let a = (r / rays) * Math.PI * 2 + rand() * 0.3;
				let x = cx;
				let y = cy;
				g.lineWidth = 1.5;
				g.beginPath();
				g.moveTo(x, y);
				for (let s = 0; s < 6; s++) {
					a += (rand() - 0.5) * 0.6;
					x += Math.cos(a) * (8 + rand() * 14);
					y += Math.sin(a) * (8 + rand() * 14);
					g.lineTo(x, y);
				}
				g.stroke();
			}
			// Rings round the impact.
			for (const radius of shattered ? [10, 22, 36] : [12]) {
				g.beginPath();
				g.arc(cx, cy, radius, 0, Math.PI * 2);
				g.stroke();
			}
		}
		if (shattered) {
			// Holes where the glass fell out.
			g.fillStyle = "rgba(8,10,12,0.9)";
			for (let i = 0; i < 5; i++) {
				g.beginPath();
				g.arc(rand() * 256, rand() * 256, 10 + rand() * 18, 0, Math.PI * 2);
				g.fill();
			}
		}
	});
}

let smokeTex: THREE.CanvasTexture | null = null;
function smokeTexture(): THREE.CanvasTexture {
	smokeTex ??= canvasTexture(64, (g) => {
		const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
		grad.addColorStop(0, "rgba(58,55,52,0.9)");
		grad.addColorStop(0.6, "rgba(58,55,52,0.45)");
		grad.addColorStop(1, "rgba(70,66,62,0)");
		g.fillStyle = grad;
		g.fillRect(0, 0, 64, 64);
	});
	return smokeTex;
}

let cracked: THREE.CanvasTexture | null = null;
let shattered: THREE.CanvasTexture | null = null;
function crackedGlass(): THREE.CanvasTexture {
	if (!cracked) cracked = crackTexture(false);
	return cracked;
}
function shatteredGlass(): THREE.CanvasTexture {
	if (!shattered) shattered = crackTexture(true);
	return shattered;
}

export class CarModel {
	readonly root = new THREE.Group();
	/**
	 * The car is built in two: everything ahead of its middle, and everything
	 * behind. Whole, the two sit together and it is one car; cut in two by a
	 * tear-through dash (`slice`), they come apart.
	 */
	private readonly front = new THREE.Group();
	private readonly rear = new THREE.Group();
	/** How far apart the two halves are, 0 (whole) to 1, where that's heading, and which way they've slewed. */
	private apart = 0;
	private cut = 0;
	private slew = 1;
	private readonly panels: Panel[] = [];
	private readonly paint: THREE.MeshStandardMaterial;
	private readonly baseColor: THREE.Color;
	private readonly glass: THREE.MeshStandardMaterial;
	private readonly lights: THREE.MeshStandardMaterial;
	private readonly wheels: THREE.Mesh[] = [];
	private readonly shards: Shard[] = [];
	private readonly puffs: Puff[] = [];
	private readonly sparePuffs: THREE.Sprite[] = [];
	private level = -1;
	private smokeClock = 0;
	/** Heights in the car's frame: the top of the body, and the top of the roof. */
	private readonly belt: number;
	private readonly roofTop: number;
	private readonly v = new THREE.Vector3();
	private readonly local = new THREE.Vector3();

	/** On fire (wrecked, and about to blow up): flames pour off it. */
	burning = false;

	/** @param long a van: the cabin runs most of its length */
	constructor(
		color: number,
		private readonly h: Vec3,
		tyre: THREE.Material,
		long = false,
	) {
		this.belt = h.y * 0.275;
		this.roofTop = h.y * 1.02 + 0.03;
		this.baseColor = new THREE.Color(color);
		this.paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.4 });
		this.glass = new THREE.MeshStandardMaterial({ color: 0x24303c, roughness: 0.15, metalness: 0.3 });
		this.lights = new THREE.MeshStandardMaterial({ color: 0xfff4c2, emissive: 0xffe9a0, emissiveIntensity: 1.2 });
		this.root.add(this.front, this.rear);
		this.part(h.x * 2, h.y * 1.05, h.z * 2, [10, 5, 20], this.paint, false, -h.y * 0.25, 0);
		const cabinLength = long ? 1.5 : 1.05;
		const cabinAt = long ? -0.22 : -0.08;
		this.part(
			h.x * 1.78,
			h.y * 0.8,
			h.z * cabinLength,
			[8, 5, 10],
			long ? this.paint : this.glass,
			true,
			h.y * 0.62,
			h.z * cabinAt,
		);
		this.part(h.x * 1.8, 0.06, h.z * (cabinLength - 0.05), [8, 1, 10], this.paint, true, h.y * 1.02, h.z * cabinAt);
		if (long) {
			// A van's windscreen and side windows, on the front of its box.
			const screen = this.add(new THREE.Mesh(new THREE.BoxGeometry(h.x * 1.6, h.y * 0.5, 0.04), this.glass), true);
			screen.position.set(0, h.y * 0.66, h.z * (cabinAt + cabinLength / 2) + 0.02);
		}
		for (const [sx, sz] of [
			[1, 1],
			[-1, 1],
			[1, -1],
			[-1, -1],
		] as const) {
			const wheel = this.add(new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 14), tyre), sz > 0);
			outline(wheel, 0.02);
			wheel.rotation.z = Math.PI / 2;
			wheel.position.set(sx * (h.x - 0.08), -h.y + 0.36, sz * h.z * 0.62);
			this.wheels.push(wheel);
		}
		for (const sx of [1, -1]) {
			const lamp = this.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.05), this.lights), true);
			lamp.position.set(sx * h.x * 0.6, -h.y * 0.05, h.z + 0.01);
		}
	}

	/**
	 * Cut in two across the middle (or whole again): the halves ease apart,
	 * each dropping its cut end to the road and slewing a little, `side` (+1
	 * or −1) saying which way.
	 */
	slice(on: boolean, side = 1): void {
		if (on && this.cut === 0) this.slew = side;
		this.cut = on ? 1 : 0;
		if (!on && this.apart !== 0) {
			this.apart = 0;
			this.sit();
		}
	}

	/** Put the two halves where they are for how far apart they've come. */
	private sit(): void {
		const a = this.apart * this.apart * (3 - 2 * this.apart);
		// Each half pivots on its own axle, so its cut end goes down and its wheels stay on the road.
		const axle = this.h.z * 0.62;
		const tip = 0.1 * a;
		this.front.rotation.set(-tip, 0.14 * this.slew * a, 0.03 * a);
		this.front.position.set(0.14 * this.slew * a, axle * Math.sin(-tip), 0.26 * a);
		this.rear.rotation.set(tip, 0.1 * this.slew * a, -0.04 * a);
		this.rear.position.set(-0.1 * this.slew * a, -axle * Math.sin(tip), -0.26 * a);
	}

	/** How damaged it looks, 0 (as new) to 1 (wrecked). */
	get damage(): number {
		return Math.max(0, this.level);
	}

	/** Overall damage, 0 (as new) to 1 (wrecked), from the car's health. */
	setDamage(level: number): void {
		const d = Math.min(1, Math.max(0, level));
		if (Math.abs(d - this.level) < 1e-4) return;
		this.level = d;
		const wrecked = d >= 1;
		// Paint: scuffed with damage, charred when wrecked.
		this.paint.color.copy(this.baseColor).lerp(SCUFFED, d * 0.45);
		if (wrecked) this.paint.color.copy(WRECKED_PAINT);
		this.paint.roughness = 0.35 + 0.5 * d;
		this.paint.metalness = 0.4 * (1 - d);
		// Glass: cracked, then shattered.
		const glassMap = d >= 0.7 ? shatteredGlass() : d >= 0.3 ? crackedGlass() : null;
		if (this.glass.map !== glassMap) {
			this.glass.map = glassMap;
			this.glass.color.set(glassMap ? 0xffffff : 0x24303c);
			this.glass.needsUpdate = true;
		}
		// Lights die.
		this.lights.emissiveIntensity = d >= 0.55 ? 0 : 1.2;
		this.lights.color.set(d >= 0.55 ? 0x3a3a3a : 0xfff4c2);
		// Flat tyres on a wreck.
		for (const w of this.wheels) {
			w.scale.set(1, wrecked ? 0.75 : 1, wrecked ? 1.15 : 1);
			w.position.y = -this.h.y + (wrecked ? 0.27 : 0.36);
		}
		this.reshape();
	}

	/** A hit at a world point: the nearest bodywork is pushed in round it. Heavy hits knock bits off. */
	dent(at: Vec3, strength: number): void {
		this.root.updateMatrixWorld(true);
		const reach = 0.95;
		const depth = 0.1 + 0.26 * strength;
		for (const p of this.panels) {
			this.local.set(at.x, at.y, at.z);
			p.mesh.worldToLocal(this.local);
			// The point on this panel's surface nearest the hit.
			const s = this.local.clone().clamp(p.half.clone().negate(), p.half);
			const gap = s.distanceTo(this.local);
			if (gap > reach) continue;
			// Which face it's on: push in along that face's normal.
			const ax = p.half.x - Math.abs(s.x);
			const ay = p.half.y - Math.abs(s.y);
			const az = p.half.z - Math.abs(s.z);
			const n = new THREE.Vector3();
			if (ax <= ay && ax <= az) n.x = Math.sign(s.x || 1);
			else if (ay <= az) n.y = Math.sign(s.y || 1);
			else n.z = Math.sign(s.z || 1);
			const falloffAt = Math.max(0, 1 - gap / reach);
			for (let v = 0; v < p.base.length; v += 3) {
				this.v.set(p.base[v] as number, p.base[v + 1] as number, p.base[v + 2] as number);
				const d = this.v.distanceTo(s);
				if (d > reach) continue;
				const k = (1 - d / reach) ** 2 * depth * falloffAt;
				let dx = (p.dent[v] as number) - n.x * k;
				let dy = (p.dent[v + 1] as number) - n.y * k - k * 0.15;
				let dz = (p.dent[v + 2] as number) - n.z * k;
				// Repeated hits deepen a dent, but only so far: bodywork crumples, it doesn't fold in half.
				const len = Math.hypot(dx, dy, dz);
				if (len > MAX_DENT) {
					dx *= MAX_DENT / len;
					dy *= MAX_DENT / len;
					dz *= MAX_DENT / len;
				}
				p.dent[v] = dx;
				p.dent[v + 1] = dy;
				p.dent[v + 2] = dz;
			}
		}
		this.reshape();
		if (strength > 0.45) this.knockOff(at, strength);
	}

	/** Bits flying, smoke rising, and its halves coming apart if it's been cut. */
	update(dt: number): void {
		if (this.apart !== this.cut && dt > 0) {
			this.apart += (this.cut - this.apart) * (1 - Math.exp(-9 * dt));
			if (Math.abs(this.cut - this.apart) < 0.005) this.apart = this.cut;
			this.sit();
		}
		for (const s of this.shards) {
			s.age += dt;
			s.vel.y -= 9.8 * dt;
			s.mesh.position.addScaledVector(s.vel, dt);
			if (s.mesh.position.y < 0.03) {
				s.mesh.position.y = 0.03;
				s.vel.multiplyScalar(0.3);
				s.vel.y = Math.abs(s.vel.y) * 0.2;
				s.spin.multiplyScalar(0.5);
			}
			s.mesh.rotation.x += s.spin.x * dt;
			s.mesh.rotation.y += s.spin.y * dt;
			s.mesh.rotation.z += s.spin.z * dt;
			const fade = Math.max(0, 1 - Math.max(0, s.age - 2.5) / 1);
			s.mesh.scale.setScalar(fade);
		}
		for (const s of this.shards.filter((x) => x.age > 3.5)) {
			s.mesh.parent?.remove(s.mesh);
			s.mesh.geometry.dispose();
		}
		this.shards.splice(0, this.shards.length, ...this.shards.filter((x) => x.age <= 3.5));

		// Smoke from the engine: a wisp when badly damaged, a column when wrecked.
		if ((this.level >= 0.6 || this.burning) && dt > 0) {
			this.smokeClock -= dt;
			if (this.smokeClock <= 0) {
				this.smokeClock = this.burning ? 0.035 : this.level >= 1 ? 0.09 : 0.35;
				this.puff();
			}
		}
		for (const p of this.puffs) {
			p.age += dt;
			const t = p.age / p.life;
			p.sprite.position.addScaledVector(p.drift, dt);
			p.sprite.scale.setScalar(0.8 + 2.6 * t);
			(p.sprite.material as THREE.SpriteMaterial).opacity = 0.9 * (1 - t);
		}
		for (const p of this.puffs) {
			if (p.age < p.life) continue;
			// (Kept to be the next puff: making sprites mid-fight stalls it.)
			p.sprite.visible = false;
			this.sparePuffs.push(p.sprite);
		}
		this.puffs.splice(0, this.puffs.length, ...this.puffs.filter((x) => x.age < x.life));
	}

	/** As new again, for the next fight: no dents, no bits on the road, no smoke. */
	reset(): void {
		for (const p of this.panels) p.dent.fill(0);
		for (const s of this.shards) {
			s.mesh.parent?.remove(s.mesh);
			s.mesh.geometry.dispose();
		}
		this.shards.length = 0;
		for (const p of this.puffs) {
			p.sprite.visible = false;
			this.sparePuffs.push(p.sprite);
		}
		this.puffs.length = 0;
		this.smokeClock = 0;
		this.burning = false;
		this.cut = 0;
		this.apart = 0;
		this.sit();
		this.level = -1;
		this.setDamage(0);
	}

	/** Shards and smoke live in the world, not on the car (they mustn't move with it). */
	attachLoose(world: THREE.Object3D): void {
		this.loose = world;
	}

	private loose: THREE.Object3D | null = null;

	private puff(): void {
		if (!this.loose || this.puffs.length > (this.burning ? 60 : 40)) return;
		const sprite =
			this.sparePuffs.pop() ??
			new THREE.Sprite(
				new THREE.SpriteMaterial({ map: smokeTexture(), transparent: true, depthWrite: false, opacity: 0.75 }),
			);
		sprite.visible = true;
		// Flames while it burns (bright, and gone quickly); smoke otherwise.
		const flame = this.burning && Math.random() < 0.75;
		(sprite.material as THREE.SpriteMaterial).color.setHex(
			flame ? (Math.random() < 0.5 ? 0xffb02e : 0xff5a1f) : 0xffffff,
		);
		// From under the bonnet.
		this.v.set((Math.random() - 0.5) * this.h.x, this.h.y * 0.4, this.h.z * 0.6);
		this.root.localToWorld(this.v);
		sprite.position.copy(this.v);
		sprite.scale.setScalar(0.5);
		if (sprite.parent !== this.loose) this.loose.add(sprite);
		this.puffs.push({
			sprite,
			age: 0,
			life: flame ? 0.35 + Math.random() * 0.3 : 2.2 + Math.random() * 1.2,
			drift: new THREE.Vector3((Math.random() - 0.5) * 0.4, 1.1 + Math.random() * 0.5, (Math.random() - 0.5) * 0.4),
		});
	}

	/** A heavy hit knocks a bit of bodywork off. */
	private knockOff(at: Vec3, strength: number): void {
		if (!this.loose) return;
		const count = strength > 0.8 ? 3 : strength > 0.6 ? 2 : 1;
		for (let i = 0; i < count; i++) {
			const mesh = new THREE.Mesh(
				new THREE.BoxGeometry(0.25 + Math.random() * 0.35, 0.03, 0.2 + Math.random() * 0.3),
				i === 0 ? this.paint : this.glass,
			);
			// (Lit and shadowed exactly as the panels are, so a shard needs no shader of its own.)
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			mesh.position.set(at.x, at.y, at.z);
			this.loose.add(mesh);
			this.shards.push({
				mesh,
				vel: new THREE.Vector3((Math.random() - 0.5) * 6, 2 + Math.random() * 3, (Math.random() - 0.5) * 6),
				spin: new THREE.Vector3(Math.random() * 12, Math.random() * 12, Math.random() * 12),
				age: 0,
			});
		}
	}

	/** Every panel's shape: resting shape, plus its dents, plus the overall crumple for the damage level. */
	private reshape(): void {
		const d = Math.max(0, this.level);
		const wrecked = d >= 1;
		for (const [pi, p] of this.panels.entries()) {
			const pos = p.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
			for (let v = 0, i = 0; v < p.base.length; v += 3, i++) {
				const bx = p.base[v] as number;
				const by = p.base[v + 1] as number;
				const bz = p.base[v + 2] as number;
				// Buckling: a little wrinkle everywhere, growing with the damage (never more than a thin panel can take).
				const wrinkle = 0.07 * d;
				let x = bx + hash(bx, by, bz, pi) * wrinkle * Math.min(1, p.half.x / 0.2);
				let y = by + hash(bz, bx, by, pi + 3) * wrinkle * Math.min(1, p.half.y / 0.2);
				let z = bz + hash(by, bz, bx, pi + 7) * wrinkle * Math.min(1, p.half.z / 0.2);
				// The roof and the top of the cabin are pushed down, most in the middle; crushed when wrecked.
				if (p.sags) {
					const height = p.mesh.position.y + by;
					const up = Math.min(1, Math.max(0, (height - this.belt) / (this.roofTop - this.belt)));
					const middle = 1 - Math.min(1, Math.abs(bx) / p.half.x) * 0.5;
					y -= (d * d * 0.18 + (wrecked ? 0.2 : 0)) * middle * up;
				}
				// Crumpled ends (the ends of the car: not where its two halves meet).
				const along = p.mesh.position.z + bz - p.middle;
				if (Math.abs(along) > p.reach * 0.75) z -= Math.sign(along) * d * 0.12;
				x += p.dent[v] as number;
				y += p.dent[v + 1] as number;
				z += p.dent[v + 2] as number;
				pos.setXYZ(i, x, y, z);
			}
			pos.needsUpdate = true;
			p.mesh.geometry.computeVertexNormals();
		}
	}

	/**
	 * A part of the bodywork (a box `length` long, its middle `at` along the
	 * car and `y` up it), built as a piece ahead of the car's middle and a
	 * piece behind, which meet there.
	 */
	private part(
		width: number,
		height: number,
		length: number,
		segments: readonly [number, number, number],
		material: THREE.Material,
		sags: boolean,
		y: number,
		at: number,
	): void {
		const from = at - length / 2;
		const to = at + length / 2;
		for (const [z0, z1, ahead] of [
			[Math.max(from, 0), to, true],
			[from, Math.min(to, 0), false],
		] as const) {
			const piece = z1 - z0;
			if (piece < 0.02) continue;
			const along = Math.max(1, Math.round((segments[2] * piece) / length));
			const geo = new THREE.BoxGeometry(width, height, piece, segments[0], segments[1], along);
			const mesh = this.panel(geo, material, sags, ahead, at, length / 2);
			mesh.position.set(0, y, (z0 + z1) / 2);
		}
	}

	private panel(
		geo: THREE.BoxGeometry,
		material: THREE.Material,
		sags: boolean,
		ahead: boolean,
		middle: number,
		reach: number,
	): THREE.Mesh {
		const mesh = this.add(new THREE.Mesh(geo, material), ahead);
		// Its ink outline shares the panel's own shape (so it dents with it), drawn a touch bigger.
		const line = new THREE.Mesh(geo, INK);
		const p0 = geo.parameters;
		line.scale.set(1 + 0.05 / p0.width, 1 + 0.05 / p0.height, 1 + 0.05 / p0.depth);
		mesh.add(line);
		const base = Float32Array.from((geo.getAttribute("position") as THREE.BufferAttribute).array);
		const p = geo.parameters;
		this.panels.push({
			mesh,
			base,
			dent: new Float32Array(base.length),
			half: new THREE.Vector3(p.width / 2, p.height / 2, p.depth / 2),
			sags,
			middle,
			reach,
		});
		return mesh;
	}

	/** Add a piece to the half of the car it belongs to. */
	private add(m: THREE.Mesh, ahead: boolean): THREE.Mesh {
		m.castShadow = true;
		m.receiveShadow = true;
		(ahead ? this.front : this.rear).add(m);
		return m;
	}
}
