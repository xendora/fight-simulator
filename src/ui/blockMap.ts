import { PAVING, pavements } from "../anim/paving";
import { type CityDef, cityArena, FITTINGS, isCity, type StructureDef } from "../content/city";
import { CANVAS, FRONTS } from "../content/outside";
import { PROP_SPECS } from "../content/props";
import { SIGNS } from "../content/signs";
import { MARKINGS } from "../content/streetMarks";

/**
 * The block, drawn: a picture of the real one, made from what the city is
 * built of (`cityArena`), so whatever is moved there has moved here. It's
 * seen from up over its south wall, looking north: everything on the ground
 * keeps its place, a little squashed from front to back, and whatever stands
 * up shows its front and its roof. Its colours are the page's, in either
 * look (`.block-map` in style.css).
 */

/** How much of its depth the ground has left, seen from up there, and how much of its height whatever stands on it. */
const DEEP = 0.62;
const TALL = 0.5;

/** What's in the picture (metres across, and down it): the block and its walls, and the tallest roof at the back. */
const FRAME = { x0: -31.4, x1: 31.4, y0: -26.2, y1: 19.8 } as const;
const WIDE = FRAME.x1 - FRAME.x0;
const HIGH = FRAME.y1 - FRAME.y0;

/** How wide the picture is for its height. */
export const MAP_SHAPE = WIDE / HIGH;

/** Down the picture, for somewhere so far south and so high up. */
const down = (z: number, up = 0) => z * DEEP - up * TALL;

/** Where somewhere is on the picture, in hundredths of it across and down. */
export function onMap(x: number, z: number, up = 0): { left: number; top: number } {
	return { left: ((x - FRAME.x0) / WIDE) * 100, top: ((down(z, up) - FRAME.y0) / HIGH) * 100 };
}

type Point = readonly [x: number, y: number];
const n = (v: number) => String(Math.round(v * 100) / 100);
/** A closed shape, as part of a path. */
const shape = (points: readonly Point[]) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
/** An upright one, by two of its corners. */
const box = (x0: number, y0: number, x1: number, y1: number) => `M${n(x0)} ${n(y0)}H${n(x1)}V${n(y1)}H${n(x0)}Z`;
const path = (name: string, d: string, style = "") =>
	d ? `<path class="${name}"${style ? ` style="${style}"` : ""} d="${d}"/>` : "";
const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** Which way the shadows go, for each metre of height: east, and a little south. */
const SHADOW = { x: 0.42, z: 0.16 } as const;

/** The shadow of an upright box on the ground. */
function shadow(x0: number, z0: number, x1: number, z1: number, height: number): string {
	const [a, b] = [height * SHADOW.x, height * SHADOW.z];
	return shape([
		[x0, down(z0)],
		[x1, down(z0)],
		[x1 + a, down(z0 + b)],
		[x1 + a, down(z1 + b)],
		[x0 + a, down(z1 + b)],
		[x0, down(z1)],
	]);
}

interface Block {
	x0: number;
	x1: number;
	z0: number;
	z1: number;
}
const footOf = ({
	center: c,
	size: s,
}: {
	center: { x: number; z: number };
	size: { x: number; z: number };
}): Block => ({
	x0: c.x - s.x / 2,
	x1: c.x + s.x / 2,
	z0: c.z - s.z / 2,
	z1: c.z + s.z / 2,
});

/** The front of a building between two heights, and the roof on it, edged with its coping. */
function standing({ x0, x1, z0, z1 }: Block, base: number, top: number): string {
	const edge = 0.45;
	return (
		path("front", box(x0, down(z1, top), x1, down(z1, base))) +
		path("coping", box(x0, down(z0, top), x1, down(z1, top))) +
		path("roof", box(x0 + edge, down(z0 + edge, top), x1 - edge, down(z1 - edge, top)))
	);
}

/** How the windows of a front are set: two metres from one to the next, a storey (three metres) up at a time. */
const WINDOW = { every: 2, storey: 3, wide: 1.05, sill: 1, head: 2.45 } as const;

/** The windows on a front, but for the ground floor's, and the shop's front or the door there. */
function windows({ x0, x1, z1 }: Block, height: number, glass: boolean): string {
	const across = Math.max(1, Math.floor((x1 - x0 - 0.8) / WINDOW.every));
	const first = (x0 + x1) / 2 - ((across - 1) * WINDOW.every) / 2;
	const wide = glass ? WINDOW.every - 0.35 : WINDOW.wide;
	const [sill, head] = glass ? [0.45, 2.75] : [WINDOW.sill, WINDOW.head];
	let d = "";
	for (let up = 0; up + head < height; up += WINDOW.storey)
		for (let i = 0; i < across; i++) {
			const x = first + i * WINDOW.every;
			d += box(x - wide / 2, down(z1, up + head), x + wide / 2, down(z1, up + (up === 0 && !glass ? 0.7 : sill)));
		}
	return path("panes", d);
}

