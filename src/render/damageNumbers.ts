import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { markSize } from "./fightCamera";

/** Part of the screen, as shares of it from its top left. */
export interface ScreenBox {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/**
 * How far across the screen a number goes (its middle: `x`, `y`, and half its size; all as shares of the screen) so as
 * not to be behind anything written there: over to the side of it that's nearer the middle.
 */
export function besideWriting(
	x: number,
	y: number,
	halfX: number,
	halfY: number,
	written: readonly Readonly<ScreenBox>[],
): number {
	let to = x;
	for (const b of written) {
		if (to + halfX <= b.left || to - halfX >= b.right || y + halfY <= b.top || y - halfY >= b.bottom) continue;
		to = b.left + b.right < 1 ? b.right + halfX : b.left - halfX;
	}
	return to;
}

/** A sprite with its own canvas to draw text on. Kept and redrawn, never made mid-fight. */
interface Card {
	sprite: THREE.Sprite;
	material: THREE.SpriteMaterial;
	texture: THREE.CanvasTexture;
	g: CanvasRenderingContext2D;
	width: number;
	height: number;
}

interface Floating {
	card: Card;
	age: number;
	life: number;
	from: Vec3;
	size: number;
	/** How far across the picture from there it is, and half its width (m, at full size: see `markSize`). */
	aside: number;
	half: number;
	/** A flurry's: whose, and what it's come to. */
	flurry?: string;
	total: number;
}

/** Between one number and the next: the least room (m). And the furthest one goes from its blow for a place of its own. */
const FAN = { gap: 0.05, most: 1.6 } as const;

/**
 * Where across the picture a number goes (m along it), so that no two are on top of each other: over its blow (`at`) if
 * there's room there, and otherwise as near to it as there is, on whichever side.
 */
export function fanOut(at: number, half: number, up: readonly Readonly<{ at: number; half: number }>[]): number {
	const apart = (n: { half: number }) => half + n.half + FAN.gap;
	let best = at;
	let nearest = Number.POSITIVE_INFINITY;
	for (const x of [at, ...up.flatMap((n) => [n.at + apart(n), n.at - apart(n)])]) {
		const off = Math.abs(x - at);
		if (off >= nearest || off > FAN.most) continue;
		if (up.some((n) => Math.abs(x - n.at) < apart(n) - 1e-6)) continue;
		best = x;
		nearest = off;
	}
	return best;
}

/** `stale`: a strike landed too often lately, doing a good deal less than it might (see DAMAGE.stale). */
export type NumberStyle = "hit" | "stale" | "counter" | "bonus";

/** Small, thin, off-white, a little colour only where it means something. */
const STYLES: Record<NumberStyle, { fill: string; stroke: string; scale: number }> = {
	hit: { fill: "#dcdcd6", stroke: "rgba(0,0,0,0.6)", scale: 0.62 },
	stale: { fill: "#8c8c86", stroke: "rgba(0,0,0,0.6)", scale: 0.5 },
	counter: { fill: "#e8a66c", stroke: "rgba(0,0,0,0.6)", scale: 0.72 },
	bonus: { fill: "#e2c77a", stroke: "rgba(0,0,0,0.6)", scale: 0.78 },
};

/** How wide a number's card is, for its size (m). */
const WIDE = 2.6;
/** With each blow counted up in it, a flurry's number starts again from so far through its time: it gives a jump, and stays. */
const COUNTED = 0.07;

/** Damage numbers that pop out of each hit, float up and fade. Drawn with a canvas, no fonts loaded. */
export class DamageNumbers {
	readonly group = new THREE.Group();
	private items: Floating[] = [];
	/** Cards not on show, ready to be drawn on again. */
	private readonly spare: Card[] = [];
	/** What's written over the picture (the HUD's call-outs, at its sides): a number is drawn beside it, never behind. */
	written: readonly Readonly<ScreenBox>[] = [];
	/** Where the camera was last, and the way across its picture. */
	private readonly eye: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly right = new THREE.Vector3(1, 0, 0);
	private readonly seen = new THREE.Vector3();

	constructor() {
		this.group.name = "damageNumbers";
	}

	/** A blank card. */
	private card(): Card {
		const kept = this.spare.pop();
		if (kept) {
			kept.g.clearRect(0, 0, kept.width, kept.height);
			kept.texture.needsUpdate = true;
			kept.material.opacity = 1;
			kept.sprite.visible = true;
			return kept;
		}
		const canvas = document.createElement("canvas");
		canvas.width = 256;
		canvas.height = 96;
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
		const sprite = new THREE.Sprite(material);
		sprite.renderOrder = 30;
		this.group.add(sprite);
		return {
			sprite,
			material,
			texture,
			g: canvas.getContext("2d") as CanvasRenderingContext2D,
			width: canvas.width,
			height: canvas.height,
		};
	}

