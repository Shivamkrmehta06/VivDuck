// Everything that is drawn many times from one shape: reeds, cattails,
// stones, lily pads and glowing lotus lanterns.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { ground } from './terrain.js';

export function seeded(s) {
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

function instanced(geometry, material, items, { cast = true } = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const o = new THREE.Object3D();
  items.forEach((it, i) => {
    o.position.set(...it.p);
    o.rotation.set(...(it.r ?? [0, 0, 0]));
    o.scale.set(...(it.s ?? [1, 1, 1]));
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    if (it.c) mesh.setColorAt(i, it.c);
  });
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** Bends a plant with the wind, more towards its tip. */
function sway(material, uTime) {
  material.onBeforeCompile = (s) => {
    s.uniforms.uTime = uTime;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec2 root = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        float bend = position.y * position.y * 0.07;
        transformed.x += sin(uTime * 1.1 + root.x * 0.8 + root.y) * bend;
        transformed.z += cos(uTime * 0.8 + root.x) * bend * 0.5;`,
      );
  };
  return material;
}

/** Where the lily pads float: x, z. */
export const PADS = [[-6.6, 1.2], [-5.4, 0.3], [-3.1, -3.4], [-1.6, 2.5], [-2.3, 2.9], [0.4, -4.2], [6.1, 0.2], [5.2, -1.6], [6.9, -2.3], [-7.6, -3.9], [-0.9, 1.7], [-4.6, 3.5], [8.6, 1.4], [-9.5, 0.4], [3.6, -5.6], [-5.9, -5.8]];

export function makePlants(shared) {
  const rnd = seeded(11);
  const group = new THREE.Group();

  // Reeds stand in clumps along the shore and at both sides of the pond.
  const blade = new THREE.PlaneGeometry(0.07, 1, 1, 7).translate(0, 0.5, 0);
  const bp = blade.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const y = bp.getY(i);
    bp.setX(i, bp.getX(i) * (1 - y * y * 0.95));
    bp.setZ(i, y * y * 0.16);
  }
  blade.computeVertexNormals();
  const reeds = [];
  const tails = [];
  for (let c = 0; c < 46; c++) {
    const side = c < 12;
    const cx = side ? (c % 2 ? 1 : -1) * (8.4 + rnd() * 3.5) : (rnd() - 0.5) * 46;
    const cz = side ? -6 + rnd() * 5 : -8.6 - rnd() * 3.4;
    for (let i = 0; i < 26; i++) {
      const x = cx + (rnd() - 0.5) * 1.5;
      const z = cz + (rnd() - 0.5) * 1.1;
      const y = Math.max(ground(x, z), -0.5) - 0.05;
      const tall = 1 + rnd() * 1.15 - y * 0.5;
      const p = [x, y, z];
      const green = new THREE.Color().setHSL(0.27 + rnd() * 0.09, 0.42, 0.16 + rnd() * 0.12);
      reeds.push({ p, r: [0, rnd() * 6.3, (rnd() - 0.5) * 0.3], s: [1, tall, 1], c: green });
      if (i % 7 === 0) tails.push({ p, s: [1, tall * 1.06, 1] });
    }
  }
  group.add(instanced(blade, sway(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.6 }), shared.uTime), reeds));
  const stem = new THREE.CylinderGeometry(0.012, 0.016, 1, 5).translate(0, 0.5, 0);
  const head = new THREE.CapsuleGeometry(0.045, 0.14, 4, 8).translate(0, 0.96, 0);
  const tint = (g, hex) => {
    const c = new THREE.Color(hex);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => [c.r, c.g, c.b]).flat(), 3));
    return g;
  };
  group.add(
    instanced(
      mergeGeometries([tint(stem, '#3c5a2e'), tint(head, '#6b3d1e')]),
      sway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), shared.uTime),
      tails,
    ),
  );

  // Wet stones on the bed and the shore.
  const rock = new THREE.IcosahedronGeometry(1, 3);
  const rp = rock.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const [x, y, z] = [rp.getX(i), rp.getY(i), rp.getZ(i)];
    const s = 1 + Math.sin(x * 3 + 1) * 0.1 + Math.sin(y * 4 + z * 3) * 0.1 + Math.sin(z * 7 + x * 5) * 0.04;
    rp.setXYZ(i, x * s, y * s, z * s);
  }
  rock.computeVertexNormals();
  const stones = Array.from({ length: 150 }, (_, i) => {
    const shore = i < 50;
    const x = (rnd() - 0.5) * (shore ? 40 : 20);
    const z = shore ? -8 - rnd() * 3 : -5 + rnd() * 11;
    const s = 0.1 + rnd() * rnd() * (shore ? 0.55 : 0.34);
    return {
      p: [x, ground(x, z) + s * 0.2, z],
      r: [rnd() * 6, rnd() * 6, 0],
      s: [s, s * 0.65, s * 0.9],
      c: new THREE.Color().setHSL(0.1 + rnd() * 0.45, 0.1, 0.22 + rnd() * 0.25),
    };
  });
  group.add(instanced(rock, new THREE.MeshPhysicalMaterial({ roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.25 }), stones));

  // Lily pads: a disc with a notch and a raised rim, riding the waves.
  const pad = new THREE.CircleGeometry(1, 40, 0.28, Math.PI * 2 - 0.56).rotateX(-Math.PI / 2);
  const pp = pad.attributes.position;
  for (let i = 0; i < pp.count; i++) {
    const r = Math.hypot(pp.getX(i), pp.getZ(i));
    pp.setY(i, r > 0.9 ? 0.035 : 0.0);
  }
  pad.computeVertexNormals();
  const pads = PADS.map(([x, z]) => ({
    p: [x, 0, z],
    r: [0, rnd() * 6.3, 0],
    s: Array(3).fill(0.34 + rnd() * 0.24),
    c: new THREE.Color().setHSL(0.33 + rnd() * 0.05, 0.5, 0.2 + rnd() * 0.08),
  }));
  const padMesh = instanced(pad, new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, roughness: 0.75, clearcoat: 0.2, clearcoatRoughness: 0.4 }), pads);
  group.add(padMesh);

  // Lotus lanterns: three rings of petals, lit from inside.
  const petal = new THREE.SphereGeometry(1, 10, 8);
  const pt = petal.attributes.position;
  for (let i = 0; i < pt.count; i++) {
    const y = pt.getY(i) * 0.5 + 0.5;
    pt.setXYZ(i, pt.getX(i) * 0.3 * Math.sin(Math.PI * Math.min(1, y * 0.85 + 0.12)), y, pt.getZ(i) * 0.05 + y * y * 0.25);
  }
  petal.computeVertexNormals();
  const petals = [];
  for (const [count, tilt, len, turn] of [[9, 1.12, 0.3, 0], [8, 0.7, 0.29, 0.3], [6, 0.3, 0.26, 0.1]])
    for (let i = 0; i < count; i++)
      petals.push(petal.clone().scale(len, len, len).rotateX(tilt).rotateY((i / count) * Math.PI * 2 + turn));
  const lotusAt = [0, 6, 2, 10, 9].map((i) => pads[i]);
  const glow = new THREE.MeshStandardMaterial({ color: '#ffb3c4', emissive: '#ff6a2a', emissiveIntensity: 1, roughness: 0.5, side: THREE.DoubleSide });
  glow.onBeforeCompile = (s) => {
    // Hottest at the heart of the flower.
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vHeart;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeart = 1.0 - smoothstep(0.02, 0.3, length(position.xz));');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vHeart;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= mix(vec3(0.5, 0.18, 0.28), vec3(2.6, 1.9, 0.9), vHeart);');
  };
  const lotus = instanced(mergeGeometries(petals), glow, lotusAt.map((q) => ({ p: [q.p[0], 0.05, q.p[2]], s: Array(3).fill(1.05) })));
  group.add(lotus);
  const lights = lotusAt.slice(0, 4).map((q) => {
    const l = new THREE.PointLight('#ff8a45', 1, 5, 1.8);
    l.position.set(q.p[0], 0.45, q.p[2]);
    group.add(l);
    return l;
  });

  const m = new THREE.Matrix4();
  const o = new THREE.Object3D();
  const float = (mesh, items, lift, height, t) => {
    items.forEach((it, i) => {
      o.position.set(it.p[0], height(it.p[0], it.p[2]) + lift, it.p[2]);
      o.rotation.set(Math.sin(t * 0.9 + i) * 0.035, it.r[1] + Math.sin(t * 0.2 + i) * 0.1, Math.cos(t * 0.7 + i * 2) * 0.035);
      o.scale.setScalar(mesh === lotus ? 1.05 : it.s[0]);
      o.updateMatrix();
      m.copy(o.matrix);
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  return {
    group,
    glow,
    lights,
    update(t, height) {
      float(padMesh, pads, 0.02, height, t);
      float(lotus, lotusAt, 0.05, height, t);
    },
  };
}
