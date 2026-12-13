import * as THREE from "three/webgpu";

/**
 * Light gathering on the fist or foot of a charging strike: grows with the
 * charge, pulses, and gets a spinning ring at full power so the opponent
 * can see it coming.
 */
export class ChargeGlow {
	readonly group = new THREE.Group();
	private readonly core: THREE.Mesh;
	private readonly halo: THREE.Mesh;
	private readonly ring: THREE.Mesh;
	private readonly coreMat: THREE.MeshBasicMaterial;
	private readonly haloMat: THREE.MeshBasicMaterial;
	private readonly ringMat: THREE.MeshBasicMaterial;
	private shown = 0;
	private time = 0;

	constructor(color: number) {
		const mat = (c: number) =>
			new THREE.MeshBasicMaterial({
				color: c,
				transparent: true,
				opacity: 0,
				depthWrite: false,
				// Drawn over the bodies, so a fist or foot behind someone still shows its glow.
				depthTest: false,
				blending: THREE.AdditiveBlending,
				side: THREE.DoubleSide,
			});
		this.coreMat = mat(0xffffff);
		this.haloMat = mat(color);
		this.ringMat = mat(color);
		this.core = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), this.coreMat);
		this.halo = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), this.haloMat);
		this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.016, 6, 32), this.ringMat);
		this.group.add(this.core, this.halo, this.ring);
		this.group.name = "chargeGlow";
		this.group.renderOrder = 15;
		this.group.visible = false;
	}

	/** Out at once (a new fight). */
	reset(): void {
		this.shown = 0;
		this.group.visible = false;
	}

	/**
	 * @param level 0 (none) .. 1 (full power)
	 * @param at where the striking limb is, in the rig's space
	 */
	update(level: number, at: THREE.Vector3, dt: number): void {
		this.time += dt;
		// Fade in and out rather than pop.
		this.shown += (level - this.shown) * (1 - Math.exp(-(level > this.shown ? 18 : 10) * dt));
		const v = this.shown;
		this.group.visible = v > 0.02;
		if (!this.group.visible) return;
		this.group.position.copy(at);
		const pulse = 1 + 0.12 * Math.sin(this.time * (10 + 14 * v));
		this.core.scale.setScalar((0.6 + 0.9 * v) * pulse);
		this.halo.scale.setScalar((0.5 + 1.4 * v) * pulse);
		this.coreMat.opacity = 0.5 + 0.5 * v;
		this.haloMat.opacity = 0.25 + 0.35 * v;
		const full = level >= 0.999 ? 1 : 0;
		this.ringMat.opacity = 0.8 * full * v;
		this.ring.rotation.x = this.time * 7;
		this.ring.rotation.y = this.time * 5;
		this.ring.scale.setScalar(pulse);
	}
}
