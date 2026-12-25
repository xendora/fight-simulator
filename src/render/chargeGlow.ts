import * as THREE from "three/webgpu";
import { glowTexture } from "./effects";
import { ONLY_LIGHT } from "./heroRig";
import { look } from "./look";

/**
 * Light gathering on the fist or foot of a charging strike: grows with the
 * charge, pulses, and at full power shows it, so the opponent can see it
 * coming. Comic: a glowing ball and a spinning ring. Gritty: a hot light
 * on the limb that blooms, beating faster as it charges and flaring at
 * full power.
 */
export class ChargeGlow {
	readonly group = new THREE.Group();
	private readonly core: THREE.Object3D;
	private readonly halo: THREE.Object3D;
	private readonly ring: THREE.Mesh | null = null;
	private readonly coreMat: THREE.Material;
	private readonly haloMat: THREE.Material;
	private readonly ringMat: THREE.MeshBasicMaterial | null = null;
	/** The gritty look: soft sprites, brighter than white so they catch the bloom. */
	private readonly hot = look().overlays.bursts === "sparks";
	private shown = 0;
	private time = 0;
	/** How far through its beats it is (radians). */
	private beats = 0;

	constructor(color: number) {
		if (this.hot) {
			const sprite = (c: THREE.Color) =>
				new THREE.SpriteMaterial({
					color: c,
					map: glowTexture(),
					transparent: true,
					opacity: 0,
					depthWrite: false,
					// Drawn over the bodies, so a fist or foot behind someone still shows its glow.
					depthTest: false,
					...ONLY_LIGHT,
					fog: false,
				});
			// (The glow texture is grey: additive, so its brightness is the light's.)
			this.coreMat = sprite(new THREE.Color(1, 0.93, 0.82).multiplyScalar(4));
			this.haloMat = sprite(new THREE.Color(color).lerp(new THREE.Color(1, 0.8, 0.6), 0.35).multiplyScalar(2.2));
			this.core = new THREE.Sprite(this.coreMat as THREE.SpriteMaterial);
			this.halo = new THREE.Sprite(this.haloMat as THREE.SpriteMaterial);
			this.group.add(this.halo, this.core);
		} else {
			const mat = (c: number) =>
				new THREE.MeshBasicMaterial({
					color: c,
					transparent: true,
					opacity: 0,
					depthWrite: false,
					// Drawn over the bodies, so a fist or foot behind someone still shows its glow.
					depthTest: false,
					...ONLY_LIGHT,
					side: THREE.DoubleSide,
				});
			this.coreMat = mat(0xffffff);
			this.haloMat = mat(color);
			this.ringMat = mat(color);
			this.core = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), this.coreMat);
			this.halo = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), this.haloMat);
			this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.016, 6, 32), this.ringMat);
			this.group.add(this.core, this.halo, this.ring);
		}
		this.group.name = "chargeGlow";
		this.group.renderOrder = 15;
		this.core.renderOrder = 15;
		this.halo.renderOrder = 15;
		this.group.visible = false;
	}

	/** Out at once (a new fight, or a blow that has landed). */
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
		const full = level >= 0.999 ? 1 : 0;
		// (The beats are counted as they go by. Worked out as the time by how fast they come, they race as that
		// quickens, the more so the longer the game's been on: the glow jumped about at random, every frame.)
		this.beats += (this.hot ? 7 + 16 * v : 10 + 14 * v) * dt;
		if (this.hot) {
			// A beat that quickens as it charges; at full power a hard, uneven flicker on top.
			const beat = 0.5 + 0.5 * Math.sin(this.beats);
			const flicker = full ? 0.85 + 0.3 * Math.abs(Math.sin(this.time * 53) * Math.sin(this.time * 31)) : 1;
			const pulse = (0.82 + 0.28 * beat) * flicker;
			this.core.scale.setScalar((0.16 + 0.26 * v) * pulse);
			this.halo.scale.setScalar((0.35 + 0.75 * v + 0.35 * full) * pulse);
			this.coreMat.opacity = Math.min(1, (0.35 + 0.65 * v) * pulse);
			this.haloMat.opacity = Math.min(1, (0.2 + 0.5 * v + 0.2 * full) * pulse);
			return;
		}
		const pulse = 1 + 0.12 * Math.sin(this.beats);
		this.core.scale.setScalar((0.6 + 0.9 * v) * pulse);
		this.halo.scale.setScalar((0.5 + 1.4 * v) * pulse);
		this.coreMat.opacity = 0.5 + 0.5 * v;
		this.haloMat.opacity = 0.25 + 0.35 * v;
		if (this.ring && this.ringMat) {
			this.ringMat.opacity = 0.8 * full * v;
			this.ring.rotation.x = this.time * 7;
			this.ring.rotation.y = this.time * 5;
			this.ring.scale.setScalar(pulse);
		}
	}
}
