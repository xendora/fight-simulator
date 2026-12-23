import { afterEach, describe, expect, it, vi } from "vitest";
import { type Gait, gaitOf, Holds, holdOf, newHold } from "../src/anim/crowdActs";
import { FIGURE } from "../src/anim/limp";
import { cityArena } from "../src/content/city";
import { type Act, CAUSES, type Cause, CROWD, FEAR, FRIGHT } from "../src/content/crowd";
import { defaultPair } from "../src/content/fighters";
import type { PropDef } from "../src/content/props";
import { Crowd, type KeepOut, type Person, type Threat } from "../src/sim/crowd";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/**
 * What the street's people do about whatever frightens them: each thing has an answer of its own, somebody killed hushes
 * everyone near them, and somebody goes to them later.
 */

const DT = 1 / 60;
type At = { x: number; z: number };

/** So many people in an open street, all with somewhere to be and well out of it, and so many shades still in the ground. */
function street(count: number, seed = 3, shades = 0): Crowd {
	const c = new Crowd(60, [], count, seed, [], [], shades);
	c.people.forEach((p, k) => {
		if (!p.haunt) Object.assign(p, { x: 50, z: -50 + k * 2, nature: "busy", fan: -1 });
	});
	return c;
}

/** The two of them toe to toe there. */
const fightAt = (x: number, z: number): Threat[] => [
	{ x: x - 0.7, y: 0, z, speed: 0 },
	{ x: x + 0.7, y: 0, z, speed: 0 },
];

/** What somebody does, one thing after another, for so long. */
function acts(c: Crowd, p: Person, seconds: number, each: (t: number) => Parameters<Crowd["step"]> = () => [DT, []]) {
	const did: Act[] = [];
	for (let i = 0; i < seconds * 60; i++) {
		if (p.act && p.act !== did.at(-1)) did.push(p.act);
		c.step(...each(i * DT));
	}
	return did;
}

/** Something happens, near somebody or as far off as it frightens anyone: what they do about it. */
const HAPPENS: Record<Cause, (c: Crowd, p: Person, near: boolean) => Act[]> = {
	fighter: (c, p) => acts(c, p, 8, (t) => [DT, t < 0.1 ? [{ x: p.x + 2, y: 0, z: p.z, speed: 0 }] : []]),
	shade: (c, p) => {
		const shade = c.people.find((o) => o.haunt) as Person;
		c.shades.summon(1, { x: 0, z: 0 }, 0, 1, 0);
		Object.assign(shade, { x: p.x + 1.5, z: p.z, left: 0 });
		return acts(c, p, 8);
	},
	fire: (c, p) => acts(c, p, 8, () => [DT, [], undefined, undefined, undefined, [{ x: 0, y: 0, z: 0 }]]),
	death: (c, p) => {
		const other = c.people[1] as Person;
		Object.assign(other, { x: 0, z: 0 });
		c.strike({ x: 0, y: 1, z: 0 }, 0.3, 0, 0, 12);
		// (A second to come down, and before anybody's had time to go to them.)
		return acts(c, p, 5.7);
	},
	blast: (c, p, near) => loud("blast", c, p, near),
	collapse: (c, p, near) => loud("collapse", c, p, near),
	loud: (c, p, near) => loud("loud", c, p, near),
	blow: (c, p, near) => loud("blow", c, p, near),
};
function loud(why: Cause, c: Crowd, p: Person, near: boolean): Act[] {
	p.x = near ? 4 : 8;
	c.scare(why, { x: 0, y: 0, z: 0 }, 10);
	return acts(c, p, 8);
}

const ANSWERS: Record<Cause, { near: string[]; far: string[] }> = {
	fighter: { near: ["run"], far: ["run"] },
	blast: { near: ["crouch run"], far: ["crouch"] },
	shade: { near: ["ward"], far: ["ward"] },
	fire: { near: ["shield"], far: ["shield"] },
	// (Not all of them point.)
	collapse: { near: ["duck run", "duck run point"], far: ["duck", "duck point"] },
	death: { near: ["mouth"], far: ["mouth"] },
	loud: { near: ["ears run"], far: ["ears"] },
	blow: { near: ["flinch run"], far: ["flinch"] },
};

