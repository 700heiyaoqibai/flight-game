// The world: a winding northern valley built as a heightfield grid, with
// a river along its floor, pine forest on the lower slopes, a village, two
// runways and the rally's eight target rings. Everything is generated from
// a fixed seed, so the valley is identical on every visit.

import { WORLD, COURSE, COLORS } from './config.js';
import { makeRandom, fbm2 } from './random.js';

// The valley centreline: where the river and the course run.
export function centerX(z) {
  return 620 * Math.sin(z * 0.00035) + 380 * Math.sin(z * 0.0009 + 1.7);
}

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Runways are straight, so each gets a fixed centre x and a z range; the
// terrain is blended flat inside them.
export const RUNWAYS = [
  { name: 'Aurora Field', cx: centerX(0), zTop: 430, zBot: -420, width: 46 },
  { name: 'Ridge End', cx: centerX(-9200), zTop: -8780, zBot: -9620, width: 46 },
];

function runwayBlend(x, z) {
  // Returns 0..1: how strongly the terrain is flattened to runway level.
  let best = 0;
  for (const r of RUNWAYS) {
    if (z > r.zTop + 90 || z < r.zBot - 90) continue;
    const dx = Math.abs(x - r.cx) / (r.width / 2 + 70);
    const dzTop = (r.zTop + 90 - z) / 90;
    const dzBot = (z - (r.zBot - 90)) / 90;
    const edge = Math.min(1, dzTop, dzBot, 1.6 - dx);
    best = Math.max(best, smoothstep(0, 0.55, edge));
  }
  return best;
}

function rawHeight(x, z) {
  const cx = centerX(z);
  const d = Math.abs(x - cx);
  // Rolling floor, gentle so takeoffs and landings feel fair.
  const floor = 26 * fbm2(x * 0.0016, z * 0.0016, 3) + 8 * Math.sin(z * 0.0011);
  // Ridges climb away from the valley, with rocky detail.
  const rise = Math.pow(smoothstep(WORLD.valleyHalf, 2500, d), 1.55);
  const ridge = rise * (WORLD.ridgeHeight + 190 * fbm2(x * 0.0009 + 7, z * 0.0009, 3));
  const detail = (fbm2(x * 0.008, z * 0.008, 3) - 0.5) * 26 * (0.25 + rise);
  let h = floor + ridge + detail;
  // Carve the river into the floor.
  if (d < WORLD.riverHalf + 26) {
    const t = smoothstep(WORLD.riverHalf + 26, WORLD.riverHalf - 10, d);
    h = h * (1 - t) + (floor - 4) * t;
  }
  // Flatten the runway strips to their floor level.
  const blend = runwayBlend(x, z);
  if (blend > 0) h = h * (1 - blend) + floor * blend;
  return h;
}

function cellColor(x, z, h, slope) {
  const cx = centerX(z);
  const d = Math.abs(x - cx);
  // The flattened runway strips sit on the centreline where the river is
  // carved; never paint them as water.
  if (runwayBlend(x, z) > 0.6) return COLORS.grassB;
  if (d < WORLD.riverHalf && h < 30) return COLORS.water;
  if (h > WORLD.snowLine + slope * 90) return COLORS.snow;
  if (slope > 0.62) return COLORS.rock;
  const patch = fbm2(x * 0.0011 + 31, z * 0.0011, 3);
  if (patch > 0.56 && h < 300) return COLORS.forest;
  if (patch < 0.4) return COLORS.meadow;
  // Alternate two grass tones in a soft checker of noise, not of grid.
  return fbm2(x * 0.01, z * 0.01, 2) > 0.5 ? COLORS.grassA : COLORS.grassB;
}

