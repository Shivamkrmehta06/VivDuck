// The VivDuck mascot in 2.5D: painted flat, but every part has a place in space,
// so it can turn all the way round.
const { PI, sin, cos, abs, min, max, hypot, sqrt } = Math;
const TAU = PI * 2;
export const clamp = (v, a, b) => min(b, max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (v, a, b) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** A colour between its night and day versions. */
export const tint = (day, night, sun, alpha = 1) => {
  const b = rgb(sun);
  return `rgba(${rgb(night).map((v, i) => Math.round(lerp(v, b[i], day))).join(',')},${alpha})`;
};
export const fade = (ctx, x0, y0, x1, y1, stops) => {
  const f = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([at, c]) => f.addColorStop(at, c));
  return f;
};
export const glow = (ctx, x, y, r, stops) => {
  const f = ctx.createRadialGradient(x, y, 0, x, y, r);
  stops.forEach(([at, c]) => f.addColorStop(at, c));
  return f;
};

const TILT = 0.2; // how far we look down on the pond
/** Duck space to the page: u to the bill, v up, w to its side. */
const facing = (yaw) => {
  const [c, s] = [cos(yaw), sin(yaw)];
  return (u, v, w = 0) => {
    const depth = u * s + w * c;
    return { x: -u * c + w * s, y: -v + depth * TILT, depth };
  };
};
/** One smooth outline around a row of balls [u, v, radius]. */
function chain(ctx, at, balls, steps = 12) {
  ctx.beginPath();
  for (let i = 0; i < balls.length - 1; i++) {
    const [a, b, c, d] = [balls[max(0, i - 1)], balls[i], balls[i + 1], balls[min(balls.length - 1, i + 2)]];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const [u, v, r] = [0, 1, 2].map((n) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t ** 3));
      const p = at(u, v);
      ctx.moveTo(p.x + max(0.3, r), p.y);
      ctx.arc(p.x, p.y, max(0.3, r), 0, TAU);
    }
  }
}
function smooth(ctx, points) {
  ctx.beginPath();
  const mid = (a, b) => [(a.x + b.x) / 2, (a.y + b.y) / 2];
  ctx.moveTo(...mid(points[points.length - 1], points[0]));
  points.forEach((p, i) => ctx.quadraticCurveTo(p.x, p.y, ...mid(p, points[(i + 1) % points.length])));
  ctx.closePath();
}
export const WATERLINE = -9; // the duck's middle, above the water
const BODY = [[-44, 21, 1.2], [-36, 12, 6], [-22, 3, 15], [-2, 0, 19.5], [15, 1, 19], [22, 3, 16]];
const WING = [[10, 2], [6, 10], [-6, 12], [-18, 9], [-31, 8], [-25, 0], [-14, -7], [0, -8]];

/**
 * Paints [duck] around its own middle, 1 unit to the pixel. It is about 76 long
 * and 68 tall. [day] runs from 0 to 1; [t] is the time in seconds.
 */
