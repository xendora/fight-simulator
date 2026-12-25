import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

/**
 * Four letters for the rules a fight goes by: worked out from all the code there is to a round (whatever src/round.ts
 * needs to build one and play it, but for what's said of it in comments), and the physics engine's version. A fight kept
 * or sent as what was pressed in it (src/replay/tape.ts) comes out the same by these rules, and by no others.
 */
function rulesOf(root: string): string {
	const code = new Map<string, string>();
	const add = (path: string) => {
		if (code.has(path) || !existsSync(path)) return;
		const text = readFileSync(path, "utf8")
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.replace(/^\s*\/\/.*$|(?<=\s)\/\/ .*$/gm, "")
			.replace(/import type [^;]*;/g, "")
			.replace(/\s+/g, " ");
		code.set(path, text);
		for (const m of text.matchAll(/(?:import|export) [^'"()]*?from ?["'](\.[^"']+)["']/g)) {
			add(`${join(dirname(path), m[1] as string)}.ts`);
		}
	};
	add(join(root, "src/round.ts"));
	const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
	const physics = Object.entries(lock.packages).filter(([name]) => name.includes("@dimforge/"));
	const all = [...code].map(([path, text]) => path.slice(root.length) + text).sort();
	return createHash("sha256")
		.update(all.join("\n") + JSON.stringify(physics))
		.digest("base64url")
		.slice(0, 4);
}

/**
 * The physics engine has its WebAssembly written out as text inside its script, which is what lets the unit tests run it
 * as it comes. The built game has the very same bytes as a file of their own: half a megabyte less to send, and a
 * browser gets it ready to run while it's still arriving (and keeps it ready for the next visit).
 */
function physicsFile(): Plugin {
	return {
		name: "physics-file",
		apply: "build",
		transform: {
			filter: { id: /rapier3d-simd-compat[\\/]dist[\\/]rapier\.mjs$/ },
			handler(code) {
				const written = /module_or_path:\w+\.toByteArray\("([A-Za-z0-9+/=]+)"\)\.buffer/.exec(code);
				if (!written) return this.error("the physics engine's WebAssembly isn't where it was in its script");
				const source = Buffer.from(written[1] as string, "base64");
				const file = this.emitFile({ type: "asset", name: "physics.wasm", source });
				return { code: code.replace(written[0], `module_or_path:import.meta.ROLLUP_FILE_URL_${file}`), map: null };
			},
		},
	};
}

/**
 * Has the page ask for all of the game at once, as it opens (its scripts would each only be known of once the one before
 * had come), and tells it how much there is to fetch (bytes, as they're sent), for the loading screen: see src/main.ts.
 */
function fetchedAtOnce(): Plugin {
	return {
		name: "fetched-at-once",
		apply: "build",
		transformIndexHtml: {
			order: "post",
			handler(html, { bundle }) {
				const files = Object.values(bundle ?? {});
				const chunks = files.flatMap((f) => (f.type === "chunk" ? [f] : []));
				// The game and everything it can't start without.
				const needed = new Set<string>();
				const add = (name: string) => {
					if (needed.has(name)) return;
					needed.add(name);
					for (const other of chunks.find((c) => c.fileName === name)?.imports ?? []) add(other);
				};
				for (const c of chunks) if (c.facadeModuleId?.endsWith("/src/game.ts")) add(c.fileName);
				let bytes = 0;
				const links: string[] = [];
				for (const c of chunks) {
					if (!needed.has(c.fileName)) continue;
					bytes += gzipSync(c.code).length;
					// (The first of them is on the page already.)
					if (!c.isEntry) links.push(`<link rel="modulepreload" crossorigin href="./${c.fileName}" />`);
				}
				if (links.length === 0) this.error("the game's own script wasn't found");
				const physics = files.find((f) => f.type === "asset" && f.fileName.endsWith(".wasm"));
				if (physics?.type !== "asset") return this.error("the physics engine's file wasn't found");
				bytes += gzipSync(physics.source).length;
				links.push(
					`<link rel="preload" as="fetch" type="application/wasm" crossorigin href="./${physics.fileName}" />`,
				);
				return html
					.replace('name="game-size" content="0"', `name="game-size" content="${bytes}"`)
					.replace("</head>", `${links.map((l) => `\t${l}\n`).join("")}\t</head>`);
			},
		},
	};
}

export default defineConfig({
	plugins: [physicsFile(), fetchedAtOnce()],
	define: { __RULES__: JSON.stringify(rulesOf(import.meta.dirname)) },
	// The painters (src/paint/studio.ts) are modules, as the rest of the game is.
	worker: { format: "es" },
	// Relative paths, so the built game works from any folder of any site.
	base: "./",
	server: { port: 5180, strictPort: true },
	preview: { port: 5181, strictPort: true },
	build: {
		target: "es2022",
		// (The renderer is the biggest script there is.)
		chunkSizeWarningLimit: 1500,
		rolldownOptions: {
			output: {
				// The physics engine and the renderer are most of the download and change far less
				// often than the game does: in files of their own, a returning player's browser keeps them.
				codeSplitting: {
					groups: [
						{ name: "physics", test: /node_modules[\\/]@dimforge/ },
						{ name: "renderer", test: /node_modules[\\/]three/ },
					],
				},
			},
		},
	},
});
