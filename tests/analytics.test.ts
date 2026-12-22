import { describe, expect, it } from "vitest";
import { asksNotTo, measurementId, type Page, STATS_KEY, Usage } from "../src/analytics/ga";
import { type Params, type Playing, TRACKING, Tracker } from "../src/analytics/tracker";
import type { Store } from "../src/progress/profile";

interface Sent {
	event: string;
	params: Params;
}

function tracked(): { tracker: Tracker; sent: Sent[] } {
	const sent: Sent[] = [];
	return { tracker: new Tracker((event, params) => sent.push({ event, params })), sent };
}

const title: Playing = { mode: "title", game: null, active: true, about: {} };
const training: Playing = { mode: "training", game: "training", active: true, about: { hero: "Kestrel" } };
const match = (game: object, over: Partial<Playing> = {}): Playing => ({
	mode: "match",
	game,
	active: true,
	about: { hero: "Kestrel", opponent: "Basalt", difficulty: "normal" },
	...over,
});

/** So many seconds of this, a frame at a time. */
function run(tracker: Tracker, now: Playing, seconds: number): void {
	const frames = Math.round(seconds * 60);
	for (let i = 0; i < frames; i++) tracker.frame(now, 1 / 60);
}

const total = (sent: Sent[], mode: string) =>
	sent
		.filter((s) => s.event === "play_time" && s.params.mode === mode)
		.reduce((sum, s) => sum + Number(s.params.seconds), 0);

describe("what's counted of play", () => {
	it("a game started is told once, with its mode and who's in it", () => {
		const { tracker, sent } = tracked();
		const game = {};
		run(tracker, title, 2);
		run(tracker, match(game), 5);
		// (Every round of it is the same match.)
		run(tracker, match(game), 5);
		const starts = sent.filter((s) => s.event === "game_start");
		expect(starts).toEqual([
			{ event: "game_start", params: { mode: "match", hero: "Kestrel", opponent: "Basalt", difficulty: "normal" } },
		]);
	});

	it("the title screen is no game, and each match after it is one", () => {
		const { tracker, sent } = tracked();
		run(tracker, title, 1);
		run(tracker, match({}), 1);
		run(tracker, match({}), 1);
		run(tracker, title, 1);
		run(tracker, training, 1);
		run(tracker, title, 1);
		run(tracker, training, 1);
		expect(sent.filter((s) => s.event === "game_start").map((s) => s.params.mode)).toEqual([
			"match",
			"match",
			"training",
			"training",
		]);
	});

	it("time in a mode is sent as it's left, and adds up to what was spent there", () => {
		const { tracker, sent } = tracked();
		run(tracker, training, 150);
		run(tracker, title, 20);
		run(tracker, match({}), 45.2);
		tracker.flush();
		expect(total(sent, "training")).toBe(150);
		expect(total(sent, "title")).toBe(20);
		expect(total(sent, "match")).toBe(45);
		// (Sent as it goes, so a page shut without warning loses little.)
		const first = sent.find((s) => s.event === "play_time");
		expect(first?.params).toEqual({ mode: "training", seconds: TRACKING.every });
	});

	it("no time passes while paused, over, or out of view", () => {
		const { tracker, sent } = tracked();
		const game = {};
		run(tracker, match(game), 10);
		run(tracker, match(game, { active: false }), 300);
		run(tracker, match(game), 10);
		tracker.flush();
		expect(total(sent, "match")).toBe(20);
	});

	it("a match's end is told once, with its result and how long it was played", () => {
		const { tracker, sent } = tracked();
		const game = {};
		run(tracker, match(game), 30);
		tracker.over(match(game), { won: true, rounds: [2, 1], score: 1234.4 });
		tracker.over(match(game), { won: true, rounds: [2, 1], score: 1234.4 });
		const ends = sent.filter((s) => s.event === "game_end");
		expect(ends).toHaveLength(1);
		expect(ends[0]?.params).toEqual({
			mode: "match",
			hero: "Kestrel",
			opponent: "Basalt",
			difficulty: "normal",
			result: "win",
			won: 1,
			rounds_won: 2,
			rounds_lost: 1,
			score: 1234,
			seconds: 30,
		});
		// (Its time has gone too: nothing waits on the result screen.)
		expect(total(sent, "match")).toBe(30);
	});

	it("a loss and a draw are told apart, and neither counts as won", () => {
		const { tracker, sent } = tracked();
		const lost = {};
		const drawn = {};
		tracker.over(match(lost), { won: false, rounds: [0, 2], score: 0 });
		tracker.over(match(drawn), { won: null, rounds: [1, 1], score: 0 });
		const ends = sent.filter((s) => s.event === "game_end").map((s) => [s.params.result, s.params.won]);
		expect(ends).toEqual([
			["loss", 0],
			["draw", 0],
		]);
		// (Each was a game started, even ended in the frame it was first seen.)
		expect(sent.filter((s) => s.event === "game_start")).toHaveLength(2);
	});
});

