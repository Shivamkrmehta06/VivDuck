// Turns a signed distance function into a smooth mesh (naive surface nets):
// how the duck gets one soft, seamless rubber body.
import * as THREE from 'three';

export const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const ellipsoid = (x, y, z, c, r) => {
  const p = [(x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]];
  const k0 = Math.hypot(...p);
  const k1 = Math.hypot(p[0] / r[0], p[1] / r[1], p[2] / r[2]);
  return k1 === 0 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
};
/** A cone with round ends from a (radius ra) to b (radius rb). */
export const roundCone = (x, y, z, a, b, ra, rb) => {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [x - a[0], y - a[1], z - a[2]];
  const t = Math.min(1, Math.max(0, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t) - (ra + (rb - ra) * t);
};

export function meshOf(sdf, lo, hi, step) {
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / step) + 1);
  const at = (i, j, k) => i + n[0] * (j + n[1] * k);
  const d = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++)
    for (let j = 0; j < n[1]; j++)
      for (let i = 0; i < n[0]; i++) d[at(i, j, k)] = sdf(lo[0] + i * step, lo[1] + j * step, lo[2] + k * step);
  const vertex = new Int32Array(d.length).fill(-1);
  const pos = [];
  const index = [];
  for (let k = 0; k < n[2] - 1; k++)
    for (let j = 0; j < n[1] - 1; j++)
      for (let i = 0; i < n[0] - 1; i++) {
        let count = 0;
        const sum = [0, 0, 0];
        const c = (b) => d[at(i + (b & 1), j + ((b >> 1) & 1), k + (b >> 2))];
        for (let a = 0; a < 8; a++)
          for (const bit of [1, 2, 4]) {
            if (a & bit) continue;
            const da = c(a);
            const db = c(a | bit);
            if (da < 0 === db < 0) continue;
            const t = da / (da - db);
            sum[0] += (a & 1) + (bit === 1 ? t : 0);
            sum[1] += ((a >> 1) & 1) + (bit === 2 ? t : 0);
            sum[2] += (a >> 2) + (bit === 4 ? t : 0);
            count++;
          }
        if (!count) continue;
        vertex[at(i, j, k)] = pos.length / 3;
        pos.push(lo[0] + (i + sum[0] / count) * step, lo[1] + (j + sum[1] / count) * step, lo[2] + (k + sum[2] / count) * step);
      }
  const quad = (a, b, c, e, flip) => (flip ? index.push(a, c, b, b, c, e) : index.push(a, b, c, b, e, c));
  for (let k = 1; k < n[2] - 1; k++)
    for (let j = 1; j < n[1] - 1; j++)
      for (let i = 1; i < n[0] - 1; i++) {
        const s = d[at(i, j, k)] < 0;
        const v = (x, y, z) => vertex[at(i - x, j - y, k - z)];
        if (s !== d[at(i + 1, j, k)] < 0) quad(v(0, 1, 1), v(0, 0, 1), v(0, 1, 0), v(0, 0, 0), !s);
        if (s !== d[at(i, j + 1, k)] < 0) quad(v(1, 0, 1), v(1, 0, 0), v(0, 0, 1), v(0, 0, 0), !s);
        if (s !== d[at(i, j, k + 1)] < 0) quad(v(1, 1, 0), v(0, 1, 0), v(1, 0, 0), v(0, 0, 0), !s);
      }
  const normal = new Float32Array(pos.length);
  const e = step * 0.5;
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
    const g = [sdf(x + e, y, z) - sdf(x - e, y, z), sdf(x, y + e, z) - sdf(x, y - e, z), sdf(x, y, z + e) - sdf(x, y, z - e)];
    const l = Math.hypot(...g) || 1;
    normal.set([g[0] / l, g[1] / l, g[2] / l], i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}
