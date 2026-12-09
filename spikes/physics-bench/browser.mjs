// Runs the same scenarios as run.mjs, but inside a browser page.
import havokWasmUrl from "@babylonjs/havok/lib/esm/HavokPhysics.wasm?url";
import { runOne } from "./bench.mjs";

globalThis.__havokOptions = { locateFile: () => havokWasmUrl };

const RUNS = 3;
const status = document.getElementById("status");
const table = document.getElementById("table");
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const pause = () => new Promise((r) => setTimeout(r, 30));
const rows = [];

function render() {
  const head = ["scenario", "engine", "step mean ms", "step p95 ms", "step max ms", "tick mean ms", "tick p95 ms", "peak moving"];
  table.innerHTML =
    `<tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr>` +
    rows.map((r) => `<tr>${[r.scenario, r.engine, r.physMean, r.physP95, r.physMax, r.totalMean, r.totalP95, r.peakMoving].map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
}

try {
  for (const scenario of ["design", "worst"]) {
    for (const engine of ["rapier", "rapier-simd", "havok"]) {
      const results = [];
      for (let i = 0; i < RUNS; i++) {
        status.textContent = `running ${scenario} / ${engine} (${i + 1}/${RUNS})…`;
        await pause();
        results.push(await runOne(engine, scenario));
      }
      const m = (get) => +median(results.map(get)).toFixed(3);
      rows.push({
        scenario,
        engine,
        physMean: m((r) => r.all.phys.mean),
        physP95: m((r) => r.all.phys.p95),
        physMax: m((r) => r.all.phys.max),
        totalMean: m((r) => r.all.total.mean),
        totalP95: m((r) => r.all.total.p95),
        peakMoving: m((r) => r.all.peakMoving),
        settlePhysMean: results[0].settle ? m((r) => r.settle.phys.mean) : null,
        sanity: results[0].sanity,
      });
      render();
    }
  }
  status.textContent = `done — ${navigator.userAgent} — crossOriginIsolated: ${globalThis.crossOriginIsolated}`;
  globalThis.__benchResults = { done: true, userAgent: navigator.userAgent, isolated: globalThis.crossOriginIsolated, rows };
} catch (err) {
  status.textContent = `failed: ${err?.stack ?? err}`;
  globalThis.__benchResults = { done: true, error: String(err?.stack ?? err) };
}
