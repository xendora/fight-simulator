import { clamp, float, materialColor, mix, positionWorld, smoothstep, texture, vec2, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { muted } from "./look";
import { surface, surfaceNodes } from "./surfaces";

let wall: THREE.MeshStandardNodeMaterial | null = null;

/**
 * Worn concrete for the boundary walls (their faces, which dent, and the
 * blocks behind them): one material for all of them, so one program. Its
 * meshes must have vertex colours (white, or darker where broken).
 * Grime and splash at the foot, rain streaks run down from the top.
 */
export function wallMaterial(): THREE.MeshStandardNodeMaterial {
	if (wall) return wall;
	const m = new THREE.MeshStandardNodeMaterial({
		color: muted(0xb8b4ab, 1.2),
		roughness: 0.85,
		metalness: 0,
		vertexColors: true,
	});
	m.name = "boundary wall";
	const c = surfaceNodes("concrete", {
		mapping: "world",
		tile: 2.5,
		macro: true,
		roughness: [0.72, 0.96],
		variation: 0.35,
		// (Smooth-cast: from the chase camera's height a stronger relief reads as rough render.)
		cavity: 0.3,
		relief: 0.22,
	});
	const y = positionWorld.y;
	const along = positionWorld.x.add(positionWorld.z);
	// Streaks: the concrete's own variation, stretched far down the wall (a hand's width across).
	const run = texture(surface("concrete").detail, vec2(along.mul(1.4), y.mul(0.02))).z;
	const streak = smoothstep(0.46, 0.62, run);
	const foot = float(1).sub(smoothstep(0, 1.1, y));
	const top = smoothstep(1.2, 3, y);
	const grime = clamp(foot.mul(0.75).add(streak.mul(foot.mul(0.6).add(top.mul(0.7)).add(0.15))), 0, 1);
	const splash = float(1).sub(smoothstep(0, 0.35, y));
	const stained = mix(vec3(1, 1, 1), vec3(0.4, 0.37, 0.32), grime);
	m.colorNode = vec4(
		materialColor.rgb
			.mul(c.color)
			.mul(stained)
			.mul(mix(float(1), float(0.8), splash)),
		1,
	);
	m.roughnessNode = mix(c.roughness, float(0.45), splash.mul(0.8));
	m.normalNode = c.normal;
	wall = m;
	return m;
}
