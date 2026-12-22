import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { markSize } from "./fightCamera";
import { look } from "./look";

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

/** Damage numbers that pop out of each hit, float up and fade. Drawn with a canvas, no fonts loaded. */
export class DamageNumbers {
	readonly group = new THREE.Group();
	private items: Floating[] = [];
	/** Cards not on show, ready to be drawn on again. */
	private readonly spare: { number: Card[]; word: Card[] } = { number: [], word: [] };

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

	/** Show `text` at a point. Bigger blows get bigger numbers (weight 0..1). */
	show(text: string, at: Vec3, style: NumberStyle, weight = 0.5): void {
		const plain = look().overlays.numbers === "plain";
		const s = (plain ? PLAIN : STYLES)[style];
		const card = this.card(false);
		const g = card.g;
		g.font = plain ? "600 58px system-ui, sans-serif" : "900 64px system-ui, sans-serif";
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.lineJoin = "round";
		g.lineWidth = plain ? 5 : 12;
		g.strokeStyle = s.stroke;
		g.strokeText(text, 128, 50);
		g.fillStyle = s.fill;
		g.fillText(text, 128, 50);
		// A little sideways scatter so numbers from a quick string don't stack exactly.
		const from = { x: at.x + (Math.random() - 0.5) * 0.3, y: at.y + 0.35, z: at.z + (Math.random() - 0.5) * 0.3 };
		const size = s.scale * (0.55 + 0.45 * weight);
		card.sprite.position.set(from.x, from.y, from.z);
		card.sprite.scale.set(size * 2.6 * 0.6, size * 0.98 * 0.6, 1);
		this.items.push({ card, age: 0, life: 0.95, from, size });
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
		this.items.push({ card, age: 0, life: 0.6, from, size });
	}

	/** `eye`: where the camera is (see `markSize`). */
	update(dt: number, eye: Readonly<Vec3>): void {
		for (const n of this.items) {
			n.age += dt;
			const t = Math.min(1, n.age / n.life);
			const { sprite, material } = n.card;
			const near = markSize(eye, n.from);
			if (n.card.word) {
				// Bursts out past full size, settles, then fades fast.
				const pop = t < 0.12 ? 0.3 + (t / 0.12) * 1.0 : 1.3 - Math.min(0.3, (t - 0.12) * 1.5);
				sprite.scale.set(n.size * 2.1 * pop * near, n.size * 1.4 * pop * near, 1);
				material.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
				continue;
			}
			// Pop in, then drift up and fade over the last part.
			const pop = t < 0.15 ? 0.6 + (t / 0.15) * 0.6 : 1.2 - Math.min(0.2, (t - 0.15) * 0.6);
			sprite.scale.set(n.size * 2.6 * pop * near, n.size * 0.98 * pop * near, 1);
			sprite.position.y = n.from.y + 0.9 * near * (1 - (1 - t) * (1 - t));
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
