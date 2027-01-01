// The school of koi: one instanced mesh moved by the boids.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { Boids } from './boids.js';
import { seeded } from './plants.js';

const COUNT = 64;

export function makeFish(shared) {
  const body = new THREE.SphereGeometry(1, 18, 12).scale(0.2, 0.062, 0.05);
  const tail = new THREE.ConeGeometry(0.075, 0.15, 8).rotateZ(-Math.PI / 2).scale(1, 1, 0.2).translate(-0.24, 0, 0);
  const geometry = mergeGeometries([body, tail]);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.35, emissive: '#ffffff', emissiveIntensity: 1 });
  material.onBeforeCompile = (s) => {
    s.uniforms.uTime = shared.uTime;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vFish;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFish = position;
        float tailness = smoothstep(0.12, -0.3, position.x);
        transformed.z += sin(uTime * 9.0 + position.x * 9.0 + float(gl_InstanceID) * 1.7) * 0.06 * tailness;`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFish;')
      .replace(
        '#include <emissivemap_fragment>',
        `// A glowing stripe along the back.
        float stripe = smoothstep(0.022, 0.0, abs(vFish.z)) * smoothstep(0.0, 0.03, vFish.y) + smoothstep(-0.2, -0.3, vFish.x) * 0.5;
        totalEmissiveRadiance *= diffuseColor.rgb * (stripe * 2.4 + 0.12);`,
      );
  };
  const mesh = new THREE.InstancedMesh(geometry, material, COUNT);
  mesh.frustumCulled = false;
  const rnd = seeded(5);
  const palette = ['#ff6a1f', '#ffb52e', '#ff4a2a', '#eef4ff', '#35d6c6'].map((c) => new THREE.Color(c));
  const boids = new Boids(COUNT, { x: [-8, 8], y: [-0.6, -0.16], z: [-5, 4] }, rnd);
  const size = boids.fish.map((_, i) => {
    mesh.setColorAt(i, palette[Math.floor(rnd() * palette.length)]);
    return 0.62 + rnd() * 0.5;
  });
  const o = new THREE.Object3D();
  return {
    mesh,
    material,
    boids,
    update(dt, threats) {
      boids.step(dt, threats);
      boids.fish.forEach((f, i) => {
        o.position.set(...f.p);
        o.rotation.set(0, Math.atan2(-f.v[2], f.v[0]), Math.asin(THREE.MathUtils.clamp(f.v[1], -0.4, 0.4)), 'YXZ');
        o.scale.setScalar(size[i]);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
