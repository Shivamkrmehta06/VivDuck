// Full-screen passes: moonbeams through the mist, bloom, and the final
// picture.
import * as THREE from 'three';

import { NOISE } from './sky.js';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const LEVELS = 5;

export class Post {
  constructor(renderer, shared) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    const pass = (uniforms, fragmentShader, extra = {}) =>
      new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, ...extra });
    const target = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.beams = target();
    this.down = Array.from({ length: LEVELS }, target);
    this.up = Array.from({ length: LEVELS - 1 }, target);

    this.copy = pass({ t: { value: null } }, `varying vec2 vUv; uniform sampler2D t; void main() { gl_FragColor = texture2D(t, vUv); }`);

    this.beamPass = pass(
      { ...shared, uCamera: { value: new THREE.Vector3() }, uCamWorld: { value: new THREE.Matrix4() } },
      /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tDepth, tLight;
      uniform mat4 uInvProj, uCamWorld, uLightMatrix;
      uniform vec3 uCamera, uLightDir, uLightColor;
      uniform float uTime, uSun;
      ${NOISE}
      const int STEPS = 28;
      void main() {
        vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, texture2D(tDepth, vUv).x * 2.0 - 1.0, 1.0);
        vec3 end = (uCamWorld * vec4(v.xyz / v.w, 1.0)).xyz;
        vec3 ray = end - uCamera;
        float len = length(ray);
        ray /= len;
        if (ray.y < 0.0) len = min(len, uCamera.y / -ray.y); // stop at the water
        len = min(len, 26.0);
        float from = 4.0;
        float stepLen = max(len - from, 0.0) / float(STEPS);
        float t = from + stepLen * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float c = dot(ray, uLightDir);
        float phase = 0.35 + 0.65 * pow(0.5 + 0.5 * c, 4.0) * 2.2;
        float sum = 0.0, through = 1.0;
        for (int i = 0; i < STEPS; i++) {
          vec3 p = uCamera + ray * t;
          float fog = exp(-max(p.y, 0.0) * 0.55) * (0.35 + 1.1 * noise(p.xz * 0.45 + vec2(uTime * 0.07, p.y * 0.9)));
          fog *= 0.055;
          vec3 l = (uLightMatrix * vec4(p, 1.0)).xyz * 0.5 + 0.5;
          float seen = all(greaterThan(l, vec3(0.0))) && all(lessThan(l, vec3(1.0))) ? step(l.z - 0.003, texture2D(tLight, l.xy).x) : 1.0;
          // Gaps in high, unseen leaves break the light into shafts.
          vec3 side = normalize(cross(uLightDir, vec3(0.0, 1.0, 0.0)));
          vec2 s = vec2(dot(p, side), dot(p, cross(side, uLightDir)));
          float gaps = smoothstep(0.54, 0.74, noise(s * 1.25 + vec2(uTime * 0.03, 4.0)));
          sum += through * fog * seen * gaps * stepLen;
          through *= exp(-fog * stepLen * 0.6);
          t += stepLen;
        }
        gl_FragColor = vec4(uLightColor * sum * phase * mix(0.95, 0.10, uSun), 1.0);
      }`,
    );

    this.brightPass = pass(
      { t: { value: null }, uSun: shared.uSun },
      /* glsl */ `
      varying vec2 vUv; uniform sampler2D t; uniform float uSun;
      void main() {
        vec3 c = min(texture2D(t, vUv).rgb, vec3(12.0));
        float l = max(c.r, max(c.g, c.b));
        float from = mix(0.9, 1.6, uSun);
        gl_FragColor = vec4(c * smoothstep(from, from + 0.6, l), 1.0);
      }`,
    );
    this.downPass = pass(
      { t: { value: null }, px: { value: new THREE.Vector2() } },
      /* glsl */ `
      varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
      void main() {
        vec3 s = texture2D(t, vUv).rgb * 4.0;
        s += texture2D(t, vUv + px * vec2(1, 1)).rgb + texture2D(t, vUv + px * vec2(-1, 1)).rgb;
        s += texture2D(t, vUv + px * vec2(1, -1)).rgb + texture2D(t, vUv + px * vec2(-1, -1)).rgb;
        gl_FragColor = vec4(s / 8.0, 1.0);
      }`,
    );
    this.upPass = pass(
      { t: { value: null }, base: { value: null }, px: { value: new THREE.Vector2() } },
      /* glsl */ `
      varying vec2 vUv; uniform sampler2D t, base; uniform vec2 px;
      void main() {
        vec3 s = vec3(0.0);
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
          s += texture2D(t, vUv + px * vec2(x, y)).rgb * float((2 - abs(x)) * (2 - abs(y)));
        gl_FragColor = vec4(texture2D(base, vUv).rgb + s / 16.0 * 0.85, 1.0);
      }`,
    );
    this.finalPass = pass(
      { t: { value: null }, tBeams: { value: null }, tBloom: { value: null }, px: { value: new THREE.Vector2() }, uBeams: { value: 1 }, uBloom: { value: 1 }, uTime: shared.uTime },
      /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D t, tBeams, tBloom; uniform vec2 px; uniform float uBeams, uBloom, uTime;
      ${NOISE}
      // Khronos neutral: keeps the brand colours, only rolls off highlights.
      vec3 tone(vec3 c) {
        float x = min(c.r, min(c.g, c.b));
        c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
        float peak = max(c.r, max(c.g, c.b));
        if (peak < 0.76) return c;
        float top = 1.0 - 0.0576 / (peak - 0.52);
        c *= top / peak;
        return mix(c, vec3(top), 1.0 - 1.0 / (0.15 * (peak - top) + 1.0));
      }
      void main() {
        vec3 c = texture2D(t, vUv).rgb;
        if (uBeams > 0.0) {
          vec3 b = vec3(0.0);
          for (int x = 0; x < 4; x++) for (int y = 0; y < 4; y++) b += texture2D(tBeams, vUv + px * (vec2(x, y) - 1.5)).rgb;
          c += b / 16.0;
        }
        c += texture2D(tBloom, vUv).rgb * uBloom;
        c = pow(clamp(tone(c), 0.0, 1.0), vec3(1.0 / 2.2));
        c += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0; // no banding in the dark sky
        gl_FragColor = vec4(c, 1.0);
      }`,
    );
  }

  resize(w, h) {
    const size = (rt, k) => rt.setSize(Math.max(2, Math.round(w / k)), Math.max(2, Math.round(h / k)));
    size(this.beams, 2);
    this.down.forEach((rt, i) => size(rt, 2 ** (i + 1)));
    this.up.forEach((rt, i) => size(rt, 2 ** (i + 1)));
  }
  run(material, to) {
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.scene, this.camera);
  }
  render(picture, { beams, bloom }) {
    if (beams) this.run(this.beamPass, this.beams);
    if (bloom) {
      this.brightPass.uniforms.t.value = picture;
      this.run(this.brightPass, this.down[0]);
      for (let i = 1; i < LEVELS; i++) {
        const from = this.down[i - 1];
        this.downPass.uniforms.t.value = from.texture;
        this.downPass.uniforms.px.value.set(1 / from.width, 1 / from.height);
        this.run(this.downPass, this.down[i]);
      }
      for (let i = LEVELS - 2; i >= 0; i--) {
        const from = i === LEVELS - 2 ? this.down[LEVELS - 1] : this.up[i + 1];
        this.upPass.uniforms.t.value = from.texture;
        this.upPass.uniforms.base.value = this.down[i].texture;
        this.upPass.uniforms.px.value.set(1 / from.width, 1 / from.height);
        this.run(this.upPass, this.up[i]);
      }
    }
    const u = this.finalPass.uniforms;
    u.t.value = picture;
    u.tBeams.value = this.beams.texture;
    u.tBloom.value = this.up[0].texture;
    u.px.value.set(1 / this.beams.width, 1 / this.beams.height);
    u.uBeams.value = beams ? 1 : 0;
    u.uBloom.value = bloom ? 0.3 : 0;
    this.run(this.finalPass, null);
  }
  dispose() {
    [this.beams, ...this.down, ...this.up].forEach((t) => t.dispose());
    [this.copy, this.beamPass, this.brightPass, this.downPass, this.upPass, this.finalPass].forEach((m) => m.dispose());
    this.quad.geometry.dispose();
  }
}
