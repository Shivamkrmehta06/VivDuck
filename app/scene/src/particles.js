// Fireflies, drifting mist and splash drops. All are soft points that fade
// where they meet the scene behind them.
import * as THREE from 'three';

import { seeded } from './plants.js';

const FLIES = 90;
const MIST = 46;
const DROPS = 260;

export function makeParticles(shared) {
  const rnd = seeded(23);
  const common = { uTime: shared.uTime, uSun: shared.uSun, tDepth: shared.tDepth, uSize: shared.uSize, uPx: shared.uPx, uInvProj: shared.uInvProj };
  const FADE = /* glsl */ `
    uniform sampler2D tDepth;
    uniform vec2 uSize;
    uniform mat4 uInvProj;
    varying float vZ;
    float soft(float range) {
      vec2 uv = gl_FragCoord.xy / uSize;
      vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0);
      return clamp((vZ - p.z / p.w) / range, 0.0, 1.0);
    }`;
  const points = (count, attrs, vertexShader, fragmentShader, blending) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    for (const [k, [n, f]] of Object.entries(attrs)) g.setAttribute(k, new THREE.Float32BufferAttribute(Array.from({ length: count }, f).flat(), n));
    const p = new THREE.Points(
      g,
      new THREE.ShaderMaterial({ uniforms: common, transparent: true, depthWrite: false, blending, vertexShader, fragmentShader: FADE + fragmentShader }),
    );
    p.frustumCulled = false;
    return p;
  };

  const flies = points(
    FLIES,
    { home: [3, () => [(rnd() - 0.5) * 24, 0.25 + rnd() * 2.1, -9 + rnd() * 12]], seed: [1, () => [rnd() * 100]] },
    /* glsl */ `
      attribute vec3 home; attribute float seed;
      uniform float uTime, uPx; varying float vZ, vGlow;
      void main() {
        float t = uTime * 0.35 + seed;
        vec3 p = home + vec3(sin(t * 1.3) + sin(t * 0.7) * 0.7, sin(t * 1.9) * 0.3, cos(t) * 0.8);
        vec4 v = modelViewMatrix * vec4(p, 1.0);
        vZ = v.z;
        vGlow = pow(0.5 + 0.5 * sin(uTime * 1.6 + seed * 9.0), 2.0);
        gl_PointSize = 0.13 * uPx * 10.0 / -v.z;
        gl_Position = projectionMatrix * v;
      }`,
    /* glsl */ `
      uniform float uSun; varying float vGlow;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float core = smoothstep(0.32, 0.0, d) * 5.0 + pow(max(1.0 - d, 0.0), 2.5) * 0.5;
        gl_FragColor = vec4(vec3(1.0, 0.78, 0.25) * core * vGlow * (1.0 - uSun) * soft(0.15), 1.0);
      }`,
    THREE.AdditiveBlending,
  );
  const mist = points(
    MIST,
    { home: [3, () => [(rnd() - 0.5) * 30, 0.12 + rnd() * 0.3, -9.5 + rnd() * 9]], seed: [1, () => [rnd() * 100]] },
    /* glsl */ `
      attribute vec3 home; attribute float seed;
      uniform float uTime, uPx; varying float vZ, vSeed;
      void main() {
        vec3 p = home;
        p.x = mod(home.x + 15.0 + uTime * (0.08 + fract(seed) * 0.1), 30.0) - 15.0;
        vSeed = 0.5 + 0.5 * sin(uTime * 0.2 + seed);
        vSeed *= smoothstep(15.0, 11.0, abs(p.x));
        vec4 v = modelViewMatrix * vec4(p, 1.0);
        vZ = v.z;
        gl_PointSize = min(3.2 * uPx * 10.0 / -v.z, 700.0);
        gl_Position = projectionMatrix * v;
      }`,
    /* glsl */ `
      uniform float uSun; varying float vSeed;
      void main() {
        vec2 q = (gl_PointCoord - 0.5) * vec2(2.0, 5.0);
        float a = pow(max(1.0 - length(q), 0.0), 2.0) * 0.16 * vSeed * soft(1.2);
        gl_FragColor = vec4(mix(vec3(0.16, 0.24, 0.38), vec3(1.0, 0.98, 0.92), uSun), a);
      }`,
    THREE.NormalBlending,
  );
  const drops = points(
    DROPS,
    { life: [1, () => [0]] },
    /* glsl */ `
      attribute float life; uniform float uPx; varying float vZ, vLife;
      void main() {
        vec4 v = modelViewMatrix * vec4(position, 1.0);
        vZ = v.z; vLife = life;
        gl_PointSize = life > 0.0 ? 0.075 * uPx * 10.0 / -v.z : 0.0;
        gl_Position = projectionMatrix * v;
      }`,
    /* glsl */ `
      uniform float uSun; varying float vLife;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float a = smoothstep(0.5, 0.3, length(c)) * min(vLife * 3.0, 1.0) * soft(0.05);
        float hi = smoothstep(0.25, 0.0, length(c - vec2(-0.12, -0.14)));
        gl_FragColor = vec4(mix(vec3(0.18, 0.34, 0.44), vec3(0.8, 0.97, 0.95), uSun) + hi * 1.3, a * 0.85);
      }`,
    THREE.NormalBlending,
  );

  const vel = new Float32Array(DROPS * 3);
  let next = 0;
  const pos = drops.geometry.attributes.position;
  const life = drops.geometry.attributes.life;
  const group = new THREE.Group();
  group.add(mist, flies, drops);
  return {
    group,
    splash(x, z, strength = 1) {
      for (let i = 0; i < 44 * strength; i++) {
        const k = next++ % DROPS;
        const a = Math.random() * Math.PI * 2;
        const s = (0.3 + Math.random() * 1.1) * strength;
        pos.setXYZ(k, x + Math.cos(a) * 0.08, 0.04, z + Math.sin(a) * 0.08);
        vel.set([Math.cos(a) * s, (1.5 + Math.random() * 2.3) * strength, Math.sin(a) * s], k * 3);
        life.setX(k, 1);
      }
    },
    update(dt) {
      for (let k = 0; k < DROPS; k++) {
        if (life.getX(k) <= 0) continue;
        vel[k * 3 + 1] -= 7.5 * dt;
        const y = pos.getY(k) + vel[k * 3 + 1] * dt;
        pos.setXYZ(k, pos.getX(k) + vel[k * 3] * dt, y, pos.getZ(k) + vel[k * 3 + 2] * dt);
        life.setX(k, y < -0.02 ? 0 : life.getX(k) - dt * 0.5);
      }
      pos.needsUpdate = life.needsUpdate = true;
    },
  };
}
