// Shared scene description and scenario logic. Engine-agnostic: both runners
// build exactly this scene through the same adapter interface (see adapters/).

export const DT = 1 / 60;

// Building: a hollow tower of 1 m cubes, 14 x 14 footprint, 22 layers high.
// Outer walls are one chunk thick; every 4th layer (and the roof) is a full
// floor slab. That gives 2,008 chunks, base centred on the origin.
export const NX = 14;
export const NY = 22;
export const NZ = 14;
export const SLAB_LAYERS = [3, 7, 11, 15, 19, 21];
// Chunks are 0.98 m with a 2 cm gap between them. With chunks touching exactly
// (CHUNK_HALF=0.5) Rapier wedges the loosened wall solid; see RESULTS in run.mjs.
// Overridable through the CHUNK_HALF environment variable for that comparison.
export const CHUNK_HALF = Number((typeof process !== "undefined" && process.env?.CHUNK_HALF) || 0.49);
export const CHUNK_MASS = 200;
export const FRICTION = 0.6;
export const RESTITUTION = 0.1;

export const WALL_X = -NX / 2; // the building face the car hits

// The thrown car.
export const CAR = {
  half: [2.25, 0.75, 0.9],
  mass: 1500,
  start: [WALL_X - 20, 9, 0],
  velocity: [40, 2, 0],
};

export const FREE_RADIUS = 7; // scenario A: chunks this close to the impact break loose
export const BLAST_SPEED = 12; // scenario B: outward speed given to every chunk on impact

export function chunkGrid() {
  const chunks = [];
  for (let iy = 0; iy < NY; iy++) {
    const slab = SLAB_LAYERS.includes(iy);
    for (let ix = 0; ix < NX; ix++) {
      for (let iz = 0; iz < NZ; iz++) {
        const wall = ix === 0 || ix === NX - 1 || iz === 0 || iz === NZ - 1;
        if (!wall && !slab) continue;
        chunks.push({ ix, iy, iz, pos: [ix - NX / 2 + 0.5, iy + 0.5, iz - NZ / 2 + 0.5] });
      }
    }
  }
  return chunks;
}

const key = (ix, iy, iz) => (ix * 64 + iy) * 64 + iz;

// Scenario A rule, the one planned for the game: chunks within FREE_RADIUS of
// the impact break loose. Then a support check runs: any chunk that can no
// longer reach the ground through neighbouring intact chunks breaks loose too.
export function freedChunkIndices(chunks, impact) {
  const intact = new Map(); // grid key -> chunk index
  const freed = [];
  chunks.forEach((c, i) => {
    const d = Math.hypot(c.pos[0] - impact[0], c.pos[1] - impact[1], c.pos[2] - impact[2]);
    if (d <= FREE_RADIUS) freed.push(i);
    else intact.set(key(c.ix, c.iy, c.iz), i);
  });
  const supported = new Set();
  const queue = [];
  chunks.forEach((c, i) => {
    if (c.iy === 0 && intact.has(key(c.ix, c.iy, c.iz))) {
      supported.add(i);
      queue.push(i);
    }
  });
  const neighbours = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  while (queue.length) {
    const c = chunks[queue.pop()];
    for (const [dx, dy, dz] of neighbours) {
      const n = intact.get(key(c.ix + dx, c.iy + dy, c.iz + dz));
      if (n !== undefined && !supported.has(n)) {
        supported.add(n);
        queue.push(n);
      }
    }
  }
  for (const i of intact.values()) if (!supported.has(i)) freed.push(i);
  return freed;
}

export function stats(values) {
  if (values.length === 0) return { n: 0, mean: 0, median: 0, p95: 0, p99: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { n: values.length, mean, median: pick(0.5), p95: pick(0.95), p99: pick(0.99), max: sorted[sorted.length - 1] };
}
