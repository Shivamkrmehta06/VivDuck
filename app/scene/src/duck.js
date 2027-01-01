// The duck on the 3D pond: how it swims, looks around and reacts, and its
// picture, wake and reflection on a canvas above the water.
import { clamp, ease, fade, glow, hull, lerp, paintDuck, tint, WATERLINE } from './duck-art.js';

const { PI, sin, cos, abs, min, max, hypot, atan2 } = Math;
const TAU = PI * 2;
const turnTo = (from, to) => atan2(sin(to - from), cos(to - from));
const toward = (now, want, rate, dt) => now + (want - now) * (1 - Math.exp(-dt * rate));

export const UNIT = 100 / 2.35; // the duck's units in one of the scene's
const BACK = 10; // the camera's distance and height, as in main.js
const EYE = 1.5;
const DEEP = 85, CLOSE = -60; // how far it may swim away from and towards us

/**
 * [canvas] is drawn on; [makeCanvas] gives a spare one. Both can be left out to
 * only work out the movement.
 *   pads     [x, z] of lily pads to swim around, in the scene's units
 *   ripple   (x, z, strength), splash (x, z): what it does to the water
 *   onMove   (dx, dy) in CSS pixels: its top, against where it rests
 *   still    no movement (reduced motion)
 */
export function makeDuck({ canvas, makeCanvas, pads = [], ripple = () => {}, splash = () => {}, onMove = () => {}, still = false, random = Math.random }) {
  const g = canvas?.getContext('2d');
  const stamp = makeCanvas?.();
  const ink = stamp?.getContext('2d');
  const BOX = { w: 150, up: 96, down: 30 };
  let W = 1, ratio = 1;
  let view = { x: 0, y: 0, w: 1, h: 1 }; // the part of the page its canvas covers
  let at = { duckX: 0, waterY: 0, duckH: 280, roam: 0 };
  const home = { x: 0, left: 0, right: 0 };
  const duck = { x: 0, z: 0, yaw: 0.8, turn: 0, speed: 0, going: false, head: 0, nod: 0, roll: 0, lean: 0, jump: 0, quack: 0, quackSide: 1, no: 0, shy: 0, blink: 0, blinkAt: -9, flick: 0, tip: 0, shake: 0, breath: 0, mood: 'idle', gaze: { x: 0, y: 0 }, screen: null };
  const due = { blink: 2, flick: 3, shake: 5, stroll: 3, wake: 0 };
  const goal = { x: 0, z: 0 };
  const wake = [];
  let clock = 0;
  let pointer = null;
  let pointerAt = -99;
  let typing = null; // where a form wants it to look

  // x runs from the middle of the page, z away from us, both in duck units.
  const place = (x, z) => {
    const s = BACK / (BACK + z / UNIT);
    const px = at.duckH / 100;
    const up = (EYE * at.duckH) / 2.35;
    return { x: W / 2 + x * px * s, y: at.waterY - up + up * s, s: px * s };
  };
  const unplace = (x, y) => {
    const up = (EYE * at.duckH) / 2.35;
    const s = clamp((y - at.waterY + up) / up, 0.5, 2);
    return { x: (x - W / 2) / ((at.duckH / 100) * s), z: BACK * (1 / s - 1) * UNIT };
  };

  function drawWake(day) {
    for (const side of [-1, 1]) for (let i = 1; i < wake.length; i++) {
      const [a, b] = [wake[i - 1], wake[i]];
      const edge = (w, k) => { const o = (15 + w.age * 13) * side * k; return place(w.x + w.nx * o, w.z + w.nz * o); };
      const left = 1 - b.age / 3.2;
      if (left <= 0) continue;
      for (const [k, alpha, wide] of [[1, 0.55, 1.5], [0.45, 0.25, 1]]) {
        const [p, q] = [edge(a, k), edge(b, k)];
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y);
        g.lineWidth = max(0.5, wide * left * q.s * 0.6);
        g.strokeStyle = tint(day, '#c9f2f4', '#ffffff', left * alpha * b.power);
        g.stroke();
      }
    }
  }
  function drawDuck(t, day) {
    const p = place(duck.x, duck.z);
    const k = p.s;
    const px = k * ratio;
    const air = sin(duck.jump * PI);
    const bob = sin(t * 2.1) * 1.1 + sin(t * 1.3 + 1) * 0.6;
    const rise = air * 30;
    const roll = sin(t * 1.6) * 0.022 + (duck.lean ?? 0);
    const ring = hull(duck.yaw);
    // Painted once, used twice: upright, and broken up as the reflection.
    const [sw, sh] = [Math.ceil(BOX.w * px), Math.ceil((BOX.up + BOX.down) * px)];
    if (stamp.width !== sw || stamp.height !== sh) { stamp.width = sw; stamp.height = sh; }
    ink.setTransform(1, 0, 0, 1, 0, 0);
    ink.clearRect(0, 0, sw, sh);
    ink.setTransform(px, 0, 0, px, sw / 2, BOX.up * px);
    ink.save();
    // Hide what is under water. In a leap the duck rises out of this line.
    ink.beginPath();
    ink.rect(-BOX.w / 2, -BOX.up, BOX.w, BOX.up + ring.y + rise);
    ink.ellipse(ring.x, ring.y + rise, ring.a + 2, ring.b + 1, 0, 0, PI);
    ink.clip();
    const dip = (at) => max(0, 1 - abs(duck.jump - at) / 0.1);
    const squash = 1 + air * 0.05 - (dip(0.1) + dip(0.9)) * 0.1;
    ink.translate(0, WATERLINE + bob * (1 - air));
    ink.rotate(roll - cos(duck.yaw) * -air * 0.16);
    ink.scale(2 - squash, squash);
    paintDuck(ink, duck, t, day);
    ink.restore();
    if (day < 1) { // moonlight from the right, lantern glow from below
      ink.globalCompositeOperation = 'source-atop';
      ink.fillStyle = fade(ink, 0, -60, 0, 12, [[0, `rgba(26,40,96,${0.26 * (1 - day)})`], [0.6, `rgba(30,30,80,${0.2 * (1 - day)})`], [1, `rgba(190,70,40,${0.22 * (1 - day)})`]]);
      ink.fillRect(-BOX.w / 2, -BOX.up, BOX.w, BOX.up + BOX.down);
      ink.globalCompositeOperation = 'source-over';
    }

    // Reflection: thin slices, shifted more the further they are from the hull.
    const slices = 90;
    const keel = air * 14; // in the air the underside shows too
    const span = BOX.up + keel;
    for (let i = 0; i < slices; i++) {
      const [a, b] = [i / slices, (i + 1) / slices];
      // Whole pixels, so slices neither overlap nor leave gaps.
      const edge = (q) => Math.round((p.y + (ring.y + ring.b * 0.5 + (q * span - keel + rise * 1.6) * 0.8) * k) * ratio) / ratio;
      const y = edge(a);
      const shift = (sin(a * 26 - t * 3.4) * 1.2 + sin(a * 11 + t * 2.1) * 1.6) * (0.3 + a * 2.2) * k;
      g.globalAlpha = lerp(0.42, 0.03, a) * (1 - air * 0.4);
      g.drawImage(stamp, 0, span * (1 - b) * px, sw, span * (b - a) * px, p.x - (BOX.w / 2) * k + shift, y, BOX.w * k, edge(b) - y);
    }
    g.globalAlpha = 1;

    // Contact: a dark pool close in, then a bright lip of water round the hull.
    g.save();
    g.translate(p.x + ring.x * k, p.y + ring.y * k);
    g.scale(1, ring.b / ring.a);
    const r = ring.a * k;
    g.fillStyle = glow(g, 0, 0, r * 1.5, [[0, 'rgba(2,18,26,0.6)'], [0.6, 'rgba(2,18,26,0.45)'], [1, 'rgba(2,18,26,0)']]);
    g.globalAlpha = 1 - air * 0.6;
    g.fillRect(-r * 1.5, -r * 1.5, r * 3, r * 3);
    g.restore();
    g.globalAlpha = 1;
    g.drawImage(stamp, p.x - (BOX.w / 2) * k, p.y - (BOX.up + rise) * k, BOX.w * k, (BOX.up + BOX.down) * k);
    const afloat = 1 - ease(air, 0, 0.3);
    if (afloat > 0) {
      g.lineCap = 'round';
      for (const [grow, alpha, wide] of [[2, 0.75, 1.3], [7, 0.3, 1]]) {
        g.beginPath();
        for (let i = 0; i <= 40; i++) {
          const a = lerp(-0.12, PI + 0.12, i / 40);
          const wave = sin(a * 9 + t * 2.6 + grow) * 0.5 + bob * 0.3;
          g.lineTo(p.x + (ring.x + cos(a) * (ring.a + grow + wave)) * k, p.y + (ring.y + sin(a) * (ring.b + grow * 0.42) + wave * 0.5) * k);
        }
        g.lineWidth = wide * k;
        g.strokeStyle = tint(day, '#bfeef0', '#ffffff', alpha * afloat);
        g.stroke();
      }
    }
    duck.screen = { x: p.x, y: p.y - (28 + rise) * k, r: 44 * k, k, top: p.y - (68 + rise) * k };
  }

  /** Signs beside its head: thinking dots, a question mark, "Quack!". */
  function drawSigns(t, day) {
    const { x, k, top } = duck.screen;
    const side = cos(duck.yaw) >= 0 ? 1 : -1;
    const ink2 = (alpha) => tint(day, '#7fd8d3', '#0e8c86', alpha);
    if (duck.mood === 'thinking') {
      for (let i = 0; i < 3; i++) {
        const a = (sin(t * 3.6 - i * 0.9) + 1) / 2;
        g.beginPath();
        g.arc(x + side * (16 + i * 9) * k, top + (16 - a * 4) * k, (2.4 + a) * k, 0, TAU);
        g.fillStyle = ink2(0.4 + a * 0.6);
        g.fill();
      }
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (duck.mood === 'curious') {
      g.font = `900 ${22 * k}px system-ui, sans-serif`;
      g.fillStyle = ink2(0.9);
      g.fillText('?', x + side * 20 * k, top + (14 + sin(t * 2.4) * 2) * k);
    }
    if (duck.quack > 0) {
      const age = 1 - duck.quack;
      const pop = age < 0.2 ? 1 + sin((age / 0.2) * PI) * 0.15 - (1 - age / 0.2) * 0.9 : 1;
      const size = pop * clamp(k, 1, 3) * 0.72;
      g.save();
      g.globalAlpha = ease(duck.quack, 0, 0.2);
      g.translate(x - duck.quackSide * 62 * k, top + 20 * k);
      g.scale(size, size);
      g.beginPath();
      g.roundRect(-27, -12, 54, 21, 10.5);
      g.moveTo(duck.quackSide * 8, 9);
      g.lineTo(duck.quackSide * 20, 17);
      g.lineTo(duck.quackSide * 18, 8);
      g.fillStyle = tint(day, '#141b2b', '#ffffff');
      g.fill();
      g.fillStyle = tint(day, '#ff9a4d', '#d4561b');
      g.font = '800 11px system-ui, sans-serif';
      g.fillText('Quack!', 0, -1);
      g.restore();
    }
  }

  const water = (x, z, power) => ripple(x / UNIT, -z / UNIT, power);
  function leap(quack) {
    if (duck.jump || still) return;
    duck.jump = 0.001;
    if (quack) {
      duck.quack = 1;
      // On whichever side its bill is, if the page has room there.
      duck.quackSide = cos(duck.yaw) >= 0 ? 1 : -1;
      if (duck.screen && duck.screen.x > W - 300) duck.quackSide = 1;
    }
    splash(duck.x / UNIT, -duck.z / UNIT);
  }

  function step(dt) {
    clock += dt;
    const awake = pointer && clock - pointerAt < 5;
    const busy = typing || ['shy', 'thinking', 'curious', 'happy'].includes(duck.mood); // reacting: it stays put
    if (busy || still) {
      goal.x = duck.going ? goal.x : duck.x;
      goal.z = duck.going ? goal.z : duck.z;
    } else if (awake) {
      const p = unplace(pointer.x, pointer.y);
      goal.x = clamp(p.x, home.left, home.right);
      goal.z = clamp(p.z, CLOSE, DEEP);
    } else if (clock > due.stroll) {
      due.stroll = clock + 4 + random() * 5;
      goal.x = lerp(home.left, home.right, random());
      goal.z = lerp(CLOSE, DEEP, random()) * 0.8;
    }

    // Swim: turn first, then pull; coast to a stop.
    const [dx, dz] = [goal.x - duck.x, goal.z - duck.z];
    const far = hypot(dx, dz);
    duck.going = !busy && !still && far > (duck.going ? 9 : 22);
    let rest = cos(duck.yaw) >= 0 ? 0.8 : PI - 0.8; // at rest: a three-quarter view
    if (typing || duck.mood === 'thinking') rest = PI - 0.9; // towards the form
    if (duck.mood === 'shy') rest = PI / 2 + 0.15; // both eyes to the front, to cover them
    const off = turnTo(duck.yaw, duck.going ? atan2(-dz, -dx) : rest);
    duck.turn = toward(duck.turn, clamp(off * 2.4, -2, 2) * (duck.going || busy ? 1 : 0.55), 5, dt);
    duck.yaw += duck.turn * dt;
    const wish = duck.going && !duck.jump ? min(52, far * 1.1) * max(0.12, cos(off)) : 0;
    duck.speed = toward(duck.speed, wish, 1.7, dt);
    const pull = duck.speed * (1 + sin(clock * 9) * 0.12) * dt;
    duck.x -= cos(duck.yaw) * pull;
    duck.z -= sin(duck.yaw) * pull;
    for (const [px, pz] of pads) {
      // Wider round those in front of it, as it is drawn over them.
      const [ax, az] = [duck.x - px * UNIT, duck.z + pz * UNIT];
      const gap = hypot(ax, az) || 1;
      const push = (pz > 1 ? 82 : 58) - gap;
      if (push > 0 && !still) {
        duck.x += (ax / gap) * push * dt * 5;
        duck.z += (az / gap) * push * dt * 5;
      }
    }
    duck.x = clamp(duck.x, home.left - 12, home.right + 12);
    duck.z = clamp(duck.z, CLOSE - 12, DEEP + 12);
    duck.lean = toward(duck.lean, duck.turn * 0.035, 4, dt);

    // Its head follows the form or the cursor, with sudden flicks of its own.
    if (clock > due.flick) {
      due.flick = clock + 1.6 + random() * 3.5;
      duck.flick = still || random() < 0.4 ? 0 : (random() - 0.5) * 1.7;
      duck.tip = still ? 0 : (random() - 0.5) * 0.22;
    }
    let look = duck.flick;
    const s = duck.screen;
    if (duck.mood === 'shy') {
      look = 0;
      duck.gaze = { x: 0, y: 0 };
    } else if (duck.mood === 'thinking') {
      look = sin(clock * 1.6) * 0.3;
      duck.gaze = { x: cos(clock * 2.4) * 0.6, y: -1 };
    } else if (typing) {
      look = turnTo(duck.yaw, atan2(0.9, -typing.x * 1.6));
      duck.gaze = typing;
    } else if (awake && s) {
      const [lx, ly] = [(pointer.x - s.x) / (s.r * 2), (pointer.y - s.y) / (s.r * 2)];
      look = clamp(turnTo(duck.yaw, atan2(0.9, -lx)), -1, 1) * 0.75 + duck.flick * 0.2;
      duck.gaze = { x: clamp(lx, -1, 1), y: clamp(ly, -1, 1) };
    } else duck.gaze = { x: -cos(duck.yaw + duck.flick) * 0.6, y: 0.1 };
    duck.no = max(0, duck.no - dt / 0.7);
    look += sin(duck.no * PI * 6) * 0.9 * duck.no; // "no, try again"
    duck.head = toward(duck.head, clamp(look, -1.15, 1.15), duck.no ? 30 : 11, dt);
    duck.nod = toward(duck.nod, sin(clock * 9) * duck.speed * 0.0016, 10, dt);
    const tilt = duck.mood === 'curious' ? 0.14 + sin(clock * 2.4) * 0.03 : duck.mood === 'shy' ? 0 : duck.tip;
    duck.roll = toward(duck.roll, tilt, 8, dt);
    duck.shy = clamp(duck.shy + (duck.mood === 'shy' ? dt : -dt) / 0.35, 0, 1);
    duck.breath = sin(clock * 2);
    if (clock > due.blink) {
      due.blink = clock + (random() < 0.2 ? 0.28 : 2 + random() * 3);
      duck.blinkAt = clock;
    }
    duck.blink = still ? 0 : max(0, 1 - abs(clock - duck.blinkAt - 0.08) / 0.08);
    if (clock > due.shake) {
      due.shake = clock + 5 + random() * 6;
      duck.shake = still ? 0 : 1;
    }
    duck.shake = max(0, duck.shake - dt * 1.5);
    duck.quack = max(0, duck.quack - dt / 1.5);
    if (duck.jump) {
      duck.jump += dt / 0.85;
      if (duck.jump >= 1) {
        duck.jump = 0;
        splash(duck.x / UNIT, -duck.z / UNIT);
      }
    }

    // The water behind it.
    for (const w of wake) w.age += dt;
    while (wake.length && wake[0].age > 3.2) wake.shift();
    const stern = { x: duck.x + cos(duck.yaw) * 24, z: duck.z + sin(duck.yaw) * 24 };
    const last = wake[wake.length - 1];
    if (!duck.jump && !still && (!last || hypot(last.x - stern.x, last.z - stern.z) > 2.5))
      wake.push({ ...stern, age: 0, nx: sin(duck.yaw), nz: -cos(duck.yaw), power: ease(duck.speed, 4, 28) });
    if (!duck.jump && !still && clock > due.wake) {
      const moving = duck.speed > 12;
      due.wake = clock + (moving ? 0.42 : 2.6);
      if (moving) water(stern.x, stern.z, 0.2 + duck.speed * 0.005);
      else water(duck.x, duck.z, 0.7);
    }
  }

  let moved = null;
  function draw(day) {
    g.setTransform(ratio, 0, 0, ratio, -Math.round(view.x * ratio), -Math.round(view.y * ratio)); // whole pixels keep the reflection's slices closed
    g.clearRect(view.x, view.y, view.w, view.h);
    drawWake(day);
    drawDuck(clock, day);
    drawSigns(clock, day);
    const start = place(home.x, 0);
    const next = { x: duck.screen.x - start.x, y: duck.screen.top - (start.y - 68 * start.s) };
    if (!moved || abs(next.x - moved.x) + abs(next.y - moved.y) > 0.3) {
      moved = next;
      onMove(next.x, next.y);
    }
  }

  return {
    duck,
    home,
    step,
    draw,
    leap,
    /** Same layout as the scene's, plus roam: how far it swims to either side. */
    resize(w, h, pixelRatio, layout) {
      const first = W === 1;
      [W, ratio, at] = [w, pixelRatio, { roam: 0, ...layout }];
      const px = at.duckH / 100;
      const was = home.x;
      home.x = (at.duckX - w / 2) / px;
      const edge = (w / 2) / px - 48; // all of it stays on the page
      home.left = min(home.x, max(home.x - at.roam / px, -edge));
      home.right = max(home.x, min(home.x + at.roam / px, edge));
      duck.x = clamp(first ? home.x : duck.x + home.x - was, home.left, home.right);
      goal.x = duck.x;
      wake.length = 0;
      if (canvas) {
        // Only as large as the water it can reach: big canvases are slow.
        const xs = [CLOSE, DEEP].flatMap((z) => [place(home.left, z).x, place(home.right, z).x]);
        const x = max(0, Math.floor(min(...xs) - 105 * px));
        const y = max(0, Math.floor(at.waterY - 145 * px));
        view = { x, y, w: min(w, Math.ceil(max(...xs) + 105 * px)) - x, h: min(h, Math.ceil(at.waterY + 125 * px)) - y };
        canvas.width = Math.round(view.w * ratio);
        canvas.height = Math.round(view.h * ratio);
        canvas.style.inset = `${view.y}px auto auto ${view.x}px`;
        canvas.style.width = `${view.w}px`;
        canvas.style.height = `${view.h}px`;
      }
      moved = null;
    },
    setPointer(x, y) {
      pointer = x == null ? null : { x, y };
      pointerAt = clock;
    },
    setMood: (mood) => (duck.mood = mood),
    /** Each axis -1 to 1, or null to look around freely. */
    setGaze: (x, y) => (typing = x == null ? null : { x, y }),
    shakeHead: () => (duck.no = still ? 0 : 1),
    /** Is this point of the page on the duck? */
    hit: (x, y) => !!duck.screen && hypot(x - duck.screen.x, y - duck.screen.y) < duck.screen.r,
    /** Jumps to the end of any reaction, for still pictures. */
    settle() {
      for (let i = 0; i < 90; i++) step(1 / 30);
    },
  };
}