export function paintDuck(ctx, duck, t, day) {
  const body = facing(duck.yaw);
  const headYaw = duck.yaw + duck.head;
  const air = sin(duck.jump * PI);
  const swing = duck.shake * sin(t * 34) * 3.2;
  const shy = duck.shy ?? 0; // 1: both wings over its eyes
  const at = (u, v, w = 0) => body(u, v * (1 + duck.breath * 0.02), w + (u < -20 ? swing * ((-u - 20) / 20) : 0));
  const light = -9; // the light comes from the upper left

  const wing = (side) => {
    const lift = air * (0.55 + 0.45 * sin(t * 30));
    const outline = (k) => WING.map(([u, v]) => {
      const [uu, vv] = [lerp(8, u, k), lerp(4, v, k)];
      const back = clamp((8 - uu) / 39, 0, 1);
      return at(uu, vv + lift * back * 24, side * (22.5 - back * back * 9 + lift * back * 16));
    });
    // Three layers of feathers, each a little paler than the one it lies on.
    [[1, '#e9a112', '#c97f0a'], [0.76, '#f3b122', '#d9930f'], [0.5, '#fcc63f', '#eaa81f']].forEach(([k, top, low]) => {
      const points = outline(k);
      const ys = points.map((p) => p.y);
      ctx.save();
      ctx.shadowColor = 'rgba(120,62,0,0.38)';
      ctx.shadowBlur = 3 * ctx.getTransform().a;
      ctx.shadowOffsetY = 1 * ctx.getTransform().a;
      smooth(ctx, points);
      ctx.fillStyle = fade(ctx, 0, min(...ys), 0, max(...ys), [[0, top], [1, low]]);
      ctx.fill();
      ctx.restore();
    });
  };
  // Nothing may switch on or off as the duck turns, so whatever changes sides
  // is painted behind and in front, and the front copy fades in.
  const through = (alpha, paint) => {
    if (alpha <= 0) return;
    const was = ctx.globalAlpha;
    ctx.globalAlpha = was * alpha;
    paint();
    ctx.globalAlpha = was;
  };
  const aside = cos(duck.yaw);
  const folded = 1 - ease(shy, 0, 0.35);

  const paintBody = () => {
    chain(ctx, at, BODY);
    ctx.fillStyle = fade(ctx, 0, -24, 0, 24, [[0, '#ffe07a'], [0.4, '#f9c443'], [0.78, '#eea31a'], [1, '#c87a0c']]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    const chest = at(13, 8, aside * 6);
    ctx.fillStyle = glow(ctx, chest.x + light * 0.5, chest.y - 2, 24, [[0, 'rgba(255,240,175,0.75)'], [1, 'rgba(255,230,140,0)']]);
    ctx.fillRect(-60, -60, 120, 120);
    // Shade under the head, and the pond's colour thrown back up at the belly.
    const under = at(16, 15);
    ctx.fillStyle = glow(ctx, under.x + 2, under.y + 1, 19, [[0, 'rgba(190,105,0,0.42)'], [1, 'rgba(190,105,0,0)']]);
    ctx.fillRect(-60, -60, 120, 120);
    ctx.fillStyle = fade(ctx, 0, 4, 0, 20, [[0, 'rgba(20,150,145,0)'], [1, tint(day, '#1a7f8c', '#2fb5aa', 0.5)]]);
    ctx.fillRect(-60, 0, 120, 40);
    ctx.restore();
    for (const side of [-1, 1]) through(ease(side * aside, 0, 0.4) * folded, () => wing(side));
  };

  const paintHead = () => {
    const h = at(17, 32);
    const turned = facing(headYaw);
    const R = 20;
    /** A spot on the head's surface, and how squarely it faces us. */
    const on = (u, v, w, r = R) => {
      const k = r / hypot(u, v, w);
      const p = turned(u * k, v * k, w * k);
      return { x: p.x, y: p.y, front: p.depth / r + (v * k / r) * TILT };
    };
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(-cos(headYaw) * duck.nod + duck.roll);

    const open = (duck.quack > 0 ? abs(sin(duck.quack * PI * 3)) * 7 : 0) + air * 3 + 0.6;
    const bill = () => {
      const c = abs(cos(headYaw));
      const s = abs(sin(headYaw));
      const plate = (upper, from, to, color, grow = 0) => {
        ctx.beginPath();
        for (let i = 0; i <= 16; i++) {
          const k = i / 16;
          const wide = lerp(6.2, 8, ease(k, 0.2, 0.8)) * sqrt(max(0.02, 1 - max(0, (k - 0.6) / 0.42) ** 2)) * (upper ? 1 : 0.85);
          const tall = (upper ? lerp(4.6, 1.5, ease(k, 0, 0.75)) : 1.7) + wide * s * 0.12;
          const p = turned(lerp(from, to, k), (upper ? -3.4 - k * 1.6 + k * k * 1.8 : -6 - k * open) + 0);
          const wideNow = hypot(wide * s, 2.2 * c);
          ctx.moveTo(p.x + wideNow + grow, p.y);
          ctx.ellipse(p.x, p.y, wideNow + grow, tall + grow, 0, 0, TAU);
        }
        ctx.fillStyle = color;
        ctx.fill();
      };
      const tip = turned(24, -5);
      plate(false, 15, 29, '#b9480f');
      if (open > 2) plate(false, 15, 26, '#7c2413', -0.9);
      plate(true, 15, 32.5, fade(ctx, 0, tip.y - 6, 0, tip.y + 5, [[0, '#ff9a4d'], [0.45, '#ee7230'], [1, '#c94f14']]));
      for (const side of [-1, 1]) {
        const n = turned(23, -1.6, side * 2.6);
        const seen = ease(n.depth - turned(23, -1.6).depth, -2.4, -0.4);
        ctx.beginPath();
        ctx.ellipse(n.x, n.y, 0.55 + c * 0.5, 0.55, 0, 0, TAU);
        ctx.fillStyle = `rgba(110,34,0,${0.7 * seen})`;
        ctx.fill();
      }
      const shine = turned(22, -0.9, cos(headYaw) * 1.5);
      ctx.beginPath();
      ctx.ellipse(shine.x - 0.6, shine.y - 0.6, 1.2 + c * 2, 0.8, -cos(headYaw) * 0.25, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fill();
    };
    bill();

    // The tuft, rooted on the crown.
    const root = on(-0.05, 1, 0, R - 1);
    const sway = sin(t * 2.4) * 1.2 - duck.speed * 0.05;
    const wisp = turned(-8 + sway, R + 7, 1.5);
    const bend = turned(1, R + 7, 0);
    ctx.beginPath();
    ctx.moveTo(root.x, root.y);
    ctx.quadraticCurveTo(bend.x, bend.y, wisp.x, wisp.y);
    ctx.lineWidth = 2.8; ctx.lineCap = 'round'; ctx.strokeStyle = '#eda41c';
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(0, 0, R, R * 0.985, 0, 0, TAU);
    ctx.fillStyle = glow(ctx, light * 0.7, light * 0.9, R * 1.75, [[0, '#ffeb9c'], [0.38, '#fdcf55'], [0.72, '#f3ae28'], [1, '#d5860f']]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    for (const side of [-1, 1]) { // cheeks
      const p = on(0.72, -0.34, side * 0.62);
      if (p.front <= 0) continue;
      ctx.fillStyle = glow(ctx, p.x, p.y, 5.5, [[0, `rgba(255,120,86,${0.55 * ease(p.front, 0, 0.35)})`], [1, 'rgba(255,120,86,0)']]);
      ctx.fillRect(p.x - 6, p.y - 6, 12, 12);
    }
    // Rim light from the sky on the shaded side.
    ctx.beginPath();
    ctx.arc(-1.8, -0.6, R + 0.4, -1.0, 0.9);
    ctx.lineWidth = 2; ctx.strokeStyle = tint(day, '#9fc4ff', '#fff6cf', 0.38);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(-8.5, -12.5, 4.8, 2.7, -0.6, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fill();
    ctx.restore();

    // Eyes sit on the curve of the head and narrow as they turn away.
    const happy = air > 0.12 || duck.mood === 'happy';
    const shut = shy > 0.8;
    const eyes = [-1, 1].map((side) => on(0.48, 0.25, side * 0.77, R * 0.93)).filter((p) => p.front > 0.06).sort((a, b) => a.front - b.front);
    for (const p of eyes) through(ease(p.front, 0.06, 0.3), () => {
      const squeeze = ease(p.front, 0, 0.55);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(max(0.3, squeeze), 1);
      if (happy || shut) {
        ctx.beginPath();
        if (shut) ctx.arc(0, -1, 4, 0.3, PI - 0.3);
        else ctx.arc(0, 2, 4, PI + 0.3, -0.3);
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#111827';
        ctx.stroke();
      } else {
        ctx.scale(1, max(0.07, 1 - max(duck.blink, ease(shy, 0.2, 0.75))));
        ctx.beginPath();
        ctx.ellipse(0, 0, 5, 5.9, 0, 0, TAU);
        ctx.fillStyle = fade(ctx, 0, -6, 0, 6, [[0, '#dfe6ee'], [0.35, '#ffffff']]);
        ctx.fill();
        ctx.lineWidth = 0.7; ctx.strokeStyle = 'rgba(90,50,0,0.45)';
        ctx.stroke();
        ctx.save();
        ctx.clip();
        const gaze = duck.gaze ?? { x: 0, y: 0 };
        const [x, y] = [gaze.x * 1.7, gaze.y * 1.9];
        ctx.beginPath();
        ctx.arc(x, y, 3.6, 0, TAU);
        ctx.fillStyle = '#111827';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x - 1.2, y - 1.4, 1.3, 0, TAU);
        ctx.arc(x + 1.3, y + 1.4, 0.6, 0, TAU);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    });
    through(ease(sin(headYaw), -0.35, 0.05), bill);
    ctx.restore();
  };

  // Seen from behind, the tail stands out in front of the back.
  const paintTail = () => {
    const px = ctx.getTransform().a;
    ctx.save();
    ctx.shadowColor = 'rgba(120,62,0,0.45)';
    ctx.shadowBlur = 5 * px;
    ctx.shadowOffsetY = 1.5 * px;
    chain(ctx, at, [[-44, 21, 1.6], [-37, 14, 6], [-29, 8, 9]]);
    ctx.fillStyle = fade(ctx, 0, -14, 0, 14, [[0, '#ffe07a'], [0.5, '#f9c443'], [1, '#e79c17']]);
    ctx.fill();
    ctx.restore();
  };
  /** A wing held up over an eye: from the shoulder, out, then in to the face. */
  const cover = (side) => {
    const turned = facing(headYaw);
    const head = at(17, 32);
    const k = 18.6 / hypot(0.48, 0.25, 0.77);
    const e = turned(0.48 * k, 0.25 * k, side * 0.77 * k);
    const eye = { x: head.x + e.x * 0.86, y: head.y + e.y + sin(t * 5 + side) * 0.5 };
    const from = at(2, 2, side * 17);
    const rest = at(-18, 2, side * 20);
    const reach = ease(shy, 0.1, 1);
    const to = { x: lerp(rest.x, eye.x, reach), y: lerp(rest.y, eye.y, reach) };
    const out = at(6, 16, side * 27);
    for (const [size, top, low] of [[1, '#e9a112', '#c97f0a'], [0.72, '#f3b122', '#d9930f'], [0.42, '#fcc63f', '#eaa81f']]) {
      ctx.beginPath();
      for (let i = 0; i <= 18; i++) {
        const q = i / 18;
        const [x, y] = ['x', 'y'].map((n) => (1 - q) ** 2 * from[n] + 2 * q * (1 - q) * out[n] + q * q * to[n]);
        const wide = lerp(5, 8.5, ease(q, 0, 0.8)) * size;
        ctx.moveTo(x + wide, y);
        ctx.arc(x, y, wide, 0, TAU);
      }
      ctx.fillStyle = fade(ctx, 0, to.y - 9, 0, from.y + 6, [[0, top], [1, low]]);
      ctx.fill();
    }
  };
  through(folded, () => { wing(-1); wing(1); });
  paintBody();
  paintHead();
  for (const side of [-1, 1]) through(ease(shy, 0.05, 0.4), () => cover(side));
  const behind = -sin(duck.yaw);
  through(ease(behind, 0.15, 0.85), paintBody);
  through(ease(behind, 0.45, 0.95), paintTail);
}

/** Where the hull meets the water, as an ellipse around the duck's place. */
export const hull = (yaw) => {
  const [c, s] = [cos(yaw), sin(yaw)];
  return { a: hypot(33 * c, 18 * s), b: TILT * hypot(33 * s, 18 * c), x: 2.5 * c, y: -2.5 * s * TILT };
};
