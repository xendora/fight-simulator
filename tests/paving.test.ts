import { describe, expect, it } from "vitest";
import { hash, PAVING, Paving, pavements, stoneHash, stoneOf } from "../src/anim/paving";
import { cityArena } from "../src/content/city";

describe("paving", () => {
	const city = cityArena();
	const paving = new Paving(city);

	it("has a sett, a flag, a plaza slab and a kerb stone somewhere", () => {
		const kinds = new Set<string>();
		for (let x = -29; x < 29; x += 0.37) for (let z = -29; z < 29; z += 0.41) kinds.add(paving.kindAt(x, z));
		for (const k of ["sett", "flag", "plaza", "kerb"]) expect(kinds).toContain(k);
	});

	it("puts every point of a stone on the same stone", () => {
		for (const kind of ["sett", "flag", "plaza"] as const) {
			for (let k = 0; k < 200; k++) {
				const x = -20 + hash(k) * 40;
				const z = -20 + hash(k + 0.5) * 40;
				const s = stoneOf(kind, x, z);
				expect(s.u).toBeGreaterThanOrEqual(0);
				expect(s.u).toBeLessThan(1);
				expect(Math.abs(x - s.cx)).toBeLessThanOrEqual(s.hx + 1e-6);
				expect(Math.abs(z - s.cz)).toBeLessThanOrEqual(s.hz + 1e-6);
				// Its middle is on itself.
				const m = stoneOf(kind, s.cx, s.cz);
				expect(m.cx).toBeCloseTo(s.cx, 6);
				expect(m.cz).toBeCloseTo(s.cz, 6);
			}
		}
	});

	it("lays setts no smaller than a tenth of a metre each way", () => {
		expect(Math.min(...PAVING.sett.lengths)).toBeGreaterThan(0.1);
		expect(PAVING.sett.course).toBeGreaterThan(0.1);
	});

	it("finds the stones round an impact", () => {
		const near = paving.stonesNear(0, 0, 1);
		expect(near.length).toBeGreaterThan(0);
		expect(near.every((s) => s.kind === "plaza")).toBe(true);
	});

	it("numbers stones by integer arithmetic alone (a PCG hash, as the shader does it in 32-bit unsigned integers)", () => {
		const M = 2n ** 32n;
		const reference = (a: number, b: number, salt: number) => {
			const n = (BigInt(a + 4096) + BigInt(b + 4096) * 8192n + BigInt(salt) * 67108864n) % M;
			const state = (n * 747796405n + 2891336453n) % M;
			const word = (((state >> ((state >> 28n) + 4n)) ^ state) * 277803737n) % M;
			return Number(((word >> 22n) ^ word) >> 8n) / 16777216;
		};
		for (let k = 0; k < 400; k++) {
			const a = Math.floor(hash(k) * 8000) - 4000;
			const b = Math.floor(hash(k + 0.5) * 8000) - 4000;
			const salt = k % 8;
			expect(stoneHash(a, b, salt)).toBe(reference(a, b, salt));
		}
		// (Exactly a float of 24 bits: the shader's float of it is the same number.)
		for (let k = 0; k < 50; k++) {
			const v = stoneHash(k, -k, 3);
			expect(Math.fround(v)).toBe(v);
		}
	});

	it("gives neighbouring stones different numbers", () => {
		for (const kind of ["sett", "flag", "plaza"] as const) {
			const stones = new Map<string, number>();
			const step = kind === "sett" ? 0.05 : 0.3;
			for (let x = -5; x < 5; x += step) {
				for (let z = -5; z < 5; z += step) {
					const s = stoneOf(kind, x, z);
					stones.set(`${s.cx.toFixed(4)},${s.cz.toFixed(4)}`, s.id);
				}
			}
			// (Of thousands, one pair may share a number by chance: it has 24 bits.)
			expect(new Set(stones.values()).size, kind).toBeGreaterThanOrEqual(stones.size - 2);
		}
	});

	it("lays the setts across the traffic", () => {
		// A road running along x (between the corner shop's pavement and the bank's), and one along z (between the
		// bank's and the plaza).
		expect(paving.kindAt(-20, -10)).toBe("sett");
		expect(paving.settAlongX(-20, -10)).toBe(false);
		expect(paving.kindAt(-12.8, 0)).toBe("sett");
		expect(paving.settAlongX(-12.8, 0)).toBe(true);
		// Laid along z, a sett is longer along z than across, and its numbers are its own.
		const s = paving.stoneAt(-20, -10);
		expect(s.hz).toBeGreaterThan(s.hx);
		expect(s.hx).toBeCloseTo(PAVING.sett.course / 2, 6);
		expect(Math.abs(-20 - s.cx)).toBeLessThanOrEqual(s.hx + 1e-9);
		expect(Math.abs(-10 - s.cz)).toBeLessThanOrEqual(s.hz + 1e-9);
		// Every point of it is on it.
		for (const [u, v] of [
			[0.1, 0.1],
			[0.9, 0.2],
			[0.5, 0.95],
		] as const) {
			const q = paving.stoneAt(s.cx + (u - 0.5) * 2 * s.hx, s.cz + (v - 0.5) * 2 * s.hz);
			expect(q.id).toBe(s.id);
		}
	});

	it("decides which way setts are laid in whole blocks of the street mask's texels", () => {
		expect(1024 % PAVING.blocks).toBe(0);
		expect(paving.settLay.length).toBe(PAVING.blocks * PAVING.blocks);
	});

	it("has every kerb's edge on a 5 cm grid (the street mask keeps where each is by it)", () => {
		for (const r of pavements(city)) {
			for (const e of [r.x0, r.x1, r.z0, r.z1]) expect(Math.abs(e * 20 - Math.round(e * 20))).toBeLessThan(1e-6);
		}
	});

	it("lays each pavement's flags whole from kerb to kerb, so no sliver of one is squeezed in beside a kerb or a wall", () => {
		// (What of its flag shows at a spot: how far it runs each way before something else is there.)
		const shows = (x: number, z: number, dx: number, dz: number) => {
			const s = paving.stoneAt(x, z);
			const same = (px: number, pz: number) => {
				if (paving.kindAt(px, pz) !== "flag") return false;
				const q = paving.stoneAt(px, pz);
				return Math.abs(q.cx - s.cx) + Math.abs(q.cz - s.cz) < 1e-6;
			};
			let run = 0.01;
			for (const way of [1, -1]) {
				for (let d = 0.01; same(x + dx * d * way, z + dz * d * way); d += 0.01) run += 0.01;
			}
			return run;
		};
		let beside = 0;
		let least = 1;
		for (const [n, r] of paving.pavements.entries()) {
			const K = PAVING.kerb.width;
			for (let t = 0.013; t < 1; t += 0.017) {
				const x = r.x0 + t * (r.x1 - r.x0);
				const z = r.z0 + t * (r.z1 - r.z0);
				for (const [px, pz, dx, dz] of [
					[x, r.z0 + K + 0.011, 0, 1],
					[x, r.z1 - K - 0.011, 0, 1],
					[r.x0 + K + 0.011, z, 1, 0],
					[r.x1 - K - 0.011, z, 1, 0],
				] as const) {
					// (Beside its own kerb, not the seam with another pavement laid over it, or the plaza's edge.)
					const out = dx ? [px + (px < x ? -0.1 : 0.1), pz] : [px, pz + (pz < z ? -0.1 : 0.1)];
					if (paving.kindAt(px, pz) !== "flag" || paving.kindAt(out[0] as number, out[1] as number) !== "kerb")
						continue;
					const run = shows(px, pz, dx, dz);
					least = Math.min(least, run);
					expect(run, `pavement ${n} at ${px.toFixed(2)}, ${pz.toFixed(2)}`).toBeGreaterThan(0.2);
					beside++;
				}
			}
		}
		expect(beside).toBeGreaterThan(1500);
	});

	it("gives a corner to one kerb, not half to each", () => {
		let corners = 0;
		for (const r of paving.pavements) {
			for (const [x, sx] of [
				[r.x0, 1],
				[r.x1, -1],
			] as const) {
				for (const [z, sz] of [
					[r.z0, 1],
					[r.z1, -1],
				] as const) {
					const on = (a: number, b: number) => paving.stoneAt(x + sx * a, z + sz * b);
					if (on(0.02, 0.02).kind !== "kerb" || on(0.24, 0.24).kind !== "kerb") continue;
					// (Unless another pavement's kerb crosses it, or the plaza's goes on past it.)
					if (paving.pavements.filter((q) => x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1).length > 1) continue;
					if (Math.max(Math.abs(x), Math.abs(z)) <= PAVING.plazaHalf) continue;
					const ids = [on(0.02, 0.02), on(0.24, 0.02), on(0.02, 0.24), on(0.24, 0.24), on(0.12, 0.13)].map((s) => s.id);
					expect(new Set(ids).size, `corner at ${x}, ${z}`).toBe(1);
					// The kerb round the corner is another stone.
					expect(on(0.12, 0.27).id).not.toBe(ids[0]);
					corners++;
				}
			}
		}
		expect(corners).toBeGreaterThan(25);
	});

	it("numbers a kerb stone the same from anywhere on it", () => {
		let checked = 0;
		for (let x = -29; x < 29; x += 0.37) {
			for (let z = -29; z < 29; z += 0.031) {
				if (paving.kindAt(x, z) !== "kerb") continue;
				const s = paving.stoneAt(x, z);
				const along = paving.kerbAlongX(x, z);
				// The same stone at its middle along the band.
				const [qx, qz] = along ? [s.cx, z] : [x, s.cz];
				if (paving.kindAt(qx, qz) !== "kerb" || paving.kerbAlongX(qx, qz) !== along) continue;
				const q = paving.stoneAt(qx, qz);
				if (Math.abs(q.cx - s.cx) + Math.abs(q.cz - s.cz) > 1e-9) continue;
				expect(q.id).toBe(s.id);
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(100);
	});
});