describe("fright by its cause", () => {
	it("each thing that frightens them has an answer of its own, near it and further off", () => {
		for (const why of CAUSES) {
			for (const near of [true, false]) {
				const did = new Set<string>();
				for (let seed = 1; seed <= 16; seed++) {
					const c = street(2, seed, 1);
					const p = c.people[0] as Person;
					Object.assign(p, { x: near ? 3 : 4.6, z: 0 });
					did.add(HAPPENS[why](c, p, near).join(" "));
					// (And then they're over it; or on their way over to whoever it is.)
					if (why === "death" && p.mood === "mourn") continue;
					expect([why, p.mood, p.why, p.act]).toEqual([why, "walk", null, null]);
				}
				expect([why, near, [...did].sort()]).toEqual([why, near, ANSWERS[why][near ? "near" : "far"]]);
			}
		}
		const first = CAUSES.map((why) => FRIGHT[why].near[0]?.act);
		expect(new Set(first).size).toBe(CAUSES.length);
	});

	it("the nervous end any of it by running", () => {
		for (const why of ["blast", "collapse", "loud", "blow"] as const) {
			const c = street(1);
			const p = c.people[0] as Person;
			Object.assign(p, { x: 8, z: 0, nature: "nervous" });
			c.scare(why, { x: 0, y: 0, z: 0 }, 10);
			expect(acts(c, p, 6).at(-1)).toBe("run");
		}
	});

	it("they leave off one thing for a worse one, and not for a lesser", () => {
		const at = { x: 0, y: 0, z: 0 };
		const c = street(1);
		const p = c.people[0] as Person;
		Object.assign(p, { x: 4, z: 0 });
		c.scare("loud", at, 10);
		expect(p.act).toBe("ears");
		c.scare("blow", at, 10);
		expect(p.act).toBe("ears");
		c.scare("blast", at, 10);
		expect(p.act).toBe("crouch");
		c.step(DT, [{ x: 2, y: 0, z: 0, speed: 0 }]);
		expect([p.act, p.why]).toEqual(["run", "fighter"]);
		// (Running, nobody stops to duck.)
		c.scare("collapse", at, 10);
		expect(p.act).toBe("run");
	});

	it("they back away from a fire, facing it, till they're out of the heat of it, and nobody walks into one", () => {
		const fires = [{ x: 0, y: 0, z: 0 }];
		const c = street(30);
		const p = c.people[0] as Person;
		Object.assign(p, { x: 2, z: 0, heading: -Math.PI / 2 });
		// (Everyone else means to go straight through it.)
		c.people.slice(1).forEach((o, k) => {
			Object.assign(o, {
				x: Math.sin(k) * 20,
				z: Math.cos(k) * 20,
				goalX: -Math.sin(k) * 20,
				goalZ: -Math.cos(k) * 20,
			});
		});
		for (let i = 0; i < 60 * 20; i++) {
			c.step(DT, [], undefined, undefined, undefined, fires);
			if (p.act === "shield") expect(Math.cos(p.heading - Math.atan2(-p.x, -p.z))).toBeGreaterThan(0.7);
			for (const o of c.people.slice(1)) expect(Math.hypot(o.x, o.z)).toBeGreaterThan(CROWD.heat - 0.3);
			if (i === 180) expect(Math.hypot(p.x, p.z)).toBeGreaterThan(CROWD.heat - 0.3);
		}
	});

	it("they back away from a shade that's come up beside them", () => {
		const c = street(1, 3, 1);
		const [p, shade] = c.people as [Person, Person];
		c.shades.summon(1, { x: 0, z: 0 }, 0, 1, 0);
		Object.assign(shade, { x: 0, z: 0, left: 0 });
		Object.assign(p, { x: 1, z: 0 });
		for (let i = 0; i < 90; i++) c.step(DT, []);
		expect(p.x).toBeGreaterThan(CROWD.haunted - 0.2);
	});

	it("goes the same way every time", () => {
		const play = () => {
			const c = new Crowd(40, [], 40, 9, [{ x: 0, z: 0 }], [], 3);
			const seen: unknown[] = [];
			for (let i = 0; i < 60 * 25; i++) {
				if (i % 200 === 150) c.scare("blast", { x: 5, y: 0, z: 5 }, 14, 3, 0);
				if (i % 300 === 100) c.scare("collapse", { x: -5, y: 0, z: 5 }, 9);
				if (i === 500) c.shades.summon(3, { x: 0, z: 6 }, 0, 1, 0);
				c.step(DT, fightAt(0, 0), undefined, undefined, undefined, i > 700 ? [{ x: 8, y: 0, z: 0 }] : []);
				if (i % 20 === 0) seen.push(c.people.map((p) => [p.x, p.z, p.mood, p.why, p.act]));
			}
			return seen;
		};
		expect(play()).toEqual(play());
	});
});

