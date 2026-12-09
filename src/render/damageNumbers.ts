import * as THREE from "three/webgpu";
import type { Vec3 } from "../sim/vec";

interface Floating {
	sprite: THREE.Sprite;
	material: THREE.SpriteMaterial;
	texture: THREE.CanvasTexture;
	age: number;
	life: number;
	from: Vec3;
	size: number;
	/** A comic word: it doesn't float up, it bursts out and sits at a tilt. */
	word?: boolean;
}

export type NumberStyle = "hit" | "counter" | "bonus";

const STYLES: Record<NumberStyle, { fill: string; stroke: string; scale: number }> = {
	hit: { fill: "#ffffff", stroke: "#1a1a1a", scale: 1 },
	counter: { fill: "#ff8a3d", stroke: "#2a0f00", scale: 1.15 },
	bonus: { fill: "#ffd34d", stroke: "#2a1f00", scale: 1.25 },
};

/** Damage numbers that pop out of each hit, float up and fade. Drawn with a canvas, no fonts loaded. */
export class DamageNumbers {
	readonly group = new THREE.Group();
	private items: Floating[] = [];

	constructor() {
		this.group.name = "damageNumbers";
	}

	/** Show `text` at a point. Bigger blows get bigger numbers (weight 0..1). */
	show(text: string, at: Vec3, style: NumberStyle, weight = 0.5): void {
		const s = STYLES[style];
		const canvas = document.createElement("canvas");
		canvas.width = 256;
		canvas.height = 96;
		const g = canvas.getContext("2d") as CanvasRenderingContext2D;
		g.font = "900 64px system-ui, sans-serif";
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.lineJoin = "round";
		g.lineWidth = 12;
		g.strokeStyle = s.stroke;
		g.strokeText(text, 128, 50);
		g.fillStyle = s.fill;
		g.fillText(text, 128, 50);
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
		const sprite = new THREE.Sprite(material);
		sprite.renderOrder = 30;
		// A little sideways scatter so numbers from a quick string don't stack exactly.
		const from = { x: at.x + (Math.random() - 0.5) * 0.3, y: at.y + 0.35, z: at.z + (Math.random() - 0.5) * 0.3 };
		sprite.position.set(from.x, from.y, from.z);
		this.group.add(sprite);
		this.items.push({ sprite, material, texture, age: 0, life: 0.95, from, size: s.scale * (0.55 + 0.45 * weight) });
	}

	/**
	 * A comic-book word bursting out of a big hit ("POW!"), on a jagged star.
	 * Drawn on a canvas like the numbers; bigger for bigger blows.
	 */
	word(text: string, at: Vec3, fill: string, weight = 1): void {
		const canvas = document.createElement("canvas");
		canvas.width = 384;
		canvas.height = 256;
		const g = canvas.getContext("2d") as CanvasRenderingContext2D;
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
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
		const sprite = new THREE.Sprite(material);
		sprite.renderOrder = 29;
		// Above the blow, clear of the damage number that pops out of it.
		const from = { x: at.x, y: at.y + 1.15, z: at.z };
		sprite.position.set(from.x, from.y, from.z);
		this.group.add(sprite);
		this.items.push({ sprite, material, texture, age: 0, life: 0.6, from, size: 0.7 + 0.5 * weight, word: true });
	}

	update(dt: number): void {
		for (const n of this.items) {
			n.age += dt;
			const t = Math.min(1, n.age / n.life);
			if (n.word) {
				// Bursts out past full size, settles, then fades fast.
				const pop = t < 0.12 ? 0.3 + (t / 0.12) * 1.0 : 1.3 - Math.min(0.3, (t - 0.12) * 1.5);
				n.sprite.scale.set(n.size * 2.1 * pop, n.size * 1.4 * pop, 1);
				n.material.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
				continue;
			}
			// Pop in, then drift up and fade over the last part.
			const pop = t < 0.15 ? 0.6 + (t / 0.15) * 0.6 : 1.2 - Math.min(0.2, (t - 0.15) * 0.6);
			n.sprite.scale.set(n.size * 2.6 * pop, n.size * 0.98 * pop, 1);
			n.sprite.position.y = n.from.y + 0.9 * (1 - (1 - t) * (1 - t));
			n.material.opacity = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
		}
		for (const n of this.items.filter((n) => n.age >= n.life)) this.remove(n);
		this.items = this.items.filter((n) => n.age < n.life);
	}

	clear(): void {
		for (const n of this.items) this.remove(n);
		this.items = [];
	}

	private remove(n: Floating): void {
		this.group.remove(n.sprite);
		n.material.dispose();
		n.texture.dispose();
	}
}
