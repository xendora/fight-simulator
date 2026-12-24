import { expect, test } from "@playwright/test";
import { CAUSES } from "../src/content/coach";
import { Button } from "../src/sim/input";
import { byHand, type Frames } from "./support";

/**
 * What a player who loses is told beat them: a line on the round's card, the two things that cost the most on the
 * match's result, and a drill for the first of them, which leads back to the fight.
 */

type Handle = NonNullable<Window["__fight"]>;

test("lost, it says what beat them, has a drill for it, and the drill leads back to the fight; won, it says nothing", async ({
	page,
}) => {
	await page.goto("/?quality=low&look=comic");
	await byHand(page);
	const got = await page.evaluate(
		async ({ PUNCH, GRAB }) => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Frames };
			const menu = document.getElementById("menu") as HTMLElement;
			const said = (css: string) =>
				[...document.querySelectorAll(css)].filter((e) => e.checkVisibility()).map((e) => e.textContent ?? "");
			// (What the screen is for, and not the row that's for keeping or watching the fight itself.)
			const buttons = () => said("#menu nav:not(.fought) button");
			// (A screen that has come up by itself takes no press for a moment.)
			const settled = () => new Promise((r) => setTimeout(r, 600));
			const at = (screen: string) => () => menu.dataset.screen === screen;
			const match = () => {
				if (!app.match) throw new Error("no match");
				return app.match;
			};
			/** The opponent does one thing: walks up to them, and once they're on their feet, this. */
			const foe = (button: number) => {
				const { ai } = app as unknown as { ai: { think: (self: At, other: At) => unknown } };
				type At = { pos: { x: number; z: number }; action: { kind: string } };
				ai.think = (self, other) => {
					const [x, z] = [other.pos.x - self.pos.x, other.pos.z - self.pos.z];
					const d = Math.hypot(x, z);
					if (d > 1.2) return { moveX: x / d, moveZ: z / d, buttons: 0 };
					const now = app.sim.tick % 30 === 0 && ["free", "held"].includes(other.action.kind);
					return { moveX: 0, moveZ: 0, buttons: now ? button : 0 };
				};
			};
			await lab.pick("select");
			await lab.pick("fight");
			// A round of standing there, and one of being grabbed.
			await lab.till("the first round", () => app.match?.phase === "fight");
			foe(PUNCH);
			app.sim.fighters[0].hp = 400;
			await lab.till("losing it", () => match().phase === "roundOver", 60 * 90);
			await lab.till("its card", () => said(".hud-card").length > 0);
			const card = said(".hud-card .coach");
			await lab.till("the second round", () => match().phase === "fight");
			foe(GRAB);
			app.sim.fighters[0].hp = 150;
			await lab.till("losing that", () => match().decided, 60 * 90);
			const during = said("#hud .coach");
			await lab.till("the result", at("result"));
			const result = { lines: said("#menu .beaten li"), buttons: buttons() };
			await settled();
			await lab.pick("drill");
			await lab.till("the drill", () => app.mode === "lesson" && said(".hud-lesson").length > 0);
			const drill = { cause: app.drill?.cause, panel: said(".hud-lesson")[0] };
			await lab.key("Escape");
			const paused = buttons();
			await lab.pick("resume");
			// It punches: held behind their guard, that's the drill done.
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyL" }));
			await lab.till("the drill done", at("drilled"));
			window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyL" }));
			const done = {
				words: said("#menu .menu-note"),
				buttons: buttons(),
				learned: localStorage.getItem("fight.learned"),
			};
			await settled();
			await lab.pick("rematch");
			await lab.till("the fight again", () => app.mode === "match" && app.match?.phase === "fight");
			const back = { drill: app.drill, lesson: app.lesson, round: match().round };
			// This time it's them who's beaten, on time.
			app.sim.fighters[1].hp = 1;
			app.sim.rules.timeLimit = app.sim.tick + 1;
			await lab.till("winning it", () => match().phase === "roundOver");
			await lab.till("its card", () => said(".hud-card").length > 0);
			return { card, during, result, drill, paused, done, back, won: said(".hud-card .coach") };
		},
		{ PUNCH: Button.Punch, GRAB: Button.Grab },
	);
	const { open, grabbed } = CAUSES;
	expect(got.card).toHaveLength(1);
	expect(got.card[0]).toMatch(/^Hit with no guard up (once|twice|\d+ times)\. Hold L when they come at you\.$/);
	expect(got.during).toEqual([]);
	// The one that cost the most first, and both of them with what they cost and what to do about it.
	expect(got.result.lines).toHaveLength(2);
	expect(got.result.lines[0]).toMatch(/^Hit with no guard up .* damage.*Hold L when they come at you\.$/);
	expect(got.result.lines[1]).toMatch(/^Grabbed .* damage.*tap I the moment they have you\.$/);
	expect(got.result.buttons.slice(0, 2)).toEqual(["Rematch", "Practise it"]);
	expect(got.drill.cause).toBe("open");
	expect(got.drill.panel).toContain(open.drill.title);
	expect(got.drill.panel).not.toContain(grabbed.drill.title);
	expect(got.drill.panel).toMatch(/^Practice.*Esc to pause, or to get back to a fight\.$/s);
	expect(got.paused.slice(0, 3)).toEqual(["Resume", "Back to the fight", "Start the drill again"]);
	expect(got.done.words.join(" ")).toMatch(/Hold L when they come at you\. Now do it in a fight\./);
	expect(got.done.buttons).toEqual(["Back to the fight", "Start the drill again", "Title"]);
	// (It isn't the guided first fight, which is still there to be had.)
	expect(got.done.learned).toBeNull();
	expect(got.back).toEqual({ drill: null, lesson: null, round: 1 });
	expect(got.won).toEqual([]);
});