/** What's on the front of a building: its door, the sign over that, and its awnings. */
function onFront(s: StructureDef): string {
	const { z1 } = footOf(s);
	const at = s.inside?.door;
	let d = "";
	if (at && at.nz > 0) {
		d += path("door", box(at.x - at.width / 2, down(z1, at.height), at.x + at.width / 2, down(z1)));
		const sign = SIGNS[s.name];
		const half = sign ? Math.min(s.size.x / 2 - 0.2, 0.4 + sign.text.length * 0.24) : 0;
		const x = Math.max(s.center.x - s.size.x / 2 + half, Math.min(s.center.x + s.size.x / 2 - half, at.x));
		if (sign)
			d += path(
				"sign",
				box(x - half, down(z1, at.height + 0.95), x + half, down(z1, at.height)),
				`fill:${hex(sign.board)}`,
			);
	}
	const size = FITTINGS.awning;
	for (const a of FRONTS[s.name]?.awnings ?? []) {
		const canvas = CANVAS[a.tint];
		if (a.wall !== 0 || !canvas) continue;
		const wide = a.w ?? size.w;
		const [y0, y1] = [down(z1, a.top), down(z1 + size.d, a.top - (a.h ?? size.h))];
		const strip = wide / (canvas.stripes * 2 + 1);
		for (const along of a.at) {
			const x0 = s.center.x + along - wide / 2;
			d += path("cloth", box(x0, y0, x0 + wide, y1), `fill:${hex(canvas.cloth)}`);
			const stripes = Array.from({ length: canvas.stripes }, (_, i) => x0 + strip * (i * 2 + 1));
			d += path("cloth", stripes.map((x) => box(x, y0, x + strip, y1)).join(""), `fill:${hex(canvas.other)}`);
		}
	}
	return d;
}

/** What's on its roof: the skylights, and then whatever stands up there, the furthest back first. */
function onRoof(s: StructureDef): string {
	const front = FRONTS[s.name];
	const { x, z } = s.center;
	const lights = (front?.skylights ?? []).map(([a, b, wide, deep]) =>
		box(x + a - wide / 2, down(z + b - deep / 2, s.height), x + a + wide / 2, down(z + b + deep / 2, s.height)),
	);
	const up = [...(front?.roof ?? [])].sort((a, b) => a[2] - b[2]);
	const stood = up.map(([what, a, b]) => {
		const size = FITTINGS[what];
		// (An aerial's a line; and a tank may be on the block that stands on the roof.)
		const half = what === "aerial" ? 0.07 : size.w / 2;
		const hut = s.top && Math.abs(x + a - s.top.center.x) < 1.5 && Math.abs(z + b - s.top.center.z) < 1.5;
		const base = hut ? (s.top?.height ?? s.height) : s.height;
		const at = { x0: x + a - half, x1: x + a + half, z0: z + b - size.d / 2, z1: z + b + size.d / 2 };
		const side = path(`stood is-${what}`, box(at.x0, down(at.z1, base + size.h), at.x1, down(at.z1, base)));
		const lid = path(`lid is-${what}`, box(at.x0, down(at.z0, base + size.h), at.x1, down(at.z1, base + size.h)));
		return what === "aerial" ? side : side + lid;
	});
	return path("skylight", lights.join("")) + stood.join("");
}

/** A building: a shut one with its windows and all that's on it, or an open one, a roof on its posts. */
function building(s: StructureDef): string {
	const foot = footOf(s);
	const posts = [foot.x0 + 0.3, foot.x1 - 0.3].map((x) =>
		box(x - 0.14, down(foot.z1, s.height), x + 0.14, down(foot.z1)),
	);
	const inside = s.open
		? path("posts", posts.join("")) + standing(foot, s.height - 0.55, s.height)
		: standing(foot, 0, s.height) + windows(foot, s.height, s.palette === "glass") + onFront(s);
	const top = s.top ? standing(footOf(s.top), s.top.base, s.top.height) : "";
	return `<g class="of-${s.palette}" data-of="${s.name}">${inside}${top}${onRoof(s)}</g>`;
}

/** A street lamp. */
function lamp({ at }: CityDef["props"][number]): string {
	const { y } = PROP_SPECS.lamp.half;
	return (
		path("post", box(at.x - 0.1, down(at.z, y * 2), at.x + 0.1, down(at.z))) +
		path("light", box(at.x - 0.32, down(at.z, y * 2 + 0.5), at.x + 0.32, down(at.z, y * 2 - 0.1)))
	);
}

