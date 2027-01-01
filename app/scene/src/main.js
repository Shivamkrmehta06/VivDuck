// The 3D pond behind the home page's headline. Flutter loads this file and
// calls mount (see lib/core/pond3d_web.dart).
import * as THREE from 'three';

import { makeDuck } from './duck.js';
import { makeParticles } from './particles.js';
import { makePlants, PADS } from './plants.js';
import { Post } from './post.js';
import { Quality } from './quality.js';
import { makeSky } from './sky.js';
import { makeTerrain } from './terrain.js';
import { makeWater, waveHeight, RIPPLES } from './water.js';

const DISTANCE = 10; // camera to duck
const EYE = 1.5; // camera above the water
const DUCK_TALL = 2.35; // units in the drawn duck's box; sets the scale
const MAX_PIXELS = 3.2e6; // a full-screen scene on a big monitor draws a little softer

/**
 * Starts the scene in [host] and returns its controls.
 *   layout   { duckX, waterY, duckH, roam } in CSS pixels from the host's top
 *            left; roam is how far the duck swims to either side of duckX
 *   sun      true for day
 *   still    draw only when something changes (reduced motion)
 *   onMove   (dx, dy): how far the duck's top is from where it rests
 *   onReady  the first picture is on screen
 *   onFail   3D can't run here; the host is empty again
 */
