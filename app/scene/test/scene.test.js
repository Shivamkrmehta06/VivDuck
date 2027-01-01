import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Boids } from '../src/boids.js';
import { Quality, LEVELS } from '../src/quality.js';

const BOX = { x: [-6, 6], y: [-1, -0.3], z: [-4, 4] };
/** A repeatable stand-in for Math.random. */
const seeded = (s = 7) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
const run = (b, n, threats) => {
  for (let i = 0; i < n; i++) b.step(1 / 60, threats);
};
/** How much the fish swim the same way: 0 none, 1 all together. */
const order = (b) => {
  const near = b.fish.map((f) => {
    const o = b.fish.filter((g) => g !== f && Math.hypot(g.p[0] - f.p[0], g.p[2] - f.p[2]) < 1.2);
    if (!o.length) return null;
    const u = (v) => v.map((x) => x / Math.hypot(...v));
    return o.reduce((t, g) => t + u(f.v).reduce((s, x, i) => s + x * u(g.v)[i], 0), 0) / o.length;
  }).filter((x) => x != null);
  return near.reduce((a, b) => a + b, 0) / near.length;
};

test('fish stay in their water, at a sane speed', () => {
  const b = new Boids(50, BOX, seeded());
  run(b, 900);
  for (const f of b.fish) {
    ['x', 'y', 'z'].forEach((k, i) => assert.ok(f.p[i] >= BOX[k][0] && f.p[i] <= BOX[k][1]));
    const s = Math.hypot(...f.v);
    assert.ok(s > 0.44 && s < 1.71, `speed ${s}`);
  }
});

test('neighbours end up swimming the same way', () => {
  const b = new Boids(50, BOX, seeded());
  const before = order(b);
  run(b, 600);
  assert.ok(order(b) > 0.6 && order(b) > before, `${before} -> ${order(b)}`);
});

test('fish keep out of the way of the duck', () => {
  const b = new Boids(50, BOX, seeded());
  run(b, 600, [{ x: 0, z: 0, r: 2 }]);
  assert.equal(b.fish.filter((f) => Math.hypot(f.p[0], f.p[2]) < 0.9).length, 0);
});

test('slow frames lower the quality one level at a time, then give up', () => {
  const q = new Quality();
  const feed = (ms, n) => { for (let i = 0; i < n; i++) q.frame(ms); };
  feed(16, 1000);
  assert.equal(q.level, 0);
  feed(40, 65);
  assert.equal(q.level, 1);
  feed(40, 65 * (LEVELS.length - 2));
  assert.deepEqual([q.level, q.failed], [LEVELS.length - 1, false]);
  feed(40, 65);
  assert.equal(q.failed, true);
});

test('a page the browser holds back is not a slow computer', () => {
  const q = new Quality();
  for (let i = 0; i < 500; i++) q.frame(1000);
  assert.deepEqual([q.level, q.failed], [0, false]);
});

test('a single hiccup changes nothing', () => {
  const q = new Quality();
  for (let i = 0; i < 300; i++) q.frame(i % 40 === 0 ? 300 : 16);
  assert.equal(q.level, 0);
});
