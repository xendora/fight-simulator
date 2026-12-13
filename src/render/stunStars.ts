import * as THREE from "three/webgpu";

/** A five-pointed star outline, generated as a flat shape. */
function starGeometry(outer: number, inner: number): THREE.ShapeGeometry {
	const shape = new THREE.Shape();
	for (let i = 0; i < 10; i++) {
		const r = i % 2 === 0 ? outer : inner;
		const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
		if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
		else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
	}
	return new THREE.ShapeGeometry(shape);
}

/** Cartoon stars circling a stunned fighter's head. */
export class StunStars {
	readonly group = new THREE.Group();
	private readonly stars: THREE.Mesh[] = [];
	private time = 0;
	private show = 0;

	constructor() {
		const geo = starGeometry(0.12, 0.05);
		const mat = new THREE.MeshBasicMaterial({ color: 0xffe14d, side: THREE.DoubleSide, transparent: true });
		for (let i = 0; i < 4; i++) {
			const star = new THREE.Mesh(geo, mat);
			this.stars.push(star);
			this.group.add(star);
		}
		this.group.visible = false;
	}

	/** Gone at once (a new fight). */
	reset(): void {
		this.show = 0;
		this.group.visible = false;
	}

	/** @param height top of the head, in the fighter's own (unscaled) frame */
	update(active: boolean, height: number, dt: number): void {
		// Pop in quickly, fade out a little slower.
		this.show = Math.max(0, Math.min(1, this.show + (active ? dt * 8 : -dt * 4)));
		this.group.visible = this.show > 0;
		if (!this.group.visible) return;
		this.time += dt;
		for (const [i, star] of this.stars.entries()) {
			const a = this.time * 4 + (i / this.stars.length) * Math.PI * 2;
			star.position.set(Math.cos(a) * 0.38, height + 0.16 + Math.sin(a * 2) * 0.04, Math.sin(a) * 0.38);
			star.rotation.y = -a;
			star.rotation.z = this.time * 6;
			star.scale.setScalar(this.show);
		}
	}
}
