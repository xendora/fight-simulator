import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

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
