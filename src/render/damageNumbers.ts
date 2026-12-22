import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { markSize } from "./fightCamera";
import { look } from "./look";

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
	word: boolean;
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

const STYLES: Record<NumberStyle, { fill: string; stroke: string; scale: number }> = {
	hit: { fill: "#ffffff", stroke: "#1a1a1a", scale: 1 },
	stale: { fill: "#9aa0aa", stroke: "#1a1a1a", scale: 0.8 },
	counter: { fill: "#ff8a3d", stroke: "#2a0f00", scale: 1.15 },
	bonus: { fill: "#ffd34d", stroke: "#2a1f00", scale: 1.25 },
};

/** The plain numbers of the gritty look: small, thin, off-white, a little colour only where it means something. */
const PLAIN: Record<NumberStyle, { fill: string; stroke: string; scale: number }> = {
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
	private readonly spare: { number: Card[]; word: Card[] } = { number: [], word: [] };
	/** What's written over the picture (the HUD's call-outs, at its sides): a number is drawn beside it, never behind. */
	written: readonly Readonly<ScreenBox>[] = [];
	/** Where the camera was last, and the way across its picture. */
	private readonly eye: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly right = new THREE.Vector3(1, 0, 0);
	private readonly seen = new THREE.Vector3();

	constructor() {
		this.group.name = "damageNumbers";
	}

	/** A blank card: a number's, or the bigger one a comic word needs. */
	private card(word: boolean): Card {
		const kept = (word ? this.spare.word : this.spare.number).pop();
		if (kept) {
			kept.g.setTransform(1, 0, 0, 1, 0, 0);
			kept.g.clearRect(0, 0, kept.width, kept.height);
			kept.texture.needsUpdate = true;
			kept.material.opacity = 1;
			kept.sprite.visible = true;
			return kept;
		}
		const canvas = document.createElement("canvas");
		canvas.width = word ? 384 : 256;
		canvas.height = word ? 256 : 96;
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
		const sprite = new THREE.Sprite(material);
		sprite.renderOrder = word ? 29 : 30;
		this.group.add(sprite);
		return {
			sprite,
			material,
			texture,
			g: canvas.getContext("2d") as CanvasRenderingContext2D,
			width: canvas.width,
			height: canvas.height,
			word,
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
		const card = this.card(false);
		const { size, half } = this.draw(card, text, style, weight);
		const from = { x: at.x, y: at.y + 0.35, z: at.z };
		// (Numbers from a quick string fan out to either side, so each can be read.)
		const across = (p: Vec3) => p.x * this.right.x + p.y * this.right.y + p.z * this.right.z;
		const near = markSize(this.eye, from);
		const up = this.items.filter((n) => !n.card.word);
		const place = fanOut(
			across(from) / near,
			half,
			up.map((n) => ({ at: across(n.from) / near + n.aside, half: n.half })),
		);
		const n: Floating = { card, age: 0, life: 0.95, from, size, aside: place - across(from) / near, half, total: 0 };
		if (flurry !== undefined) n.flurry = flurry;
		this.items.push(n);
		this.place(n, 0.6, 0);
	}

	/** Write a number on a card: how big to draw it (weight 0..1), and half as wide as it comes out (m). */
	private draw(card: Card, text: string, style: NumberStyle, weight: number): { size: number; half: number } {
		const plain = look().overlays.numbers === "plain";
		const s = (plain ? PLAIN : STYLES)[style];
		const g = card.g;
		g.clearRect(0, 0, card.width, card.height);
		card.texture.needsUpdate = true;
		g.font = plain ? "600 58px system-ui, sans-serif" : "900 64px system-ui, sans-serif";
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.lineJoin = "round";
		g.lineWidth = plain ? 5 : 12;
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

	/**
	 * A comic-book word bursting out of a big hit ("POW!"), on a jagged star.
	 * Drawn on a canvas like the numbers; bigger for bigger blows.
	 */
	word(text: string, at: Vec3, fill: string, weight = 1): void {
		const card = this.card(true);
		const g = card.g;
		g.translate(192, 128);
		g.rotate((Math.random() - 0.5) * 0.5);
		// The star behind it.
		const points = 14;
		g.beginPath();
		for (let i = 0; i < points * 2; i++) {
			const a = (i / (points * 2)) * Math.PI * 2;
			const r = i % 2 === 0 ? 1 : 0.68 + Math.random() * 0.1;
			g.lineTo(Math.cos(a) * 176 * r, Math.sin(a) * 112 * r);
		}
		g.closePath();
		g.fillStyle = fill;
		g.fill();
		g.lineJoin = "round";
		g.lineWidth = 9;
		g.strokeStyle = "#0a0a0f";
		g.stroke();
		g.font = `italic 900 ${text.length > 6 ? 58 : 74}px "Arial Black", Impact, system-ui, sans-serif`;
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.lineWidth = 12;
		g.strokeStyle = "#0a0a0f";
		g.strokeText(text, 0, 4);
		g.fillStyle = "#ffffff";
		g.fillText(text, 0, 4);
		// Above the blow, clear of the damage number that pops out of it.
		const from = { x: at.x, y: at.y + 1.15, z: at.z };
		const size = 0.7 + 0.5 * weight;
		card.sprite.position.set(from.x, from.y, from.z);
		card.sprite.scale.set(size * 2.1 * 0.3, size * 1.4 * 0.3, 1);
		this.items.push({ card, age: 0, life: 0.6, from, size, aside: 0, half: 0, total: 0 });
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
			const { sprite, material } = n.card;
			if (n.card.word) {
				const near = markSize(eye, n.from);
				// Bursts out past full size, settles, then fades fast.
				const pop = t < 0.12 ? 0.3 + (t / 0.12) * 1.0 : 1.3 - Math.min(0.3, (t - 0.12) * 1.5);
				sprite.scale.set(n.size * 2.1 * pop * near, n.size * 1.4 * pop * near, 1);
				material.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
				continue;
			}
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
		for (let i = 0; i < 2; i++) this.word("POW!", at, "#e8312b");
	}

	/** How many numbers are up (not counting the comic look's words). */
	get count(): number {
		return this.items.filter((n) => !n.card.word).length;
	}

	clear(): void {
		for (const n of this.items) this.remove(n);
		this.items = [];
	}

	/** Put away whatever numbers are up, but not the comic look's words. */
	clearNumbers(): void {
		for (const n of this.items) if (!n.card.word) this.remove(n);
		this.items = this.items.filter((n) => n.card.word);
	}

	private remove(n: Floating): void {
		n.card.sprite.visible = false;
		(n.card.word ? this.spare.word : this.spare.number).push(n.card);
	}
}
