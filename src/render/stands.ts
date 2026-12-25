import { attribute, float, mix, positionGeometry, positionLocal, sin, uniform, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import { PIT } from "../content/pit";
import { big } from "./shadows";

/**
 * What's round the pit (see content/pit.ts): rows of people on steps going up behind the walls on every side, and a
 * tower of floodlights at each corner. They sway, and are on their feet with their arms up when somebody goes down.
 *
 * All of the people are one mesh, moved in its shader by the game's clock (never the wall's: a film is made at its own
 * pace). They're there to be the dark, restless edge of the picture: nobody in them is worth looking at for long.
 */
const ROWS = { count: 9, first: 0.7, deep: 0.95, rise: 0.52, seat: 0.58 } as const;
const CLOTH = [0x3a4250, 0x4a3b3b, 0x2f3a34, 0x5a5148, 0x27303f, 0x6a4a3a, 0x3d3546, 0x70685c, 0x7a2f2c, 0x2c4a5a];
const SKIN = [0x8d5f45, 0xb98a6c, 0x5d3c2c, 0xd0a68a];

/** What moves them: the time, and how worked up they are (0 to 1). */
const CLOCK = uniform(0);
const ROUSED = uniform(0);
const CALM = 0.12;

/** Something's happened worth getting up for (0 to 1). */
export function rouse(by: number): void {
	ROUSED.value = Math.max(ROUSED.value, Math.min(1, by));
}

/** Each frame: the clock on, and them settling (`dt`: the game's seconds, so slow motion slows them too). */
export function standsOn(dt: number): void {
	CLOCK.value += dt;
	ROUSED.value += (CALM - ROUSED.value) * (1 - Math.exp(-0.42 * dt));
}

/** As they are before anything has happened. */
export function standsReset(): void {
	CLOCK.value = 0;
	ROUSED.value = CALM;
}

/** Steady numbers (the same people every visit). */
function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

/** One of them, from the hips up (the row in front hides the rest): a body, a head, and two arms that can go up. */
function person(): THREE.BufferGeometry {
	const parts: { geo: THREE.BufferGeometry; arm: number; skin: number }[] = [
		{ geo: new THREE.CylinderGeometry(0.21, 0.16, 0.62, 7).scale(1, 1, 0.62).translate(0, 0.95, 0), arm: 0, skin: 0 },
		{ geo: new THREE.CylinderGeometry(0.17, 0.17, 0.66, 6).scale(1, 1, 0.7).translate(0, 0.33, 0), arm: 0, skin: 0 },
		{ geo: new THREE.IcosahedronGeometry(0.115, 1).scale(0.9, 1.15, 1).translate(0, 1.43, 0), arm: 0, skin: 1 },
	];
	for (const side of [-1, 1])
		parts.push(
			{
				geo: new THREE.CylinderGeometry(0.055, 0.045, 0.5, 5).translate(side * 0.25, 0.97, 0),
				arm: side,
				skin: 0,
			},
			{ geo: new THREE.IcosahedronGeometry(0.055, 0).translate(side * 0.25, 0.68, 0), arm: side, skin: 1 },
		);
	const [position, normal, made]: [number[], number[], number[]] = [[], [], []];
	for (const { geo, arm, skin } of parts) {
		const g = geo.index ? geo.toNonIndexed() : geo;
		position.push(...g.getAttribute("position").array);
		normal.push(...g.getAttribute("normal").array);
		for (let i = 0; i < g.getAttribute("position").count; i++) made.push(arm, skin);
	}
	const out = new THREE.BufferGeometry();
	out.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
	out.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
	out.setAttribute("made", new THREE.Float32BufferAttribute(made, 2));
	return out;
}

function people(): THREE.InstancedMesh {
	const rand = dice(1207);
	const seats: { x: number; y: number; z: number; yaw: number }[] = [];
	for (let r = 0; r < ROWS.count; r++) {
		const back = PIT.half + PIT.thick + ROWS.first + r * ROWS.deep;
		const y = PIT.wall + r * ROWS.rise;
		const n = Math.floor((2 * back) / ROWS.seat);
		for (let side = 0; side < 4; side++)
			for (let k = 0; k < n; k++) {
				// (A seat empty here and there.)
				if (rand() < 0.07) continue;
				const along = -back + (k + 0.5) * ((2 * back) / n) + (rand() - 0.5) * 0.16;
				const out = back + (rand() - 0.5) * 0.18;
				const yaw = (side * Math.PI) / 2;
				seats.push({
					x: Math.sin(yaw) * out + Math.cos(yaw) * along,
					y,
					z: Math.cos(yaw) * out - Math.sin(yaw) * along,
					yaw: yaw + Math.PI + (rand() - 0.5) * 0.5,
				});
			}
	}
	const geo = person();
	const own = new Float32Array(seats.length * 4);
	const face = new Float32Array(seats.length * 3);
	const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
	material.name = "the stands";
	const mesh = new THREE.InstancedMesh(geo, material, seats.length);
	const [at, place, turn, size, up, tone] = [
		new THREE.Matrix4(),
		new THREE.Vector3(),
		new THREE.Quaternion(),
		new THREE.Vector3(),
		new THREE.Vector3(0, 1, 0),
		new THREE.Color(),
	];
	for (const [i, s] of seats.entries()) {
		const tall = 0.94 + rand() * 0.16;
		mesh.setMatrixAt(i, at.compose(place.set(s.x, s.y, s.z), turn.setFromAxisAngle(up, s.yaw), size.set(1, tall, 1)));
		mesh.setColorAt(i, tone.setHex(CLOTH[Math.floor(rand() * CLOTH.length)] as number));
		// (Where they are in the sway, how readily they get up, and which way they face.)
		own.set([rand() * Math.PI * 2, 0.35 + rand() * 0.65, Math.sin(s.yaw), Math.cos(s.yaw)], i * 4);
		tone.setHex(SKIN[Math.floor(rand() * SKIN.length)] as number);
		face.set([tone.r, tone.g, tone.b], i * 3);
	}
	geo.setAttribute("own", new THREE.InstancedBufferAttribute(own, 4));
	geo.setAttribute("face", new THREE.InstancedBufferAttribute(face, 3));
	const mine = attribute<"vec4">("own", "vec4");
	const made = attribute<"vec2">("made", "vec2");
	const eager = ROUSED.mul(mine.y).clamp(0, 1);
	const beat = CLOCK.mul(mine.y.mul(2.2).add(4.6)).add(mine.x);
	// Arms: turned up and out about the shoulder as they're roused, and shaken.
	const isArm = made.x.abs();
	const lift = eager.mul(1.5).clamp(0, 1).mul(sin(beat).mul(0.14).add(0.86)).mul(2.75).mul(isArm);
	const [sn, cs] = [lift.sin().mul(made.x), lift.cos()];
	const from = positionGeometry.sub(vec3(made.x.mul(0.25), 1.2, 0));
	const raised = vec3(from.x.mul(cs).sub(from.y.mul(sn)), from.x.mul(sn).add(from.y.mul(cs)), from.z);
	const armed = raised.sub(from).mul(isArm);
	// The rest: a sway, and up and down on their feet.
	const sway = sin(CLOCK.mul(1.1).add(mine.x)).mul(positionGeometry.y).mul(0.035);
	const hop = sin(beat).abs().mul(eager).mul(0.2);
	const x = armed.x.add(sway);
	const z = armed.z;
	// (In the world's frame: the seat's own turn is in the instance's matrix, which has been applied already.)
	material.positionNode = positionLocal.add(
		vec3(x.mul(mine.w).add(z.mul(mine.z)), armed.y.add(hop), z.mul(mine.w).sub(x.mul(mine.z))),
	);
	// (The instance's colour is their clothes'; and lower down they're in each other's shade.)
	const shade = positionGeometry.y.mul(0.5).add(0.3).clamp(0.3, 1);
	material.colorNode = mix(vec3(1), attribute<"vec3">("face", "vec3").mul(2.2), made.y).mul(shade).mul(float(0.95));
	mesh.name = "the crowd in the stands";
	mesh.frustumCulled = false;
	return mesh;
}

/** The steps they stand on: each row its own, right down to the ground, so there's no seeing under them. */
function steps(): THREE.Mesh[] {
	const concrete = new THREE.MeshStandardMaterial({ color: 0x2c2d30, roughness: 0.95 });
	const out: THREE.Mesh[] = [];
	for (let r = 0; r < ROWS.count; r++) {
		const near = PIT.half + PIT.thick + ROWS.first - ROWS.deep / 2 + r * ROWS.deep;
		const from = r === 0 ? PIT.half + PIT.thick : near;
		const deep = near + ROWS.deep - from + (r === ROWS.count - 1 ? 1.5 : 0);
		const high = PIT.wall + r * ROWS.rise;
		for (let side = 0; side < 4; side++) {
			const m = new THREE.Mesh(new THREE.BoxGeometry(2 * (from + deep), high, deep), concrete);
			const yaw = (side * Math.PI) / 2;
			m.rotation.y = yaw;
			m.position.set(Math.sin(yaw) * (from + deep / 2), high / 2 - 0.01, Math.cos(yaw) * (from + deep / 2));
			out.push(big(m));
		}
	}
	return out;
}

/** A tower at each corner, its lamps turned down on the pit. */
function towers(): THREE.Object3D[] {
	const steel = new THREE.MeshStandardMaterial({ color: 0x24272c, roughness: 0.7, metalness: 0.4 });
	const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff1d8).multiplyScalar(2.4), fog: false });
	const far = PIT.half + PIT.thick + ROWS.first + ROWS.count * ROWS.deep + 1.2;
	const high = 19;
	return [0, 1, 2, 3].map((k) => {
		const g = new THREE.Group();
		const yaw = Math.PI / 4 + (k * Math.PI) / 2;
		const mast = new THREE.Mesh(new THREE.BoxGeometry(0.5, high, 0.5), steel);
		mast.position.y = high / 2;
		const head = new THREE.Group();
		const back = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.7, 0.25), steel);
		head.add(back);
		for (let i = 0; i < 4; i++)
			for (let j = 0; j < 2; j++) {
				const l = new THREE.Mesh(new THREE.CircleGeometry(0.42, 14), lamp);
				l.position.set((i - 1.5) * 1.08, (j - 0.5) * 1.16, 0.14);
				head.add(l);
			}
		head.position.y = high;
		head.rotation.order = "YXZ";
		head.rotation.set(0.62, Math.PI, 0);
		g.add(mast, head);
		g.position.set(Math.sin(yaw) * far * 1.36, 0, Math.cos(yaw) * far * 1.36);
		g.rotation.y = yaw;
		return g;
	});
}

export function stands(): THREE.Object3D[] {
	standsReset();
	return [...steps(), people(), ...towers()];
}