describe("somebody killed", () => {
	/** A dozen fans stood watching the two of them, their banners up; then somebody is killed there, right by the first few. */
	function killed(at: At) {
		const c = street(13);
		const fight = fightAt(0, 0);
		const [victim, ...fans] = c.people as [Person, ...Person[]];
		fans.forEach((p, k) => {
			const a = (k / fans.length) * Math.PI * 2;
			const ring = 7 + (k % 3);
			Object.assign(p, {
				x: Math.sin(a) * ring,
				z: Math.cos(a) * ring,
				ring,
				nature: "curious",
				notice: 0,
				fan: k % 2,
			});
		});
		for (let i = 0; i < 180; i++) c.step(DT, fight);
		expect(fans.every((p) => p.banner === 1)).toBe(true);
		Object.assign(victim, at);
		c.strike({ x: at.x, y: 1, z: at.z }, 0.3, 0, 0, 12, 0);
		while (victim.mood !== "dead") c.step(DT, fight);
		return { c, fight, victim, fans };
	}

	it("nobody within 10 m of them cheers, or holds a banner up, for 10 seconds", () => {
		const { c, fight, victim, fans } = killed({ x: 9, z: 0 });
		const off = (p: Person) => Math.hypot(p.x - victim.x, p.z - victim.z);
		let elsewhere = 0;
		for (let i = 0; i < 60 * FEAR.hush.lasts - 2; i++) {
			if (i % 10 === 0) for (const side of [0, 1]) c.cheerFor(side);
			c.step(DT, fight);
			for (const p of fans) {
				if (off(p) >= FEAR.hush.within) {
					if (p.cheer > 0 && p.banner > 0.9) elsewhere++;
					continue;
				}
				expect(p.cheer).toBe(0);
				// (Half a second to get it down.)
				if (i > 30) expect(p.banner).toBeLessThan(0.05);
			}
		}
		// Those who are nowhere near go on with it; and after that, so does everyone.
		expect(elsewhere).toBeGreaterThan(100);
		const near = fans.filter((p) => off(p) < FEAR.hush.within);
		expect(near.length).toBeGreaterThan(4);
		for (let i = 0; i < 240; i++) c.step(DT, fight);
		c.cheerFor(0);
		c.cheerFor(1);
		expect(near.filter((p) => p.banner > 0.9 && p.cheer > 0).length).toBeGreaterThan(2);
	});

	it("those who see it put a hand to their mouths, and once each", () => {
		const { c, fight, victim, fans } = killed({ x: 9, z: 0 });
		const near = fans.filter((p) => Math.hypot(p.x - victim.x, p.z - victim.z) < CROWD.horror - 0.5);
		expect(near.length).toBeGreaterThan(1);
		c.step(DT, fight);
		for (const p of near) expect([p.why, p.act]).toEqual(["death", "mouth"]);
		const again = new Map(near.map((p) => [p, 0]));
		let was = new Map(near.map((p) => [p, p.act]));
		for (let i = 0; i < 60 * 9; i++) {
			c.step(DT, fight);
			for (const p of near) if (p.act === "mouth" && was.get(p) !== "mouth") again.set(p, (again.get(p) as number) + 1);
			was = new Map(near.map((p) => [p, p.act]));
		}
		for (const n of again.values()) expect(n).toBe(0);
	});

	it("one or two go to them later, down on a knee, once the fight's not on top of them", () => {
		const kneeling = (p: Person) => p.mood === "mourn" && p.act === "kneel";
		let most = 0;
		for (let seed = 1; seed <= 6; seed++) {
			const c = street(20, seed);
			c.people.forEach((p, k) => {
				Object.assign(p, { x: Math.sin(k) * 9, z: Math.cos(k) * 9, goalX: 0, goalZ: 0 });
			});
			const victim = c.people[0] as Person;
			c.strike({ x: victim.x, y: 1, z: victim.z }, 0.3, 0, 0, 12, 0);
			const away = fightAt(-40, 0);
			let first = 0;
			const who = new Set<Person>();
			for (let i = 0; i < 60 * 24; i++) {
				c.step(DT, away);
				for (const p of c.people) {
					if (!kneeling(p)) continue;
					first ||= i * DT;
					who.add(p);
					const d = Math.hypot(p.x - victim.x, p.z - victim.z);
					expect(d).toBeLessThan(FEAR.mourn.beside + 0.3);
					expect(d).toBeGreaterThan(FEAR.mourn.beside - 0.3);
				}
			}
			expect(who.size).toBeGreaterThan(0);
			expect(who.size).toBeLessThanOrEqual(FEAR.mourn.most);
			expect(first).toBeGreaterThan(FEAR.mourn.after[0]);
			most = Math.max(most, who.size);
			// (And then they leave them.)
			for (let i = 0; i < 60 * 16; i++) c.step(DT, away);
			expect(c.people.some((p) => p.mood === "mourn")).toBe(false);
		}
		expect(most).toBe(2);
	});

	it("...as near as they can get, with something solid in the way of it", () => {
		// (A crate, right where they'd kneel.)
		const solid: KeepOut = (p, r, out) => {
			const [hx, hz] = [0.5 + r, 0.5 + r];
			const [dx, dz] = [p.x, p.z - 1];
			if (Math.abs(dx) >= hx || Math.abs(dz) >= hz) return false;
			const across = hx - Math.abs(dx) < hz - Math.abs(dz);
			Object.assign(out, {
				x: across ? Math.sign(dx) * (hx - Math.abs(dx)) : 0,
				y: 0,
				z: across ? 0 : Math.sign(dz || 1) * (hz - Math.abs(dz)),
			});
			return true;
		};
		for (let seed = 1; seed <= 8; seed++) {
			const c = street(2, seed);
			const [victim, other] = c.people as [Person, Person];
			Object.assign(victim, { x: 0, z: 0 });
			c.strike({ x: 0, y: 1, z: 0 }, 0.3, 0, 0, 12, 0);
			let knelt = false;
			for (let i = 0; i < 60 * 20 && !knelt; i++) {
				// (Somewhere about, till they go over.)
				if (other.mood !== "mourn") Object.assign(other, { x: seed - 4, z: 8 });
				c.step(DT, [], solid);
				knelt = other.act === "kneel";
			}
			expect([seed, knelt]).toEqual([seed, true]);
			expect(Math.hypot(other.x, other.z)).toBeLessThan(FEAR.mourn.beside + 0.4);
		}
	});

	it("...nobody does with the two of them still fighting there, and whoever's down there runs if they come", () => {
		const { c, fight, victim, fans } = killed({ x: 4, z: 0 });
		for (let i = 0; i < 60 * 15; i++) {
			c.step(DT, fight);
			expect(fans.some((p) => p.mood === "mourn")).toBe(false);
		}
		const away = fightAt(-40, 0);
		let i = 0;
		while (!fans.some((p) => p.act === "kneel") && i++ < 60 * 12) c.step(DT, away);
		const by = fans.find((p) => p.act === "kneel") as Person;
		c.step(DT, [{ x: victim.x + 1, y: 0, z: victim.z, speed: 0 }]);
		expect([by.mood, by.act]).toEqual(["flee", "run"]);
	});
});