export class World {
  constructor(seed = 20261126) {
    const { cell, cols, rows, originX, originZ } = WORLD;
    this.cell = cell;
    this.cols = cols;
    this.rows = rows;
    this.originX = originX;
    this.originZ = originZ;
    this.heights = new Float32Array(cols * rows);
    this.colors = new Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      const z = originZ - r * cell;
      for (let c = 0; c < cols; c++) {
        const x = originX + c * cell;
        const h = rawHeight(x, z);
        this.heights[r * cols + c] = h;
        const slope = Math.abs(rawHeight(x + cell, z) - h) / cell + Math.abs(rawHeight(x, z - cell) - h) / cell;
        this.colors[r * cols + c] = cellColor(x, z, h, slope);
      }
    }
    this.rings = this.buildRings();
    this.trees = this.buildTrees(seed);
    this.houses = this.buildHouses(seed);
    this.clouds = this.buildClouds(seed);
  }

  heightAt(x, z) {
    const { cell, cols, rows, originX, originZ } = WORLD;
    const fx = (x - originX) / cell;
    const fz = (originZ - z) / cell;
    if (fx < 0 || fz < 0 || fx >= cols - 1 || fz >= rows - 1) return WORLD.ridgeHeight;
    const c0 = Math.floor(fx);
    const r0 = Math.floor(fz);
    const tx = fx - c0;
    const tz = fz - r0;
    const i = r0 * cols + c0;
    const a = this.heights[i];
    const b = this.heights[i + 1];
    const c = this.heights[i + cols];
    const d = this.heights[i + cols + 1];
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }

  colorAt(c, r) {
    if (c < 0 || r < 0 || c >= WORLD.cols || r >= WORLD.rows) return COLORS.rock;
    return this.colors[r * WORLD.cols + c];
  }

  buildRings() {
    const rng = makeRandom(977);
    const rings = [];
    const distances = [1250, 2350, 3350, 4350, 5350, 6350, 7250, 8050];
    for (let i = 0; i < COURSE.ringCount; i++) {
      const z = -distances[i];
      const cx = centerX(z);
      const offset = (i % 2 === 0 ? -1 : 1) * (60 + rng() * 110);
      const x = cx + offset;
      const floorH = this.heightAt(cx, z);
      const y = floorH + 74 + rng() * 46;
      // The ring faces along the course: its normal follows the centreline.
      const ahead = centerX(z - 120);
      const nx = (ahead - cx) / 120;
      const len = Math.hypot(nx, 1);
      rings.push({
        x, y, z,
        nx: nx / len, nz: -1 / len,
        state: 'open', // open | done | missed
        flash: 0,
      });
    }
    return rings;
  }

  buildTrees(seed) {
    const rng = makeRandom(seed + 5);
    const trees = [];
    for (let i = 0; i < 2600 && trees.length < 850; i++) {
      const z = 600 - rng() * 10200;
      const cx = centerX(z);
      const side = rng() < 0.5 ? -1 : 1;
      const x = cx + side * (90 + rng() * 1500);
      const h = this.heightAt(x, z);
      if (h > WORLD.snowLine - 60 || h < 4) continue;
      if (Math.abs(x - cx) < WORLD.riverHalf + 34) continue;
      if (runwayBlend(x, z) > 0.25) continue;
      if (fbm2(x * 0.0011 + 31, z * 0.0011, 3) < 0.47 && rng() < 0.72) continue;
      trees.push({ x, z, y: h, s: 13 + rng() * 13, shade: rng() });
    }
    return trees;
  }

  buildHouses(seed) {
    const rng = makeRandom(seed + 11);
    const houses = [];
    const villages = [
      { z: -2650, side: 1, n: 9 },
      { z: -5900, side: -1, n: 7 },
      { z: -8450, side: 1, n: 6 },
    ];
    const roofs = ['#a34a32', '#5d6e7a', '#7a4a5e', '#4a6741', '#8a6d3b'];
    for (const v of villages) {
      for (let i = 0; i < v.n; i++) {
        const z = v.z + (rng() - 0.5) * 420;
        const x = centerX(z) + v.side * (210 + rng() * 260);
        houses.push({
          x, z, y: this.heightAt(x, z),
          w: 16 + rng() * 10, h: 8 + rng() * 5,
          rot: rng() * Math.PI,
          roof: roofs[Math.floor(rng() * roofs.length)],
        });
      }
    }
    return houses;
  }

  buildClouds(seed) {
    const rng = makeRandom(seed + 23);
    const clouds = [];
    for (let i = 0; i < 30; i++) {
      const z = 400 - rng() * 10200;
      clouds.push({
        x: centerX(z) + (rng() - 0.5) * 3600,
        y: 640 + rng() * 380,
        z,
        w: 260 + rng() * 380,
        puff: rng(),
      });
    }
    return clouds;
  }
}
