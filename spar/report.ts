import type { Difficulty } from "../src/content/ai";
import { type FighterDef, heroes } from "../src/content/fighters";
import type { MoveId } from "../src/content/moves";
import { FEEL, type MatchResult, type Moment, spar } from "./sparring";

/** Group moments by what happened (numbers stripped), worst first. */
function groups(list: readonly Moment[], top = 12): string[] {
	const by = new Map<string, { n: number; worst: Moment }>();
	for (const m of list) {
		const key = `${m.who}: ${m.what.replace(/-?\d+(\.\d+)?/g, "#")}`;
		const g = by.get(key);
		if (!g) by.set(key, { n: 1, worst: m });
		else {
			g.n++;
			if (m.amount > g.worst.amount) g.worst = m;
		}
	}
	return [...by.entries()]
		.sort((a, b) => b[1].n - a[1].n)
		.slice(0, top)
		.map(
			([, g]) =>
				`  ${String(g.n).padStart(4)}×  ${g.worst.who}: ${g.worst.what}   (seed ${g.worst.seed} tick ${g.worst.tick})`,
		);
}

export interface ReportOptions {
	seeds: number;
	/** The first of them (1 if not given): so many more, and not the same ones again. */
	from?: number;
	levels: [Difficulty, Difficulty];
	place: "open" | "city";
	feel: boolean;
	maxTicks: number;
	endless?: boolean;
	swap?: boolean;
	bricks?: boolean;
	/** The two heroes, by name (as in `heroes()`); the first two if not given. */
	heroes?: readonly [string, string];
	/** Numbers to try in place of a hero's own, by name: `{ Vesper: { runSpeed: 8.5 } }` (for balancing). */
	tweak?: Readonly<Record<string, Partial<FighterDef>>>;
}