export function mount(host, { layout, sun = false, still = false, onMove = () => {}, onReady = () => {}, onFail = () => {} }) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;opacity:0;transition:opacity .8s';
  const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
  if (!context || !context.getExtension('EXT_color_buffer_float')) {
    onFail('WebGL 2 is not available');
    return null;
  }
  host.append(canvas);
  const above = canvas.cloneNode(); // the duck, painted over the water
  host.append(above);
  const renderer = new THREE.WebGLRenderer({ canvas, context });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;

  const shared = {
    uTime: { value: 0 },
    uSun: { value: sun ? 1 : 0 },
    uOrb: { value: new THREE.Vector3(0.5, 0.3, -1).normalize() },
    uLightDir: { value: new THREE.Vector3(0.5, 0.75, -0.62).normalize() },
    uLightColor: { value: new THREE.Color() },
    uLightMatrix: { value: new THREE.Matrix4() },
    uProj: { value: new THREE.Matrix4() },
    uInvProj: { value: new THREE.Matrix4() },
    uSize: { value: new THREE.Vector2(1, 1) },
    uPx: { value: 1 },
    tColor: { value: null },
    tDepth: { value: null },
    tLight: { value: null },
    uRipples: { value: Array.from({ length: RIPPLES }, () => new THREE.Vector4(0, 0, -99, 0)) },
  };
  const effects = { shadows: true, beams: true, bloom: true, ssr: true, refraction: true, displacement: true, emissive: true, particles: true, plants: true };

  // ── Scene ────────────────────────────────────────────────────────────────
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#0b1426', 0.022);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 200);
  const sky = makeSky(shared);
  const terrain = makeTerrain();
  const plants = makePlants(shared);
  scene.add(sky, terrain, plants.group);

  const light = new THREE.DirectionalLight('#ffffff', 1);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, { left: -13, right: 13, top: 10, bottom: -10, near: 1, far: 50 });
  light.shadow.bias = -0.0006;
  light.shadow.normalBias = 0.03;
  light.shadow.radius = 4;
  light.position.copy(shared.uLightDir.value).multiplyScalar(24);
  const fill = new THREE.DirectionalLight('#ffffff', 1); // soft light from the viewer's side
  fill.position.set(-5, 4, 9);
  scene.add(light, light.target, fill);

  const over = new THREE.Scene(); // water and particles, drawn on top of a finished picture
  const water = makeWater(shared);
  const particles = makeParticles(shared);
  over.add(water.mesh, particles.group);

  // The light's own view of the scene, for shadows in the mist and on the water.
  const lightMap = new THREE.WebGLRenderTarget(1024, 1024, { depthTexture: new THREE.DepthTexture(1024, 1024) });
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  shared.tLight.value = lightMap.depthTexture;

  const half = { type: THREE.HalfFloatType };
  const solid = new THREE.WebGLRenderTarget(4, 4, { ...half, samples: 4, depthTexture: new THREE.DepthTexture(4, 4) });
  const picture = new THREE.WebGLRenderTarget(4, 4, { ...half, samples: 2 });
  shared.tColor.value = solid.texture;
  shared.tDepth.value = solid.depthTexture;
  const post = new Post(renderer, shared);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyOnly = new THREE.Scene();
  const envSky = makeSky(shared);
  envSky.material.uniforms.uDisc.value = 0;
  skyOnly.add(envSky);
  let env = null;
  function lightFromSky() {
    const next = pmrem.fromScene(skyOnly, 0, 0.1, 200);
    scene.environment = next.texture;
    env?.dispose();
    env = next;
  }

  // ── Day and night ────────────────────────────────────────────────────────
  const mix = (a, b, k) => a + (b - a) * k;
  const tint = (o, night, day, k) => o.set(night).lerp(new THREE.Color(day), k);
  function applySun() {
    const k = shared.uSun.value;
    tint(shared.uLightColor.value, '#a9c4ff', '#ffe2a8', k);
    light.color.copy(shared.uLightColor.value);
    light.intensity = mix(2.3, 3.2, k);
    tint(fill.color, '#ffe6c4', '#fff3dc', k);
    fill.intensity = mix(2.1, 1.5, k);
    tint(scene.fog.color, '#0a1528', '#cfeee8', k);
    scene.environmentIntensity = mix(3.2, 0.75, k);
    const glow = effects.emissive ? 1 : 0;
    plants.glow.emissiveIntensity = mix(1, 0.12, k) * glow;
    for (const l of plants.lights) l.intensity = mix(3.4, 0, k) * glow;
  }

  // ── Size ─────────────────────────────────────────────────────────────────
  const quality = new Quality();
  let box = { w: 0, h: 0 };
  let place = layout;
  const duck = makeDuck({
    canvas: above,
    makeCanvas: () => document.createElement('canvas'),
    pads: PADS,
    ripple: (x, z, strength) => addRipple(x, z, strength),
    splash(x, z) {
      addRipple(x, z, 1.3);
      particles.splash(x, z);
    },
    onMove,
    still,
  });
  function resize() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    box = { w, h };
    const ratio = Math.min(window.devicePixelRatio || 1, quality.settings.scale, Math.sqrt(MAX_PIXELS / (w * h)));
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    solid.setSize(size.x, size.y);
    picture.setSize(size.x, size.y);
    post.resize(size.x, size.y);
    shared.uSize.value.copy(size);
    const unit = place.duckH / DUCK_TALL; // CSS pixels per unit at the duck
    shared.uPx.value = unit * ratio;
    const tan = h / unit / 2 / DISTANCE;
    camera.fov = THREE.MathUtils.radToDeg(Math.atan(tan)) * 2;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // Slide the picture up or down until the duck's waterline is where the
    // page wants it, so the horizon stays level.
    const shift = 1 - (2 * place.waterY) / h + EYE / DISTANCE / tan;
    camera.projectionMatrix.elements[9] = -shift;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    shared.uProj.value.copy(camera.projectionMatrix);
    shared.uInvProj.value.copy(camera.projectionMatrixInverse);
    camera.position.set(0, EYE, DISTANCE);
    camera.updateMatrixWorld();
    duck.resize(w, h, Math.min(window.devicePixelRatio || 1, quality.level ? 1.25 : 2), place);
    // The moon or sun goes top right, clear of the top bar.
    shared.uOrb.value.copy(rayAt(w * 0.93, 112));
    lightFromSky();
    quality.reset();
  }
  /** The direction from the camera through a point of the page. */
  function rayAt(x, y) {
    const v = new THREE.Vector3((x / box.w) * 2 - 1, 1 - (y / box.h) * 2, 0.5).applyMatrix4(camera.projectionMatrixInverse);
    return v.transformDirection(camera.matrixWorld);
  }
  /** Where that ray meets the water, or null. */
  function waterAt(x, y) {
    const d = rayAt(x, y);
    if (d.y > -0.01) return null;
    const t = camera.position.y / -d.y;
    return t > 24 ? null : { x: d.x * t + camera.position.x, z: d.z * t + camera.position.z };
  }

  // ── Frames ───────────────────────────────────────────────────────────────
  let target = shared.uSun.value;
  let ripple = 0;
  function addRipple(x, z, strength) {
    shared.uRipples.value[ripple++ % RIPPLES].set(x, z, shared.uTime.value, strength);
  }
  let frames = 0;
  function draw(dt) {
    const t = (shared.uTime.value += dt);
    const sunNow = shared.uSun.value;
    if (sunNow !== target) {
      const step = still ? 1 : dt / 1.4;
      shared.uSun.value = target > sunNow ? Math.min(target, sunNow + step) : Math.max(target, sunNow - step);
      applySun();
      if (frames % 5 === 0 || shared.uSun.value === target) lightFromSky();
    }
    if (still) duck.settle();
    else duck.step(dt);
    const height = (x, z) => waveHeight(x, z, t);
    plants.update(t, height);
    particles.update(dt);

    terrain.material.displacementScale = effects.displacement ? 1 : 0;
    light.castShadow = effects.shadows;
    plants.group.visible = effects.plants;
    particles.group.visible = effects.particles;
    water.uniforms.uSsr.value = effects.ssr ? quality.settings.ssrSteps : 0;
    water.uniforms.uRefract.value = effects.refraction ? 1 : 0;

    renderer.info.reset();
    renderer.setRenderTarget(solid);
    renderer.render(scene, camera);

    sky.visible = terrain.visible = false;
    const fog = scene.fog;
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    scene.overrideMaterial = depthOnly;
    renderer.setRenderTarget(lightMap);
    renderer.clear();
    if (effects.shadows) renderer.render(scene, light.shadow.camera);
    scene.overrideMaterial = null;
    scene.fog = fog;
    renderer.shadowMap.autoUpdate = shadows;
    sky.visible = terrain.visible = true;
    const lc = light.shadow.camera;
    shared.uLightMatrix.value.multiplyMatrices(lc.projectionMatrix, lc.matrixWorldInverse);

    post.copy.uniforms.t.value = solid.texture;
    renderer.autoClear = true;
    post.run(post.copy, picture);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(over, camera);
    renderer.autoClear = true;

    post.beamPass.uniforms.uCamera.value.copy(camera.position);
    post.beamPass.uniforms.uCamWorld.value.copy(camera.matrixWorld);
    post.render(picture.texture, { beams: effects.beams && quality.settings.volumetric, bloom: effects.bloom });
    duck.draw(shared.uSun.value);
    frames++;
  }

  let request = 0;
  let last = 0;
  let onPage = true;
  let active = true;
  let gone = false;
  const running = () => active && onPage && !document.hidden && !gone;
  function tick(now) {
    request = 0;
    if (!running()) return;
    const ms = last ? now - last : 16;
    last = now;
    try {
      draw(Math.min(ms, 50) / 1000);
    } catch (e) {
      fail(e);
      return;
    }
    if (frames === 1) {
      canvas.style.opacity = above.style.opacity = '1';
      onReady();
    }
    if (still) return;
    if (quality.frame(ms)) {
      if (quality.failed) {
        fail('too slow on this device');
        return;
      }
      resize();
    }
    request = requestAnimationFrame(tick);
  }
  function wake() {
    if (running() && !request) {
      last = 0;
      quality.reset();
      request = requestAnimationFrame(tick);
    }
  }
  const sizes = new ResizeObserver(() => {
    if (host.clientWidth !== box.w || host.clientHeight !== box.h) {
      resize();
      wake();
    }
  });
  const seen = new IntersectionObserver((e) => {
    onPage = e[e.length - 1].isIntersecting;
    wake();
  });
  const lost = (e) => {
    e.preventDefault();
    fail('the graphics card was reset');
  };

  function dispose() {
    if (gone) return;
    gone = true;
    cancelAnimationFrame(request);
    request = 0;
    sizes.disconnect();
    seen.disconnect();
    document.removeEventListener('visibilitychange', wake);
    canvas.removeEventListener('webglcontextlost', lost);
    for (const s of [scene, over, skyOnly])
      s.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [o.material].flat()) {
          if (!m) continue;
          for (const k of ['map', 'normalMap', 'displacementMap']) m[k]?.dispose();
          m.dispose();
        }
        if (o.isInstancedMesh) o.dispose();
      });
    for (const rt of [solid, picture, lightMap]) {
      rt.depthTexture?.dispose();
      rt.dispose();
    }
    light.dispose();
    env?.dispose();
    pmrem.dispose();
    post.dispose();
    depthOnly.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
    above.remove();
  }
  function fail(why) {
    console.warn('3D pond off:', why);
    dispose();
    onFail(String(why));
  }

  const api = {
    /** Day (true) or night. */
    setSun(on) {
      target = on ? 1 : 0;
      wake();
    },
    /** A small ring on the water, without drops. */
    ripple(x, y, strength) {
      const at = still ? null : waterAt(x, y);
      if (at) addRipple(at.x, at.z, strength);
    },
    setLayout(next) {
      place = next;
      resize();
      wake();
    },
    /** The cursor in the host's CSS pixels, or null when it left. */
    setPointer(x, y) {
      duck.setPointer(x, y);
    },
    /** See DuckMood in app/lib/core/duck.dart. */
    setMood(mood) {
      duck.setMood(mood);
      wake();
    },
    /** Where the duck looks, each axis -1 to 1; null for wherever it likes. */
    setGaze(x, y) {
      duck.setGaze(x, y);
      wake();
    },
    shakeHead: duck.shakeHead,
    leap: () => duck.leap(false),
    /** A click: the duck leaps and quacks, or the water splashes. */
    splash(x, y) {
      if (duck.hit(x, y)) {
        duck.leap(true);
        return;
      }
      const at = still ? null : waterAt(x, y);
      if (!at) return;
      addRipple(at.x, at.z, 1.5);
      particles.splash(at.x, at.z);
    },
    setActive(on) {
      active = on;
      wake();
    },
    dispose,
  };
  try {
    resize();
    applySun();
    sizes.observe(host);
    seen.observe(host);
    document.addEventListener('visibilitychange', wake);
    canvas.addEventListener('webglcontextlost', lost);
    wake();
  } catch (e) {
    fail(e);
    return null;
  }
  if (new URLSearchParams(location.search).get('scene') === 'debug' && ['localhost', '127.0.0.1'].includes(location.hostname)) {
    window.pond = { ...api, effects, applySun, quality, renderer, draw, duck, shared, get frames() { return frames; }, get running() { return !!request; } };
  }
  return api;
}