function page(): Page & { loaded: string[] } {
	const loaded: string[] = [];
	return { loaded, load: (src) => loaded.push(src), globals: {} };
}

function memory(start: Record<string, string> = {}): Store & { kept: Record<string, string> } {
	const kept = { ...start };
	return {
		kept,
		getItem: (k) => kept[k] ?? null,
		setItem: (k, v) => {
			kept[k] = v;
		},
	};
}

/** What's waiting in Google's queue, as plain lists. */
const queued = (p: Page) => ((p.globals.dataLayer as ArrayLike<unknown>[] | undefined) ?? []).map((a) => Array.from(a));

describe("where it's sent", () => {
	it("a build is given a measurement ID or sends nothing", () => {
		expect(measurementId("G-AB12CD34EF")).toBe("G-AB12CD34EF");
		expect(measurementId(undefined)).toBeNull();
		expect(measurementId("")).toBeNull();
		expect(measurementId("UA-12345-1")).toBeNull();
		expect(measurementId('G-X"><script>')).toBeNull();
	});

	it("loads Google's script once, set up for no advertising, and queues events as it expects them", () => {
		const p = page();
		const usage = new Usage("G-TEST1234", memory(), p, false);
		expect(p.loaded).toEqual(["https://www.googletagmanager.com/gtag/js?id=G-TEST1234"]);
		usage.send("game_start", { mode: "match" });
		const q = queued(p);
		expect(q[0]).toEqual([
			"consent",
			"default",
			{ ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" },
		]);
		expect(q.find((c) => c[0] === "config")?.[1]).toBe("G-TEST1234");
		expect(q.at(-1)).toEqual(["event", "game_start", { mode: "match" }]);
		// (Each entry is a call's own arguments, which is all Google's script reads from its queue.)
		const raw = (p.globals.dataLayer as unknown[])[0];
		expect(Object.prototype.toString.call(raw)).toBe("[object Arguments]");
	});

	it("turned off, nothing is loaded or sent, and the choice is kept", () => {
		const p = page();
		const store = memory({ [STATS_KEY]: "off" });
		const usage = new Usage("G-TEST1234", store, p, false);
		usage.send("game_start", { mode: "match" });
		expect(p.loaded).toEqual([]);
		expect(queued(p)).toEqual([]);
		expect(p.globals["ga-disable-G-TEST1234"]).toBe(true);
		// Turned on, it starts; off again, it stops at once (Google's own switch), and loads nothing twice.
		usage.set(true);
		expect(store.kept[STATS_KEY]).toBe("on");
		expect(p.loaded).toHaveLength(1);
		expect(p.globals["ga-disable-G-TEST1234"]).toBe(false);
		usage.set(false);
		const before = queued(p).length;
		usage.send("play_time", { mode: "match", seconds: 60 });
		expect(queued(p)).toHaveLength(before);
		expect(p.globals["ga-disable-G-TEST1234"]).toBe(true);
		usage.set(true);
		expect(p.loaded).toHaveLength(1);
	});

	it("a browser that asks not to be tracked is left alone, unless the player says otherwise", () => {
		expect(asksNotTo({ globalPrivacyControl: true })).toBe(true);
		expect(asksNotTo({ doNotTrack: "1" })).toBe(true);
		expect(asksNotTo({})).toBe(false);
		const p = page();
		expect(new Usage("G-TEST1234", memory(), p, true).on).toBe(false);
		expect(p.loaded).toEqual([]);
		expect(new Usage("G-TEST1234", memory({ [STATS_KEY]: "on" }), page(), true).on).toBe(true);
	});
});
