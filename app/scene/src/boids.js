// A school of fish: each keeps apart from close neighbours, swims the way the
// others swim and stays with the group, while avoiding the duck, the cursor
// and the edges of its water.
const SEE = 1.5;
const APART = 0.8;
const MIN = 0.45;
const MAX = 1.7;

export class Boids {
  /** [box] is { x: [lo, hi], y: [lo, hi], z: [lo, hi] }. */
  constructor(count, box, random = Math.random) {
    this.box = box;
    const at = ([lo, hi]) => lo + (hi - lo) * random();
    this.fish = Array.from({ length: count }, () => {
      const a = random() * Math.PI * 2;
      return { p: [at(box.x), at(box.y), at(box.z)], v: [Math.cos(a), 0, Math.sin(a) * 0.6] };
    });
  }

  /** [threats] are { x, z, r }: circles on the water to keep out of. */
  step(dt, threats = []) {
    const { fish, box } = this;
    const push = fish.map((f) => {
      const a = [0, 0, 0];
      const mid = [0, 0, 0];
      const way = [0, 0, 0];
      let n = 0;
      for (const o of fish) {
        if (o === f) continue;
        const d = [f.p[0] - o.p[0], f.p[1] - o.p[1], f.p[2] - o.p[2]];
        const len = Math.hypot(...d);
        if (len > SEE || len === 0) continue;
        n++;
        for (let i = 0; i < 3; i++) {
          mid[i] += o.p[i];
          way[i] += o.v[i];
          if (len < APART) a[i] += (d[i] / len) * (1 - len / APART) * 6;
        }
      }
      if (n) {
        for (let i = 0; i < 3; i++) {
          a[i] += (mid[i] / n - f.p[i]) * 0.35;
          a[i] += (way[i] / n - f.v[i]) * 1.1;
        }
      }
      for (const t of threats) {
        const dx = f.p[0] - t.x;
        const dz = f.p[2] - t.z;
        const len = Math.hypot(dx, dz) || 0.001;
        if (len < t.r) {
          const s = (1 - len / t.r) * 14;
          a[0] += (dx / len) * s;
          a[2] += (dz / len) * s;
        }
      }
      ['x', 'y', 'z'].forEach((k, i) => {
        const room = k === 'y' ? 0.12 : 1.6;
        a[i] += Math.max(0, box[k][0] + room - f.p[i]) * 5;
        a[i] -= Math.max(0, f.p[i] - box[k][1] + room) * 5;
      });
      a[1] -= f.v[1] * 2;
      return a;
    });
    fish.forEach((f, k) => {
      for (let i = 0; i < 3; i++) f.v[i] += push[k][i] * dt;
      const s = Math.hypot(...f.v) || 1;
      const to = Math.min(MAX, Math.max(MIN, s)) / s;
      ['x', 'y', 'z'].forEach((key, i) => {
        f.v[i] *= to;
        f.p[i] = Math.min(box[key][1], Math.max(box[key][0], f.p[i] + f.v[i] * dt));
      });
    });
  }
}