export async function run(o: ReportOptions): Promise<{ results: MatchResult[]; text: string }> {
	const results: MatchResult[] = [];
	const roster = heroes();
	const named = (n: string) => {
		const def = roster.find((d) => d.name.toLowerCase() === n.toLowerCase());
		if (!def) throw new Error(`No hero called ${n}`);
		return def;
	};
	const tried = (d: FighterDef): FighterDef => ({ ...d, ...(o.tweak?.[d.name] ?? {}) });
	const defs = (o.heroes ? [named(o.heroes[0]), named(o.heroes[1])] : roster).map(tried);
	const from = o.from ?? 1;
	for (let s = from; s < from + o.seeds; s++) {
		const swap = o.swap && s % 2 === 0;
		results.push(
			await spar({
				seed: s,
				levels: o.levels,
				fighters: swap
					? [defs[1] as FighterDef, defs[0] as FighterDef]
					: [defs[0] as FighterDef, defs[1] as FighterDef],
				place: o.place,
				bricks: o.bricks,
				feel: o.feel,
				maxTicks: o.maxTicks,
				endless: o.endless,
				// Heroes alternate every fight, sides every other pair: every hero, side and level mixed.
				swapSides: o.swap && Math.floor((s - 1) / 2) % 2 === 1,
			}),
		);
	}
	const out: string[] = [];
	const all = <K extends keyof MatchResult>(k: K) => results.flatMap((r) => r[k] as unknown as Moment[]);
	const minutes = results.reduce((s, r) => s + r.ticks, 0) / 3600;
	out.push(`${results.length} fights, ${o.levels.join(" vs ")}, ${o.place}, ${minutes.toFixed(1)} min of fighting`);

	// Who wins, by difficulty and by hero.
	const winsByLevel: Record<string, number> = {};
	const winsByHero: Record<string, number> = {};
	let kos = 0;
	for (const r of results) {
		if (r.winner === null) continue;
		kos++;
		winsByLevel[r.levels[r.winner]] = (winsByLevel[r.levels[r.winner]] ?? 0) + 1;
		winsByHero[r.heroes[r.winner]] = (winsByHero[r.heroes[r.winner]] ?? 0) + 1;
	}
	const length = results.filter((r) => r.winner !== null).map((r) => r.ticks / 60);
	out.push(
		`KOs ${kos}/${results.length}; wins by level ${JSON.stringify(winsByLevel)}; by hero ${JSON.stringify(winsByHero)}; fight length ${length.length ? (length.reduce((a, b) => a + b, 0) / length.length).toFixed(0) : "-"} s`,
	);

	const counts: Record<string, number> = {};
	for (const r of results) for (const [k, v] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + v;
	const per = (k: string) => ((counts[k] ?? 0) / minutes).toFixed(1);
	out.push(
		`per minute: attacks ${per("attack")}, hits ${per("hit")}, blocks ${per("block")}, parries ${per("parry")}, guard breaks ${per("guardBreak")}, grabs ${per("grabbed")}/${per("grab")}, breaks ${per("grabBreak")}, dodges ${per("dodge")}, stomps ${per("stomp")}, pounces ${per("pounce")}, props thrown ${per("propThrow")} (kicked ${per("propKick")}), swung ${per("swing")}, props hit ${per("propHit")}, slammed to the ground ${per("slam")}, building slams ${per("smash")} (broke through ${per("smashThrough")}), explosions ${per("explosion")}, knockdowns ${per("knockdown")}, super hurls ${per("superHurl")}, wall cracks ${per("wallCrack")}, dazed by a wall ${per("dazed")}`,
	);
	out.push(
		`hit while: ${Object.entries(counts)
			.filter(([k]) => k.startsWith("hitWhile:"))
			.sort((a, b) => b[1] - a[1])
			.map(([k, v]) => `${k.slice(9)} ${v}`)
			.join(", ")}`,
	);
	out.push(
		`opened by: ${Object.entries(counts)
			.filter(([k]) => k.startsWith("openedBy:"))
			.sort((a, b) => b[1] - a[1])
			.map(([k, v]) => `${k.slice(9)} ${v}`)
			.join(", ")}`,
	);
	out.push(
		`combos ending: ${[2, 3, 4, 5, 6].map((n) => `${n}${n === 6 ? "+" : ""} hits ${counts[`combo${n}`] ?? 0}`).join(", ")}`,
	);
	const tempo = results
		.flatMap((r) => r.tempo)
		.filter((t) => t > 0)
		.sort((a, b) => a - b);
	const q = (p: number) => (tempo[Math.floor(tempo.length * p)] ?? 0) / 60;
	out.push(
		`time between attacks: median ${q(0.5).toFixed(2)} s, 90% ${q(0.9).toFixed(2)} s, worst ${q(0.999).toFixed(1)} s; lulls over ${(150 / 60).toFixed(1)} s: ${results.reduce((s, r) => s + r.lulls.length, 0)}`,
	);

	// Moves: how often each is used and connects.
	const starts: Record<string, number> = {};
	const connects: Record<string, number> = {};
	for (const r of results) {
		for (const [k, v] of Object.entries(r.moveStarts)) starts[k] = (starts[k] ?? 0) + v;
		for (const [k, v] of Object.entries(r.moveConnects)) connects[k] = (connects[k] ?? 0) + v;
	}
	out.push("moves (started, connected):");
	out.push(
		`  ${Object.entries(starts)
			.sort((a, b) => b[1] - a[1])
			.map(([k, v]) => `${k} ${v}/${Math.round((100 * (connects[k] ?? 0)) / v)}%`)
			.join(", ")}`,
	);

	if (o.feel) {
		const sections: [string, Moment[]][] = [
			["pops (a body part jumping between frames)", all("pops")],
			["impact snaps (snapping into a hit, launch or daze; on purpose, but not too far)", all("impactSnaps")],
			["snaps (teleports and instant turns)", all("snaps")],
			["presses that did nothing", all("drops")],
			["hits that didn't touch", all("gaps")],
			["bodies inside each other", all("overlaps")],
			["stuck", all("stuck")],
			["hits with no visible reaction", all("flatHits")],
		];
		for (const [title, list] of sections) {
			out.push(`${title}: ${list.length}`);
			out.push(...groups(list));
		}
		// Do strikes touch what they hit?
		const touches = results.flatMap((r) => r.touches);
		const touching = (list: typeof touches) =>
			`${((100 * list.filter((t) => t.air < FEEL.touch).length) / Math.max(1, list.length)).toFixed(0)}% of ${list.length}`;
		const least = new Map<MoveId, typeof touches>();
		for (const t of touches) if (!t.blocked) least.set(t.move, [...(least.get(t.move) ?? []), t]);
		const middle = (list: typeof touches) => [...list].sort((a, b) => a.air - b.air)[list.length >> 1]?.air ?? 0;
		out.push(
			`strikes touching the body they hit: ${touching(touches.filter((t) => !t.blocked))}; blocked: ${touching(touches.filter((t) => t.blocked))}`,
			`  (each move, and the air at the middle one in cm; below zero, pressed in) ${[...least]
				.sort((a, b) => b[1].length - a[1].length)
				.map(([m, list]) => `${m} ${touching(list)} ${(100 * middle(list)).toFixed(0)}`)
				.join(", ")}`,
		);
		// Impact: does a bigger hit look and feel bigger?
		const impacts = results.flatMap((r) => r.impacts);
		const byMove = new Map<string, { n: number; dmg: number; stop: number; kb: number; react: number }>();
		for (const s of impacts) {
			const g = byMove.get(s.move) ?? { n: 0, dmg: 0, stop: 0, kb: 0, react: 0 };
			g.n++;
			g.dmg += s.damage;
			g.stop += s.hitStop;
			g.kb += s.knockback;
			g.react += s.reaction;
			byMove.set(s.move, g);
		}
		out.push("impact by move (avg damage, hit-stop ticks, knockback m/s, body moved cm):");
		for (const [m, g] of [...byMove.entries()].sort((a, b) => b[1].dmg / b[1].n - a[1].dmg / a[1].n)) {
			out.push(
				`  ${m.padEnd(14)} ${String(g.n).padStart(4)}×  dmg ${(g.dmg / g.n).toFixed(0).padStart(4)}  stop ${(g.stop / g.n).toFixed(1).padStart(4)}  kb ${(g.kb / g.n).toFixed(1).padStart(5)}  moved ${((100 * g.react) / g.n).toFixed(0).padStart(3)}`,
			);
		}
	}
	return { results, text: out.join("\n") };
}