	/**
	 * A blow's damage, at the point it landed. Bigger blows get bigger numbers (weight 0..1). The blows of a flurry
	 * (named by `flurry`: whose it is, and which) are counted up in one number, not a heap of them.
	 */
	hit(damage: number, at: Vec3, style: NumberStyle, weight: number, flurry?: string): void {
		const n = flurry === undefined ? undefined : this.items.find((i) => i.flurry === flurry);
		if (!n) {
			this.show(String(damage), at, style, weight, flurry);
			const made = this.items.at(-1);
			if (made) made.total = damage;
			return;
		}
		n.total += damage;
		n.size = this.draw(n.card, String(n.total), style, weight).size;
		n.age = n.life * COUNTED;
	}

	/** Show `text` at a point. */
	show(text: string, at: Vec3, style: NumberStyle, weight = 0.5, flurry?: string): void {
		const card = this.card();
		const { size, half } = this.draw(card, text, style, weight);
		const from = { x: at.x, y: at.y + 0.35, z: at.z };
		// (Numbers from a quick string fan out to either side, so each can be read.)
		const across = (p: Vec3) => p.x * this.right.x + p.y * this.right.y + p.z * this.right.z;
		const near = markSize(this.eye, from);
		const place = fanOut(
			across(from) / near,
			half,
			this.items.map((n) => ({ at: across(n.from) / near + n.aside, half: n.half })),
		);
		const n: Floating = { card, age: 0, life: 0.95, from, size, aside: place - across(from) / near, half, total: 0 };
		if (flurry !== undefined) n.flurry = flurry;
		this.items.push(n);
		this.place(n, 0.6, 0);
	}

	/** Write a number on a card: how big to draw it (weight 0..1), and half as wide as it comes out (m). */
	private draw(card: Card, text: string, style: NumberStyle, weight: number): { size: number; half: number } {
		const s = STYLES[style];
		const g = card.g;
		g.clearRect(0, 0, card.width, card.height);
		card.texture.needsUpdate = true;
		g.font = "600 58px system-ui, sans-serif";
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.lineJoin = "round";
		g.lineWidth = 5;
		g.strokeStyle = s.stroke;
		g.strokeText(text, 128, 50);
		g.fillStyle = s.fill;
		g.fillText(text, 128, 50);
		const size = s.scale * (0.55 + 0.45 * weight);
		return { size, half: ((g.measureText(text).width / 2 + 4) / card.width) * size * WIDE };
	}

	/** Put a number where it is `t` of the way through its time (0 to 1), `pop` its size. */
	private place(n: Floating, pop: number, t: number): void {
		const { sprite } = n.card;
		const near = markSize(this.eye, n.from);
		const aside = n.aside * near;
		sprite.scale.set(n.size * WIDE * pop * near, n.size * 0.98 * pop * near, 1);
		sprite.position.set(
			n.from.x + this.right.x * aside,
			n.from.y + this.right.y * aside + 0.9 * near * (1 - (1 - t) * (1 - t)),
			n.from.z + this.right.z * aside,
		);
	}

	/** Move a number that would be behind something written over the picture out to the side of it. */
	private keepClear(n: Floating, camera: THREE.PerspectiveCamera): void {
		const { position, scale } = n.card.sprite;
		const at = this.seen.copy(position).applyMatrix4(camera.matrixWorldInverse);
		if (at.z > -camera.near) return;
		const tall = -2 * at.z * Math.tan((camera.fov * Math.PI) / 360);
		const wide = tall * camera.aspect;
		const x = 0.5 + at.x / wide;
		const halfX = (n.half * scale.x) / (n.size * WIDE) / wide;
		const to = besideWriting(x, 0.5 - at.y / tall, halfX, (scale.y * 0.25) / tall, this.written);
		position.addScaledVector(this.right, (to - x) * wide);
	}

	update(dt: number, camera: THREE.PerspectiveCamera): void {
		if (this.items.length > 0) camera.updateMatrixWorld();
		const { eye, right } = this;
		eye.x = camera.position.x;
		eye.y = camera.position.y;
		eye.z = camera.position.z;
		const [x = 1, y = 0, z = 0] = camera.matrixWorld.elements;
		const l = Math.hypot(x, y, z) || 1;
		right.x = x / l;
		right.y = y / l;
		right.z = z / l;
		for (const n of this.items) {
			n.age += dt;
			const t = Math.min(1, n.age / n.life);
			const { material } = n.card;
			// Pop in, then drift up and fade over the last part.
			this.place(n, t < 0.15 ? 0.6 + (t / 0.15) * 0.6 : 1.2 - Math.min(0.2, (t - 0.15) * 0.6), t);
			if (this.written.length > 0) this.keepClear(n, camera);
			material.opacity = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
		}
		for (const n of this.items) if (n.age >= n.life) this.remove(n);
		this.items = this.items.filter((n) => n.age < n.life);
	}

	/** Make a few cards ahead of the fight, so the first hits don't have to. */
	warmUp(at: Vec3): void {
		for (let i = 0; i < 6; i++) this.show("0", at, "hit");
	}

	/** How many numbers are up. */
	get count(): number {
		return this.items.length;
	}

	clear(): void {
		for (const n of this.items) this.remove(n);
		this.items = [];
	}

	private remove(n: Floating): void {
		n.card.sprite.visible = false;
		this.spare.push(n.card);
	}
}
