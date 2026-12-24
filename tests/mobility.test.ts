import { afterEach, describe, expect, it } from "vitest";
import { Animator } from "../src/anim/animator";
import { CLEAR_TOLERANCE, Clearance } from "../src/anim/clearance";
import { newJoints } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { bodyScale } from "../src/content/fighters";
import { MOBILITY } from "../src/content/flow";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function fight(city: boolean, a: [number, number], b: [number, number]): Promise<Sim> {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

/**
 * Run a script for player 1, drawing them every tick as the game would
 * (posed, then kept clear of everything): returns anything drawn inside
 * something.
 */
function play(sim: Sim, ticks: number, script: (t: number) => InputFrame, each?: (t: number) => void): string[] {
	const clearance = new Clearance(sim.arena, sim.destruction ?? undefined, sim.props ?? undefined);
	const animator = new Animator();
	const joints = newJoints();
	const shift = { x: 0, y: 0, z: 0 };
	const inside: string[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([script(t), NEUTRAL]);
		sim.drainEvents();
		const f = sim.fighters[0];
		const pose = animator.update(f, 1, 1 / 60);
		const at = { x: f.pos.x, y: f.pos.y - 0.02, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
		const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shift);
		if (depth > CLEAR_TOLERANCE) {
			const doing = f.wallRun ? "on a wall" : f.gliding ? "gliding" : f.action.kind;
			inside.push(`tick ${t} (${doing}): ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`);
		}
		each?.(t);
	}
	return inside;
}

/** A full jump (Jump held two seconds, then let go). */
const JUMP = 125;

describe("gliding", () => {
	it("holding Jump while falling slows the fall to a steady sink and carries the fighter a long way", async () => {
		const land = async (glide: boolean) => {
			const sim = await fight(false, [-26, 0], [20, 10]);
			const [me] = sim.fighters;
			let sinkSeen = 0;
			let glided = 0;
			let landed = -1;
			let landedAt = 0;
			const inside = play(
				sim,
				700,
				(t) => {
					if (t < JUMP) return makeInput(0, 0, Button.Jump);
					// Over the top of the jump: stick forward, and (gliding) Jump held again.
					if (t > JUMP + 45) return makeInput(1, 0, glide ? Button.Jump : 0);
					return NEUTRAL;
				},
				(t) => {
					if (me.gliding) {
						glided++;
						if (glided > 30) sinkSeen = Math.max(sinkSeen, -me.vel.y);
					}
					if (landed < 0 && t > JUMP + 10 && me.grounded) {
						landed = t;
						landedAt = me.pos.x;
					}
				},
			);
			return { x: landedAt, landed, glided, sinkSeen, inside, facing: me.facing, gliding: me.gliding };
		};
		const dropped = await land(false);
		const glid = await land(true);
		expect(dropped.glided).toBe(0);
		expect(glid.glided).toBeGreaterThan(60);
		// Settled at the sink rate, well short of a fall's speed.
		expect(glid.sinkSeen).toBeCloseTo(MOBILITY.glide.sink, 1);
		// In the air much longer, and carried much further.
		expect(glid.landed).toBeGreaterThan(dropped.landed + 60);
		expect(glid.x).toBeGreaterThan(dropped.x + 8);
		// Down again, it's over; and nothing of them was ever drawn inside the floor.
		expect(glid.gliding).toBe(false);
		expect(glid.inside).toEqual([]);
		expect(dropped.inside).toEqual([]);
	});

	it("doesn't start on the way up, or in the first moment off the ground", async () => {
		const sim = await fight(false, [0, 0], [10, 10]);
		const [me] = sim.fighters;
		let early = false;
		// Jump held the whole time: a full charge, a leap, and still held.
		play(
			sim,
			JUMP + 30,
			(t) => (t === JUMP ? NEUTRAL : makeInput(0, 0, Button.Jump)),
			() => {
				if (me.gliding && (me.vel.y > 0 || me.airTicks < MOBILITY.glide.after)) early = true;
			},
		);
		expect(early).toBe(false);
	});
});

describe("wall-running", () => {
	// The apartments' west wall is at x = 14.5 and their roof at 12.4 m.
	const atApartments = () => fight(true, [12.6, -19], [-5, 5]);
	/** Run at the wall, hop, and keep pushing into it. */
	const intoWall = (t: number): InputFrame => makeInput(1, 0, t >= 20 && t < 23 ? Button.Jump : 0);

	it("pushing into a building's wall in the air runs the fighter up it and over onto the roof", async () => {
		const sim = await atApartments();
		const [me] = sim.fighters;
		let onWall = 0;
		let fastest = 0;
		// (Into the wall until they're over the top, then a step onto the roof and stop.)
		let over = -1;
		const climb = (t: number): InputFrame => {
			if (over < 0 && me.pos.y > 12.5) over = t;
			return over >= 0 && t > over + 20 ? NEUTRAL : intoWall(t);
		};
		const inside = play(sim, 220, climb, () => {
			if (me.wallRun) {
				onWall++;
				fastest = Math.max(fastest, me.vel.y);
				// Facing the wall (which is toward +x), once they've had a moment to turn to it: a quick
				// turn, not a snap round in one frame.
				if (onWall > 16) expect(Math.sin(me.facing)).toBeGreaterThan(0.9);
				expect(
					Math.abs(Math.atan2(Math.sin(me.facing - me.prevFacing), Math.cos(me.facing - me.prevFacing))),
				).toBeLessThan(0.3);
			}
		});
		expect(onWall).toBeGreaterThan(50);
		expect(fastest).toBeCloseTo(MOBILITY.wallRun.speed, 1);
		// Up on the roof, standing.
		expect(me.pos.y).toBeGreaterThan(12);
		expect(me.pos.x).toBeGreaterThan(14.5);
		expect(me.grounded).toBe(true);
		expect(me.wallRun).toBeNull();
		expect(inside).toEqual([]);
	});

	it("lets go when the stick does, and only works off the ground", async () => {
		// Walking into the wall without jumping: no climbing.
		const walked = await atApartments();
		play(walked, 120, () => makeInput(1, 0, 0));
		expect(walked.fighters[0].pos.y).toBeLessThan(0.2);

		// Up the wall, then the stick let go: they fall back to the street.
		const sim = await atApartments();
		const [me] = sim.fighters;
		let highest = 0;
		play(
			sim,
			260,
			(t) => (t < 50 ? intoWall(t) : NEUTRAL),
			() => {
				highest = Math.max(highest, me.pos.y);
			},
		);
		expect(highest).toBeGreaterThan(2);
		expect(highest).toBeLessThan(11);
		expect(me.pos.y).toBeLessThan(0.2);
	});

	it("Jump on the wall kicks off it, back and up, and that's the wall done with until they land", async () => {
		const sim = await atApartments();
		const [me] = sim.fighters;
		let kicked = { vx: 0, vy: 0 };
		let after = 0;
		play(
			sim,
			120,
			(t) => (t === 50 ? makeInput(1, 0, Button.Jump) : intoWall(t)),
			(t) => {
				if (t === 51) kicked = { vx: me.vel.x, vy: me.vel.y };
				if (t > 52 && me.wallRun) after++;
			},
		);
		expect(kicked.vx).toBeLessThan(-MOBILITY.wallRun.kick[0] * 0.8);
		expect(kicked.vy).toBeGreaterThan(MOBILITY.wallRun.kick[1] * 0.8);
		expect(after).toBe(0);
	});

	it("runs out: there's only so much wall in one jump", async () => {
		const sim = await atApartments();
		const [me] = sim.fighters;
		play(sim, 30, intoWall);
		expect(me.wallRun).not.toBeNull();
		me.wallTicks = MOBILITY.wallRun.max - 5;
		play(sim, 200, () => makeInput(1, 0, 0));
		expect(me.pos.y).toBeLessThan(0.2);
	});
});

describe("the walls round the arena", () => {
	/** Nobody's inside anything, and nobody's gone: how far out and how low they got, and how high they were as it ended. */
	const watched = (sim: Sim, ticks: number, script: (t: number) => InputFrame) => {
		const [me] = sim.fighters;
		let out = 0;
		let low = Number.POSITIVE_INFINITY;
		const inside = play(sim, ticks, script, () => {
			out = Math.max(out, Math.abs(me.pos.x), Math.abs(me.pos.z));
			low = Math.min(low, me.pos.y);
		});
		expect(inside).toEqual([]);
		return { out, low, y: me.pos.y };
	};

	it("can be run up, but not over: they come down again on this side", async () => {
		const sim = await fight(true, [28, -14], [0, 0]);
		const [me] = sim.fighters;
		let high = 0;
		const { out, low, y } = watched(sim, 260, (t) => {
			high = Math.max(high, me.pos.y);
			return makeInput(1, 0, t >= 12 && t < 40 ? Button.Jump : 0);
		});
		// (Up past the top of it, which is at 3 m, and no further out than it lets them be.)
		expect(high).toBeGreaterThan(3);
		expect(out).toBeLessThan(sim.arena.halfSize - me.def.radius);
		// (Still pushing at it, they don't hop up and down along the top.)
		expect(low).toBeGreaterThan(-0.01);
		expect(y).toBeLessThan(0.1);
	});

	it("hold in whoever comes at them higher up, gliding or flung", async () => {
		const sim = await fight(true, [8, -23], [0, 0]);
		const [me] = sim.fighters;
		const up = () => {
			me.pos = { x: 8, y: 20, z: -27 };
			me.prevPos = { ...me.pos };
			me.vel = { x: 0, y: 0, z: 0 };
			me.grounded = false;
		};
		up();
		const glided = watched(sim, 700, () => makeInput(0, -1, Button.Jump));
		expect(glided.out).toBeLessThan(sim.arena.halfSize - me.def.radius);
		expect(glided.low).toBeGreaterThan(-0.01);
		expect(glided.y).toBeLessThan(0.1);
		up();
		setAction(me, "launched", 600);
		me.vel = { x: 0, y: 2, z: -20 };
		const flung = watched(sim, 200, () => NEUTRAL);
		expect(flung.out).toBeLessThan(sim.arena.halfSize - me.def.radius);
		expect(flung.low).toBeGreaterThan(-0.01);
		expect(flung.y).toBeLessThan(0.1);
	});
});
