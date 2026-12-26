import type { OwnPower } from "./power";

/** Each hero's own power, drawn as the rest of them are (see `POWERS`). */
export const OWN_ICONS: Readonly<Record<OwnPower, string>> = {
	// Two hands meeting, and what comes off them.
	clap: `<path d="M3 7l6.5 5L3 17M21 7l-6.5 5L21 17"/><path d="M12 2v4.5M12 17.5V22M7.5 3l1.2 2.6M16.5 3l-1.2 2.6M7.5 21l1.2-2.6M16.5 21l-1.2-2.6"/>`,
	// Down into the ground, and the crack that runs off from there.
	fault: `<path d="M5 2v9M1.8 8L5 11.2 8.2 8"/><path d="M1 15h4.5l2 4.5 3-6 3 7 3-6 2.2 4 1.8-3.5H23"/><path d="M12 8.5V5M16.5 10l1.4-3.2M20.8 11.2l2-2.2"/>`,
	// Out in a wave, a loop at the end of it, and back the way it came.
	lash: `<path d="M1.5 12.5C4 5.5 7 5.5 9.5 10s5 4.5 7.5-.5"/><path d="M17 9.5c1.2-3.6 5.4-3.6 5.4-.3s-4.6 3.9-5.6.9"/><path d="M17 19H4.5M8.5 15.2l-4 3.8 4 3.8"/>`,
};

/**
 * The moves that have to rest between uses, as the HUD shows them (see `Hud.powers`) and as the buttons for them are
 * drawn on a touch screen: a name, and a drawing (24 × 24, in lines). In this order on the left side; mirrored on the
 * right. (The Clap button's name and drawing are the hero's own.)
 */
export const POWERS: readonly { id: string; name: string; icon: string }[] = [
	{
		// A dash, through a wall that's breaking.
		id: "tear",
		name: "Tear",
		icon: `<path d="M2 12h12M10 7l5 5-5 5"/><path d="M19 2v5l2.5 2.5L19 13v4l2 2v3"/>`,
	},
	{ id: "clap", name: "", icon: "" },
	{
		// A clock, and the time it takes going by. (Only where there is any: see BULLET_TIME.)
		id: "slow",
		name: "Slow",
		icon: `<circle cx="14" cy="12" r="8.2"/><path d="M14 7.2V12l3.4 2.2M1 7.5h3.2M.8 12h2.4M1 16.5h3.2"/>`,
	},
	{
		// Arms flung wide, and what was round them flung back.
		id: "burst",
		name: "Break",
		icon: `<circle cx="12" cy="7" r="2.3"/><path d="M12 10.5V16M12 11.5L7 8.5M12 11.5l5-3M12 16l-3 5M12 16l3 5"/><path d="M4.5 17a10 10 0 0 1-1.7-9.5M19.5 17a10 10 0 0 0 1.7-9.5M1 4l3 1.4M23 4l-3 1.4"/>`,
	},
	{
		// A body let go, and the streaks behind it.
		id: "hurl",
		name: "Hurl",
		icon: `<circle cx="16.5" cy="7.5" r="3.6"/><path d="M2.5 20.5c3.6-1.2 6.8-3.6 9.6-7.3M2.5 14c2.2-.6 4.2-2 6-4M9 21.5c2.4-1.2 4.6-3.4 6.4-6.4"/>`,
	},
];
