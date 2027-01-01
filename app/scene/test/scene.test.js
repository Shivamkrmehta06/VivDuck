import { test } from 'node:test';
import assert from 'node:assert/strict';

import { paintDuck } from '../src/duck-art.js';
import { makeDuck, UNIT } from '../src/duck.js';
import { PADS } from '../src/plants.js';
import { Quality, LEVELS } from '../src/quality.js';

/** A repeatable stand-in for Math.random. */
const seeded = (s = 7) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
/** The duck on a page like the home page or, on the left, the login page. */
const afloat = (duckX = 980, options = {}) => {
  const d = makeDuck({ pads: PADS, random: seeded(), ...options });
  d.resize(1280, 800, 1, { duckX, waterY: 560, duckH: 280, roam: 150 });
  return d;
};
const run = (d, seconds, each = () => {}) => {
  for (let i = 0; i < seconds * 60; i++) {
    each(i);
    d.step(1 / 60);
  }
};

test('the duck swims about but stays in its own part of the pond', () => {
  for (const x of [980, 300]) {
    const d = afloat(x);
    const seen = [Infinity, -Infinity];
    run(d, 180, () => {
      seen[0] = Math.min(seen[0], d.duck.x);
      seen[1] = Math.max(seen[1], d.duck.x);
      assert.ok(Number.isFinite(d.duck.yaw));
      assert.ok(d.duck.x >= d.home.left - 12.01 && d.duck.x <= d.home.right + 12.01);
    });
    assert.ok(seen[1] - seen[0] > 40, `only moved ${seen[1] - seen[0]}`);
  }
});

test('it swims to the cursor, and keeps off the lily pads on the way', () => {
  const d = afloat();
  run(d, 6, () => d.setPointer(1120, 560));
  assert.ok(d.duck.x > d.home.x + 20, `at ${d.duck.x}, home ${d.home.x}`);
  run(d, 60, (i) => d.setPointer(i % 400 < 200 ? 830 : 1130, 540));
  for (const [x, z] of PADS) assert.ok(Math.hypot(d.duck.x - x * UNIT, d.duck.z + z * UNIT) > 40);
});

test('while it reacts to the form it stays put, and hides its eyes for a password', () => {
  const d = afloat(300);
  run(d, 1);
  d.setMood('shy');
  run(d, 3);
  const { x, z } = d.duck;
  run(d, 3, () => d.setPointer(900, 300));
  assert.ok(Math.hypot(d.duck.x - x, d.duck.z - z) < 3);
  assert.equal(d.duck.shy, 1);
  d.setMood('idle');
  run(d, 1);
  assert.equal(d.duck.shy, 0);
});

test('a click leaps and lands, with a splash each time', () => {
  let splashes = 0;
  const d = afloat(980, { splash: () => splashes++ });
  d.leap(true);
  run(d, 2);
  assert.deepEqual([d.duck.jump, splashes], [0, 2]);
});

test('with reduced motion it does not swim or leap', () => {
  const d = afloat(980, { still: true });
  d.leap(true);
  d.setPointer(1120, 560);
  d.settle();
  assert.deepEqual([d.duck.x, d.duck.jump], [d.home.x, 0]);
});

/** Adds up where each fill lands, weighed by how solid it is. */
function inked(duck) {
  const sum = [0, 0, 0];
  let path = [];
  const saved = [];
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({ globalAlpha: 1 }, {
    get(o, k) {
      if (k in o) return o[k];
      if (k === 'beginPath') return () => (path = []);
      if (k === 'arc' || k === 'moveTo' || k === 'ellipse') return (x, y) => path.push([x, y]);
      if (k === 'quadraticCurveTo') return (a, b, x, y) => path.push([x, y]);
      if (k === 'fill') return () => {
        const mean = (i) => path.reduce((t, p) => t + p[i], 0) / path.length;
        [1, mean(0), mean(1)].forEach((v, i) => (sum[i] += v * o.globalAlpha));
      };
      if (k === 'save') return () => saved.push(o.globalAlpha);
      if (k === 'restore') return () => (o.globalAlpha = saved.pop());
      if (k === 'getTransform') return () => ({ a: 1 });
      if (k.startsWith('create')) return () => gradient;
      return () => {};
    },
  });
  paintDuck(ctx, duck, 1, 0);
  return sum;
}

test('no part of the duck comes or goes at once as it turns', () => {
  const base = { head: 0, nod: 0, roll: 0, jump: 0, quack: 0, shake: 0, blink: 0, breath: 0, speed: 0, shy: 0, mood: 'idle', gaze: { x: 0, y: 0 } };
  const jumps = (pose, steps) => {
    let worst = 0;
    let before = inked(pose(0));
    for (let i = 1; i <= steps; i++) {
      const now = inked(pose(i / steps));
      worst = Math.max(worst, Math.abs(now[0] - before[0]));
      before = now;
    }
    return worst;
  };
  assert.ok(jumps((k) => ({ ...base, yaw: k * Math.PI * 2 }), 1440) < 0.12);
  // Up to where its eyes, closed by then, turn into a line behind the wings.
  assert.ok(jumps((k) => ({ ...base, yaw: 1.7, shy: k * 0.79 }), 200) < 0.12);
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
