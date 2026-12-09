import { MOVES, type MoveId } from "../../content/moves";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import { Rng } from "../rng";
import { PlaceholderBot } from "./placeholderBot";

export type DummyMode = "stand" | "block" | "parry" | "attack" | "wander";
export const DUMMY_MODES: readonly DummyMode[] = ["stand", "block", "parry", "attack", "wander"];

/**
 * Practice partner for Phase 1. Every mode works through the same input
 * frames a player produces:
 * - stand: does nothing
 * - block: holds block
 * - parry: presses block just before your strikes land, then punishes
 * - attack: walks up and throws strings at you, to practise blocking and parrying
 * - wander: the old placeholder bot
 */
export class TrainingDummy {
	mode: DummyMode = "stand";
	private readonly rng: Rng;
	private readonly wanderer: PlaceholderBot;
	private blockTicks = 0;
	private counterIn = -1;
	private cooldown = 60;
	private string: number[] = [];

	constructor(seed: number) {
		this.rng = new Rng(seed ^ 0x9e3779b9);
		this.wanderer = new PlaceholderBot(seed);
	}

	think(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		switch (this.mode) {
			case "stand":
				return NEUTRAL;
			case "block":
				return makeInput(0, 0, Button.Block);
			case "parry":
				return this.parry(self, other);
			case "attack":
				return this.attack(self, other);
			case "wander":
				return this.wanderer.think(self, other);
		}
	}

	private parry(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		if (this.counterIn >= 0) {
			// Punish straight after a successful parry.
			if (this.counterIn-- === 0) return makeInput(0, 0, Button.Punch);
			return NEUTRAL;
		}
		if (self.action.kind === "guard" && self.action.connected) {
			this.blockTicks = 0;
			this.counterIn = 1;
			return NEUTRAL;
		}
		if (this.blockTicks > 0) {
			this.blockTicks--;
			return makeInput(0, 0, Button.Block);
		}
		const a = other.action;
		if (a.kind === "attack" && !a.connected) {
			const move = MOVES[a.move as MoveId];
			const untilActive = move.startup - a.frame;
			const near = Math.hypot(other.pos.x - self.pos.x, other.pos.z - self.pos.z) < 2.6;
			if (near && untilActive >= 1 && untilActive <= 4) {
				this.blockTicks = 20;
				return makeInput(0, 0, Button.Block);
			}
		}
		return NEUTRAL;
	}

	private attack(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = Math.hypot(dx, dz) || 1;
		if (this.string.length > 0) {
			const b = this.string.shift() as number;
			return makeInput(0, 0, b);
		}
		if (this.cooldown > 0) this.cooldown--;
		if (dist > 1.4) return makeInput(dx / dist, dz / dist, 0);
		if (this.cooldown > 0 || self.action.kind !== "free") return NEUTRAL;
		this.cooldown = this.rng.int(50, 110);
		// A short string with gaps between presses, e.g. punch, punch, kick.
		const pick = this.rng.int(0, 3);
		const presses =
			pick === 0
				? [Button.Punch]
				: pick === 1
					? [Button.Punch, Button.Punch]
					: pick === 2
						? [Button.Kick, Button.Kick]
						: [Button.Punch, Button.Punch, Button.Kick];
		for (const p of presses) this.string.push(p, 0, 0, 0, 0, 0, 0, 0);
		return NEUTRAL;
	}
}