/** Something on wheels, from above: its shape, and its cabin's roof. */
function parked(p: CityDef["props"][number]): string {
	const { x: hx, y: hy, z: hz } = PROP_SPECS[p.kind].half;
	const [sin, cos] = [Math.sin(p.yaw), Math.cos(p.yaw)];
	const outline = (w: number, back: number, front: number, up: number) =>
		shape(
			(
				[
					[-w, back],
					[w, back],
					[w, front],
					[-w, front],
				] as const
			).map(([a, b]) => [p.at.x + a * cos + b * sin, down(p.at.z - a * sin + b * cos, up)]),
		);
	const van = p.kind === "van";
	return (
		path("under", outline(hx, -hz, hz, 0)) +
		path("body", outline(hx, -hz, hz, hy), `fill:${hex(p.color ?? 0x8a8f94)}`) +
		path("cabin", outline(hx * 0.82, -hz * (van ? 0.94 : 0.66), hz * (van ? 0.5 : 0.34), hy * 1.3))
	);
}

/** What stands beyond the wall at the back, as far as the picture goes: so wide each, and so high over it. */
const FAR = [
	[6.5, 2.1],
	[4, 3.6],
	[7, 1.5],
	[5, 2.8],
	[3.5, 4.4],
	[6, 1.9],
	[4.5, 3.1],
	[8, 1.3],
	[4, 3.9],
	[6.5, 2.4],
	[8, 1.6],
] as const;

function beyond(from: number): string {
	let x: number = FRAME.x0;
	const blocks = FAR.map(([wide, high]) => {
		const at = x;
		x += wide;
		return box(at, from - high, Math.min(FRAME.x1, at + wide - 0.4), from);
	});
	return path("sky", box(FRAME.x0, FRAME.y0, FRAME.x1, from)) + path("far", blocks.join(""));
}

/** The whole of it, but for whose each place is. */
function draw(): string {
	const arena = cityArena();
	if (!isCity(arena)) return "";
	const half = arena.halfSize;
	const wall = 1;
	const ground = (r: Block) => box(r.x0, down(r.z0), r.x1, down(r.z1));
	const walks = pavements(arena).map(ground).join("");
	const marks = (of: string) =>
		MARKINGS.filter((m) => m.of === of)
			.map(({ at, line, stripes }) => {
				if (line)
					return ground(at) + ground({ x0: at.x1 - line, x1: at.x0 + line, z0: at.z0 + line, z1: at.z1 - line });
				if (!stripes) return ground(at);
				const every = stripes.x ?? stripes.z ?? 1;
				const along = stripes.x !== undefined;
				const [from, to] = along ? [at.x0, at.x1] : [at.z0, at.z1];
				let d = "";
				for (let v = from; v < to; v += every) {
					const end = Math.min(to, v + every * stripes.share);
					d += ground(along ? { ...at, x0: v, x1: end } : { ...at, z0: v, z1: end });
				}
				return d;
			})
			.join("");
	const shadows = arena.structures
		.map((s) => {
			const { x0, x1, z0, z1 } = footOf(s);
			return shadow(x0, z0, x1, z1, s.height);
		})
		.join("");
	// (Whatever's nearer covers what's behind it.)
	const things = [
		...arena.structures.map((s) => ({ z: footOf(s).z1, drawn: () => building(s) })),
		...arena.props
			.filter((p) => p.kind === "car" || p.kind === "van")
			.map((p) => ({ z: p.at.z + 1, drawn: () => parked(p) })),
		...arena.props.filter((p) => p.kind === "lamp").map((p) => ({ z: p.at.z, drawn: () => lamp(p) })),
	].sort((a, b) => a.z - b.z);
	const p = PAVING.plazaHalf;
	const plaza = { x0: -p, x1: p, z0: -p, z1: p };
	const out = half + wall;
	const viewBox = [FRAME.x0, FRAME.y0, WIDE, HIGH].map(n).join(" ");
	return `<svg class="block-map" viewBox="${viewBox}" aria-hidden="true" focusable="false">
${beyond(down(-out, 3))}
${path("road", box(-half, down(-half), half, down(half)))}
${path("plaza", ground(plaza))}${path("walk", walks)}
${path("white", marks("white"))}${path("ochre", marks("ochre"))}
${path("wall-face", box(-half, down(-half, 3), half, down(-half)))}
${path("shade", shadows)}
${path("wall-top", box(-out, down(-out, 3), out, down(-half, 3)) + box(-out, down(-out, 3), -half, down(half)) + box(half, down(-out, 3), out, down(half)) + box(-out, down(half), out, down(out)))}
${things.map((t) => t.drawn()).join("\n")}
</svg>`;
}

let drawn: string | null = null;
/** The picture (drawn the once: the block's always built the same). */
export function blockDrawing(): string {
	drawn ??= draw();
	return drawn;
}
