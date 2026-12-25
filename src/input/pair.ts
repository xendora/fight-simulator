import type { InputFrame } from "../sim/input";
import { connected, heldOn, makeOf } from "./gamepad";
import { HumanController } from "./humanController";
import type { Device, PlaysOn } from "./inHand";

/**
 * Two people at the one screen, each with a device of their own (the keyboard, or a gamepad): what either presses
 * moves their own fighter, and never the other's.
 */
export class Pair {
	readonly players: readonly [HumanController, HumanController];

	constructor(target: Window, on: readonly [PlaysOn, PlaysOn]) {
		this.players = [new HumanController(target, on[0]), new HumanController(target, on[1])];
		// (What's still down from saying they were ready is nothing to the fight.)
		this.inMenu = true;
		this.inMenu = false;
	}

	/** What each of them plays with (which can change: see `standIn`). */
	get on(): [PlaysOn, PlaysOn] {
		const [one, two] = this.players;
		return [one.on ?? "keyboard", two.on ?? "keyboard"];
	}

	/** The gamepad this one's playing with (null: it's the keyboard, or it has gone). */
	pad(side: 0 | 1): Gamepad | null {
		return connected().find((p) => p.index === this.on[side]) ?? null;
	}

	/** What this one has in their hands, to name its keys by. */
	device(side: 0 | 1): Device {
		return this.on[side] === "keyboard" ? "keyboard" : makeOf(this.pad(side)?.id);
	}

	/** Is this gamepad one of theirs? */
	has(index: number): boolean {
		return this.on.includes(index);
	}

	/** Whose gamepad has gone, if either's has (its battery, or its cable). */
	get missing(): 0 | 1 | null {
		const there = connected();
		const gone = this.on.findIndex((on) => on !== "keyboard" && !there.some((p) => p.index === on));
		return gone < 0 ? null : (gone as 0 | 1);
	}

	/** Theirs has gone, and somebody's pressed a button on one that's nobody's: that's theirs now. */
	private standIn(): void {
		const side = this.missing;
		if (side === null) return;
		const spare = connected().find((p) => !this.has(p.index) && heldOn(p) !== 0);
		if (spare) this.players[side].takeOver(spare.index);
	}

	/** What each of them is pressing, once a frame (see `HumanController.read`). */
	read(viewYaw: number): [InputFrame, InputFrame] {
		this.standIn();
		const [one, two] = this.players;
		return [one.read(viewYaw), two.read(viewYaw)];
	}

	/** The same as it stands after the frame's first tick (see `HumanController.held`). */
	held([one, two]: readonly [InputFrame, InputFrame]): [InputFrame, InputFrame] {
		return [this.players[0].held(one), this.players[1].held(two)];
	}

	/** A menu has come up, or gone: what's pressed for it is no move of either's. */
	set inMenu(up: boolean) {
		for (const p of this.players) p.inMenu = up;
	}

	dispose(): void {
		for (const p of this.players) p.dispose();
	}
}
