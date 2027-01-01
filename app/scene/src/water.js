// The water: real waves, refraction of what is below, screen space
// reflection of what is above, and the light's glitter.
import * as THREE from 'three';

import { NOISE, SKY } from './sky.js';

export const RIPPLES = 10;
// Direction x, z, frequency, height, speed.
const WAVES = [
  [0.9, 0.44, 0.9, 0.022, 0.9],
  [-0.5, 0.87, 1.5, 0.014, 1.2],
  [0.2, -0.98, 2.6, 0.008, 1.7],
  [-0.95, -0.3, 3.9, 0.005, 2.2],
];

/** The same waves on the CPU, for things that float. */
export function waveHeight(x, z, t) {
  return WAVES.reduce((h, [dx, dz, f, a, s]) => h + Math.sin((dx * x + dz * z) * f + t * s) * a, 0);
}

export function makeWater(shared) {
  const f = (n) => n.toFixed(4);
  const sum = WAVES.map(
    ([dx, dz, k, a, s]) => `p = (${f(dx)} * q.x + ${f(dz)} * q.y) * ${f(k)} + uTime * ${f(s)};
      h += sin(p) * ${f(a)}; g += vec2(${f(dx)}, ${f(dz)}) * cos(p) * ${f(a * k)};`,
  ).join('\n');
  const WAVE = /* glsl */ `
    uniform float uTime;
    uniform vec4 uRipples[${RIPPLES}]; // x, z, start time, strength
    /** Height, and its slope along x and z. */
    vec3 wave(vec2 q) {
      float h = 0.0, p; vec2 g = vec2(0.0);
      ${sum}
      for (int i = 0; i < ${RIPPLES}; i++) {
        float age = uTime - uRipples[i].z;
        if (age < 0.0 || age > 5.0) continue;
        vec2 d = q - uRipples[i].xy;
        float r = length(d) + 1e-4;
        float x = r - age * 1.15;
        float a = uRipples[i].w * 0.035 * exp(-x * x * 7.0) * exp(-age * 0.9);
        h += sin(x * 15.0) * a;
        g += d / r * cos(x * 15.0) * 15.0 * a;
      }
      return vec3(h, g);
    }`;
  const uniforms = {
    ...shared,
    uSsr: { value: 36 },
    uRefract: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${WAVE}
      varying vec3 vWorld, vView;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        w.y += wave(w.xz).x;
        vWorld = w.xyz;
        vec4 v = viewMatrix * w;
        vView = v.xyz;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld, vView;
      uniform sampler2D tColor, tDepth, tLight;
      uniform vec2 uSize;
      uniform mat4 uProj, uInvProj, uLightMatrix;
      uniform vec3 uLightDir, uLightColor;
      uniform int uSsr;
      uniform float uRefract;
      ${NOISE}
      ${WAVE}
      ${SKY}
      float sceneZ(vec2 uv) {
        vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0);
        return p.z / p.w;
      }
      vec2 toUv(vec3 v) { vec4 c = uProj * vec4(v, 1.0); return c.xy / c.w * 0.5 + 0.5; }
      float lit(vec3 w) {
        vec3 l = (uLightMatrix * vec4(w, 1.0)).xyz * 0.5 + 0.5;
        if (any(lessThan(l, vec3(0.0))) || any(greaterThan(l, vec3(1.0)))) return 1.0;
        float s = 0.0;
        for (int i = 0; i < 4; i++) {
          vec2 o = vec2(float(i & 1) - 0.5, float(i >> 1) - 0.5) * 0.0022;
          s += step(l.z - 0.004, texture2D(tLight, l.xy + o).x);
        }
        return s * 0.25;
      }
      void main() {
        vec2 uv = gl_FragCoord.xy / uSize;
        float behind = sceneZ(uv);
        if (behind > vView.z + 0.01) discard; // something stands in front

        float far = smoothstep(-8.0, -28.0, vView.z);
        vec2 g = wave(vWorld.xz).yz;
        vec2 q = vWorld.xz * 2.6 + uTime * vec2(0.16, 0.11);
        vec2 q2 = vWorld.xz * 6.5 - uTime * vec2(0.13, 0.21);
        float e = 0.12;
        float n0 = noise(q), m0 = noise(q2);
        g += vec2(noise(q + vec2(e, 0)) - n0, noise(q + vec2(0, e)) - n0) / e * 0.045;
        g += vec2(noise(q2 + vec2(e, 0)) - m0, noise(q2 + vec2(0, e)) - m0) / e * 0.022;
        g *= 1.0 - far * 0.75;
        vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 eye = normalize(cameraPosition - vWorld);

        // Refraction: look at the bed from a bent position, but never pick up
        // something that is above the water.
        float deep = vView.z - behind;
        vec2 bent = uv + n.xz * vec2(1.0, -1.0) * 0.32 * uRefract * clamp(deep, 0.0, 1.0) / max(1.0, -vView.z * 0.22);
        float bentZ = sceneZ(bent);
        if (bentZ > vView.z) { bent = uv; bentZ = behind; }
        vec3 below = texture2D(tColor, bent).rgb;
        float path = max(vView.z - bentZ, 0.0);
        vec3 murk = mix(vec3(0.006, 0.030, 0.040), vec3(0.10, 0.52, 0.50), uSun);
        float shade = lit(vWorld);
        murk *= 0.65 + 0.35 * shade;
        below = mix(murk, below, exp(-path * vec3(0.62, 0.34, 0.30)));

        // Screen space reflection: follow the mirrored ray across the picture
        // until it goes behind something, else use the sky.
        vec3 r = reflect(-eye, n);
        r.y = abs(r.y);
        vec3 mirror = skyColor(r);
        vec3 rv = normalize((viewMatrix * vec4(r, 0.0)).xyz);
        if (uSsr > 0) {
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 0.7;
          float last = 0.0, t = 0.0, found = 0.0;
          vec2 hitUv = uv;
          for (int i = 0; i < uSsr; i++) {
            last = t;
            float k = (float(i) + jitter + 0.3) / float(uSsr);
            t = k * k * 15.0 + 0.05;
            vec3 p = vView + rv * t;
            if (p.z > -0.2) break;
            vec2 u = toUv(p);
            if (any(lessThan(u, vec2(0.0))) || any(greaterThan(u, vec2(1.0)))) break;
            float gap = sceneZ(u) - p.z;
            if (gap > 0.0 && gap < 0.1 + (t - last) * 1.3) {
              float a = last, b = t;
              for (int j = 0; j < 5; j++) {
                float c = (a + b) * 0.5;
                vec3 pc = vView + rv * c;
                if (sceneZ(toUv(pc)) > pc.z) b = c; else a = c;
              }
              hitUv = toUv(vView + rv * b);
              found = 1.0;
              break;
            }
          }
          vec2 edge = smoothstep(vec2(0.0), vec2(0.08, 0.05), hitUv) * smoothstep(vec2(1.0), vec2(0.92, 0.95), hitUv);
          mirror = mix(mirror, texture2D(tColor, hitUv).rgb, found * edge.x * edge.y);
        }

        float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(eye, n), 0.0), 5.0);
        vec3 col = mix(below, mirror, clamp(fresnel * 0.95, 0.0, 0.92));
        // Glitter under the moon or the sun.
        vec3 half_ = normalize(eye + uOrb);
        col += uLightColor * pow(max(dot(n, half_), 0.0), 420.0) * 2.2 * (1.0 - far * 0.6);
        // Haze towards the far shore.
        col = mix(col, skyColor(vec3(0.0, 0.02, -1.0)), far * 0.35);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(56, 30, 260, 150).rotateX(-Math.PI / 2).translate(0, 0, -5), material);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}