describe("the fight frightens them by what it does", () => {
	const sims: Sim[] = [];
	afterEach(() => {
		for (const s of sims.splice(0)) s.dispose();
	});

	/** A round with the first of them there, pressing this, and the other a long way off: what everyone's fright is put down to. */
	async function round(x: number, z: number, press: (t: number) => InputFrame, ticks: number, props: PropDef[] = []) {
		const arena = cityArena();
		arena.props = props;
		arena.spawns = [
			{ x, y: 0, z },
			{ x: 20, y: 0, z: 20 },
		];
		const sim = await Sim.create({ arena, seed: 2, fighters: defaultPair() });
		sims.push(sim);
		const scare = vi.spyOn(sim.crowd as Crowd, "scare");
		for (let t = 0; t < ticks; t++) sim.step([press(t), NEUTRAL]);
		return { sim, scare, told: () => [...new Set(scare.mock.calls.map(([why]) => why))] };
	}
	const at = (t: number, from: number, till: number, button: number, x = 0) =>
		t >= from && t < till ? makeInput(x, 0, button) : NEUTRAL;

	it("a stomp and a thunderclap are loud; a wall broken is a building coming down", async () => {
		const stomp = await round(0, 6, (t) => (t < 120 ? at(t, 0, 120, Button.Jump) : at(t, 150, 215, Button.Dodge)), 420);
		expect(stomp.told()).toEqual(["loud"]);
		const clap = await round(0, 6, (t) => at(t, 0, 2, Button.Clap), 80);
		expect(clap.told()).toEqual(["loud"]);
		const wall = await round(-11.5, -19, (t) => at(t, 2, 3, Button.Tear, -1), 90);
		expect(wall.told()).toEqual(["collapse"]);
	});

	it("what's about to blow up is a fire to get back from; and then it's a blast", async () => {
		const { sim, told } = await round(0, 6, () => NEUTRAL, 1, [{ kind: "barrel", at: { x: 6, z: 12 }, yaw: 0 }]);
		const near = sim.crowd?.people[0] as Person;
		Object.assign(near, { x: 10, z: 12, mood: "walk", nature: "busy" });
		sim.props?.hit(0, sim.props.position(0), { x: 0, y: 0, z: 0 }, 9999);
		sim.step([NEUTRAL, NEUTRAL]);
		expect([near.why, near.act]).toEqual(["fire", "shield"]);
		for (let t = 0; t < 60; t++) sim.step([NEUTRAL, NEUTRAL]);
		expect(told()).toEqual(["blast"]);
	});
});

