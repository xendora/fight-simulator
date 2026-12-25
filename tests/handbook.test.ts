import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The project's notes: `CLAUDE.md` at the root is their first page, with what holds everywhere, and the rest are beside
 * the code they're about. They're what keeps a rule from being missed, so they have to be short enough to be read, easy
 * to come by, and about files that are there.
 */
const root = fileURLToPath(new URL("..", import.meta.url));
const FIRST = "CLAUDE.md";
/** The most there may be of the first page, which is read every time, and of any other (bytes). */
const SHORT = 10_000;
const WHOLE = 25_000;

const under = (dir: string): string[] =>
	readdirSync(join(root, dir), { withFileTypes: true, recursive: true })
		.filter((f) => f.isFile())
		.map((f) => relative(root, join(f.parentPath, f.name)));
const files = [
	...readdirSync(root, { withFileTypes: true })
		.filter((f) => f.isFile())
		.map((f) => f.name),
	...["src", "tests", "e2e", "spar", "engines", ".github"].flatMap(under),
];
const notes = files.filter((f) => f.endsWith(".md") && f !== "README.md");
const read = (path: string) => readFileSync(join(root, path), "utf8");

/** Whatever a page names that looks like a file: `src/app.ts`, `rules/moving.ts` (from beside it), `crowd*.ts`. */
function named(page: string): string[] {
	return [...page.matchAll(/`([\w./*-]+\.(?:ts|css|html|yml|json|md))`/g)].map((m) => m[1] as string);
}

/** Is there one? By the end of its path, or, with no folder named, by its name. */
function isThere(name: string): boolean {
	const like = new RegExp(`(^|/)${name.replace(/[.]/g, "\\.").replace(/\*/g, "[^/]*")}$`);
	return files.some((f) => like.test(name.includes("/") ? f : basename(f)));
}

describe("the project's notes", () => {
	it("begin with a page short enough to be read every time", () => {
		expect(Buffer.byteLength(read(FIRST))).toBeLessThan(SHORT);
	});

	it("are all on its list, and each short enough to be read whole", () => {
		const list = new Set(named(read(FIRST)));
		for (const page of notes.filter((f) => f !== FIRST)) {
			expect(list, `${page} isn't on the list in ${FIRST}`).toContain(page);
			expect(Buffer.byteLength(read(page)), page).toBeLessThan(WHOLE);
		}
	});

	it("name no file that isn't there", () => {
		const gone = notes.flatMap((page) =>
			named(read(page))
				.filter((name) => !isThere(name))
				.map((name) => `${page}: ${name}`),
		);
		expect(gone).toEqual([]);
	});
});
