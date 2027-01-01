// The sky as one GLSL function, so the dome, the water's reflections and the
// light on every surface agree. uSun goes from 0 (night) to 1 (day).
import * as THREE from 'three';

export const NOISE = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
`;

export const SKY = /* glsl */ `
  uniform float uSun;
  uniform vec3 uOrb; // towards the moon or the sun
  vec3 skyColor(vec3 d) {
    float h = pow(clamp(d.y, 0.0, 1.0), 0.55);
    vec3 night = mix(vec3(0.030, 0.062, 0.125), vec3(0.0045, 0.0065, 0.018), h);
    vec3 day = mix(vec3(0.66, 0.90, 0.86), vec3(1.0, 0.90, 0.66), smoothstep(0.0, 0.55, h));
    float c = max(dot(d, uOrb), 0.0);
    night += vec3(0.30, 0.42, 0.75) * (pow(c, 60.0) * 0.10 + pow(c, 900.0) * 0.5);
    day += vec3(1.0, 0.72, 0.30) * (pow(c, 40.0) * 0.18 + pow(c, 700.0) * 0.5);
    return mix(night, day, uSun);
  }
`;

export function makeSky(shared) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uSun: shared.uSun, uOrb: shared.uOrb, uTime: shared.uTime, uDisc: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = (modelMatrix * vec4(position, 0.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uTime, uDisc;
      ${NOISE}
      ${SKY}
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = skyColor(d);
        // Stars: one per cell at most, twinkling.
        vec2 q = vec2(atan(d.x, -d.z), d.y) * 62.0;
        vec2 cell = floor(q);
        float r = hash(cell);
        vec2 at = vec2(hash(cell + 3.1), hash(cell + 7.7)) * 0.7 + 0.15;
        float star = smoothstep(0.075 * r, 0.0, length(fract(q) - at)) * step(0.80, r);
        star *= 0.7 + 0.3 * sin(uTime * (1.0 + r * 2.0) + r * 40.0);
        col += vec3(0.85, 0.9, 1.0) * star * (1.0 - uSun) * smoothstep(0.02, 0.15, d.y) * uDisc;
        // A crescent moon, or a full sun.
        vec3 side = normalize(cross(vec3(0, 1, 0), uOrb));
        vec3 up = cross(uOrb, side);
        vec2 o = vec2(dot(d, side), dot(d, up));
        float front = step(0.0, dot(d, uOrb));
        float disc = smoothstep(0.0262, 0.0250, length(o)) * front;
        float bite = smoothstep(0.0240, 0.0262, length(o - vec2(-0.0105, 0.0060)));
        col += vec3(2.6, 2.75, 3.2) * bite * disc * uDisc * (1.0 - uSun);
        col = mix(col, vec3(1.35, 0.80, 0.16), disc * uDisc * uSun);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(90, 32, 20), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}