describe("how it looks", () => {
	const person = (o: Partial<Person>): Person => Object.assign(street(1).people[0] as Person, o);
	const EVERY: Act[] = ["crouch", "duck", "ward", "shield", "mouth", "ears", "flinch", "point", "kneel"];

	it("no two of the things they do look alike", () => {
		/** Where the hands and the head end up, from the hips as they stand: bent and let down as they are. */
		const shape = (act: Act) => {
			const h = newHold();
			expect(holdOf(person({ act, look: 2 }), 0, h)).toBe(true);
			const spot = (x: number, y: number, z: number) => {
				const up = FIGURE.spine + y;
				return [
					x,
					up * Math.cos(h.lean) - z * Math.sin(h.lean) - h.down,
					up * Math.sin(h.lean) + z * Math.cos(h.lean) - h.back,
				];
			};
			return [
				spot(0, FIGURE.neck, 0),
				...h.hands.map((r) => (r.there > 0 ? spot(r.x, r.y, r.z) : spot(0.25, -0.6, 0))),
			];
		};
		for (const a of EVERY)
			for (const b of EVERY) {
				if (a >= b) continue;
				const [p, q] = [shape(a), shape(b)];
				const apart = Math.max(
					...p.map((v, k) => Math.hypot(...v.map((n, i) => n - ((q[k] as number[])[i] as number)))),
				);
				expect([a, b, apart > 0.12]).toEqual([a, b, true]);
			}
	});

	it("both hands are where an arm can get to, and the feet on the ground, whichever hand they use", () => {
		const h = newHold();
		for (const act of EVERY)
			for (let look = 0; look < 6; look++)
				for (let t = 0; t < 3; t += 0.13) {
					holdOf(person({ act, look }), t, h);
					h.hands.forEach((r, k) => {
						const side = k === 0 ? 1 : -1;
						const far = Math.hypot(r.x - side * FIGURE.shoulder, r.y + FIGURE.shoulderDrop, r.z);
						if (r.there > 0) expect([act, k, far <= FIGURE.arm + 0.02]).toEqual([act, k, true]);
					});
					if (h.legs === 0) continue;
					for (const f of h.feet) {
						expect(f.y).toBeGreaterThanOrEqual(FIGURE.hip - FIGURE.leg);
						const reach = Math.hypot(f.y - (FIGURE.hip - h.down), f.z + h.back);
						expect([act, reach <= FIGURE.leg]).toEqual([act, true]);
					}
				}
	});

	it("they run in four ways, and mostly bent low from anything that's coming down", () => {
		const ways = (why: Cause) => {
			const of: Record<Gait, number> = { waving: 0, pumping: 0, covered: 0, looking: 0 };
			for (let look = 0; look < 1000; look++) of[gaitOf({ look, why })]++;
			return of;
		};
		const after = ways("fighter");
		for (const n of Object.values(after)) expect(n).toBeGreaterThan(100);
		// (Not everyone with both arms in the air.)
		expect(after.waving).toBeLessThan(300);
		const overhead = ways("collapse");
		expect(overhead.covered).toBeGreaterThan(after.covered);
		expect(Math.max(...Object.values(overhead))).toBe(overhead.covered);
	});

	it("they go into it and out of it, never snapping from one thing to the next", () => {
		const holds = new Holds(1);
		const p = person({ look: 2 });
		const want = newHold();
		const now = newHold();
		let was = 0;
		let lean = 0;
		const order: (Act | null)[] = [null, "ears", "duck", "run", "point", null];
		let biggest = 0;
		for (let i = 0; i < order.length * 40; i++) {
			p.act = order[Math.floor(i / 40)] as Act | null;
			const share = holds.ease(0, holdOf(p, i * DT, want) ? want : null, DT, now);
			biggest = Math.max(biggest, Math.abs(share - was), Math.abs(now.lean * share - lean));
			was = share;
			lean = now.lean * share;
		}
		expect(biggest).toBeLessThan(0.3);
		expect(was).toBeLessThan(0.01);
	});
});
