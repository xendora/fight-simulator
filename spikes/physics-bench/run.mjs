// Runs every engine x scenario several times, each in a fresh process, and
// writes results.json plus a summary table.
// Usage: node run.mjs [runs] [all|perf|tunnel]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const RUNS = Number(process.argv[2] ?? 5);
const ONLY = process.argv[3] ?? "all";
const ENGINES = ["rapier", "rapier-simd", "havok"];
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const bench = (args, env = {}) =>
  JSON.parse(execFileSync(process.execPath, ["bench.mjs", ...args], { encoding: "utf8", env: { ...process.env, ...env } }).trim().split("\n").pop());

const previous = existsSync("results.json") ? JSON.parse(readFileSync("results.json", "utf8")) : {};
const out = { perf: [], tightlyPacked: [], tunnel: [], ...previous, node: process.version, runs: RUNS };
if (ONLY !== "tunnel") {
  out.perf = [];
  out.tightlyPacked = [];
}
if (ONLY !== "perf") out.tunnel = [];

for (const scenario of ONLY === "tunnel" ? [] : ["design", "worst"]) {
  for (const engine of ENGINES) {
    const results = [];
    for (let i = 0; i < RUNS; i++) results.push(bench([engine, scenario]));
    const m = (get) => +median(results.map(get)).toFixed(3);
    const row = {
      scenario,
      engine,
      info: results[0].info,
      freedChunks: results[0].freedChunks,
      physMean: m((r) => r.all.phys.mean),
      physP95: m((r) => r.all.phys.p95),
      physMax: m((r) => r.all.phys.max),
      totalMean: m((r) => r.all.total.mean),
      totalP95: m((r) => r.all.total.p95),
      totalMax: m((r) => r.all.total.max),
      first3sPhysMean: m((r) => r.firstThreeSeconds.phys.mean),
      first3sPhysP95: m((r) => r.firstThreeSeconds.phys.p95),
      peakMoving: m((r) => r.all.peakMoving),
      settlePhysMean: results[0].settle ? m((r) => r.settle.phys.mean) : null,
      settlePhysMax: results[0].settle ? m((r) => r.settle.phys.max) : null,
      events: results[0].events,
      sanity: results[0].sanity,
      series: results[0].series,
    };
    out.perf.push(row);
    console.log(
      `${scenario.padEnd(7)} ${engine.padEnd(12)} phys mean ${row.physMean} p95 ${row.physP95} max ${row.physMax} | total mean ${row.totalMean} p95 ${row.totalP95} max ${row.totalMax} | peak moving ${row.peakMoving}` +
        (row.settlePhysMean !== null ? ` | settle mean ${row.settlePhysMean} max ${row.settlePhysMax}` : "") +
        ` | displaced ${row.sanity.chunksDisplaced} carEnd ${row.sanity.carEnd}`,
    );
  }
}

// Behaviour check: the same design case with chunks touching exactly (no gap).
for (const engine of ONLY === "tunnel" ? [] : ["rapier-simd", "havok"]) {
  const r = bench([engine, "design"], { CHUNK_HALF: "0.5" });
  out.tightlyPacked.push({ engine, sanity: r.sanity, peakMoving: r.all.peakMoving });
  console.log(`no-gap ${engine.padEnd(12)} chunks displaced ${r.sanity.chunksDisplaced} of ${r.freedChunks} | car ended at ${r.sanity.carEnd}`);
}

const OFFSETS = [0, 1, 2, 3, 4, 5, 6, 7].map((j) => j / 8);
const variants = [
  { label: "rapier (CCD off)", args: ["rapier-simd"] },
  { label: "rapier (CCD on thrown body)", args: ["rapier-simd"], flags: ["--ccd"] },
  { label: "rapier (CCD on both bodies)", args: ["rapier-simd"], flags: ["--ccd-all"] },
  { label: "havok (default 200 m/s cap)", args: ["havok"] },
  { label: "havok (cap raised to 1000)", args: ["havok"], flags: ["--max-speed", "1000"] },
];
for (const wall of ONLY === "perf" ? [] : ["fixed", "loose"]) {
  for (const kind of ["fighter", "car"]) {
    for (const v of variants) {
      const cells = [];
      for (const speed of [50, 100, 200, 400]) {
        const rs = OFFSETS.map((o) => bench([...v.args, "tunnel", kind, String(speed), String(o), wall, ...(v.flags ?? [])]));
        const through = rs.filter((r) => r.passedThrough).length;
        const actual = rs[0].actualSpeed;
        out.tunnel.push({ variant: v.label, wall, kind, requestedSpeed: speed, actualSpeed: actual, passedThrough: through, tries: rs.length });
        cells.push(`${speed}: ${through}/${rs.length}${Math.abs(actual - speed) > 5 ? ` (ran at ${actual})` : ""}`);
      }
      console.log(`${wall.padEnd(5)} wall, ${kind.padEnd(7)} ${v.label.padEnd(28)} through: ${cells.join(" | ")}`);
    }
  }
}

writeFileSync("results.json", JSON.stringify(out));
console.log("wrote results.json");
