// The VivDuck mascot in 3D, facing left like the drawn one. Its waterline is
// y = 0 and it stands about 2.1 tall.
import * as THREE from 'three';

import { ellipsoid, meshOf, roundCone, smin } from './sdf.js';

const HEAD = [-0.46, 1.22, 0];
const HEAD_R = 0.58;

const body = (x, y, z) => {
  const az = Math.abs(z);
  let d = ellipsoid(x, y, z, [0.12, 0.3, 0], [1.04, 0.56, 0.7]);
  d = smin(d, roundCone(x, y, z, [0.72, 0.5, 0], [1.3, 0.98, 0], 0.34, 0.05), 0.35);
  d = smin(d, Math.hypot(x - HEAD[0], y - HEAD[1], z - HEAD[2]) - HEAD_R, 0.22);
  return smin(d, ellipsoid(x, y, az, [0.3, 0.42, 0.6], [0.46, 0.24, 0.17]), 0.05);
};

export function makeDuck() {
  const duck = new THREE.Group();
  const geometry = meshOf(body, [-1.25, -0.45, -0.95], [1.5, 1.95, 0.95], 0.045);
  const p = geometry.attributes.position;
  const colors = [];
  const [yellow, deep, blush] = ['#ffc62e', '#f5a312', '#ff8e5c'].map((c) => new THREE.Color(c));
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), Math.abs(p.getZ(i))];
    const c = yellow.clone().lerp(deep, THREE.MathUtils.smoothstep(0.35 - y, 0, 0.8) * 0.7);
    const wing = ellipsoid(x, y, z, [0.3, 0.42, 0.6], [0.46, 0.24, 0.17]);
    c.lerp(deep, (1 - THREE.MathUtils.smoothstep(wing, -0.02, 0.06)) * 0.65);
    c.lerp(blush, (1 - THREE.MathUtils.smoothstep(Math.hypot(x + 0.68, y - 1.05, z - 0.49), 0.05, 0.14)) * 0.75);
    colors.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const rubber = (o) => new THREE.MeshPhysicalMaterial({ roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.16, ...o });
  const add = (g, m, parent = duck) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  add(geometry, rubber({ vertexColors: true }));

  const orange = rubber({ color: '#f26a1f' });
  const ball = new THREE.SphereGeometry(1, 32, 20);
  const upper = add(ball, orange);
  upper.scale.set(0.27, 0.085, 0.2);
  upper.position.set(-1.1, 1.17, 0);
  upper.rotation.z = -0.1;
  const lower = add(ball, orange);
  lower.scale.set(0.19, 0.055, 0.15);
  lower.position.set(-1.05, 1.05, 0);
  lower.rotation.z = 0.16;

  const curl = new THREE.CatmullRomCurve3([[-0.42, 1.74, 0], [-0.4, 1.9, 0], [-0.32, 2.0, 0], [-0.2, 2.02, 0]].map((v) => new THREE.Vector3(...v)));
  add(new THREE.TubeGeometry(curl, 16, 0.045, 10), rubber({ color: '#f7ac17' }));
  const tip = add(ball, rubber({ color: '#f7ac17' }));
  tip.scale.setScalar(0.05);
  tip.position.set(-0.2, 2.02, 0);

  const white = rubber({ color: '#ffffff', roughness: 0.2 });
  const black = rubber({ color: '#0b1020', roughness: 0.12 });
  const shine = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const eyes = [1, -1].map((side) => {
    const out = new THREE.Vector3(-0.5, 0.16, side * 0.78).normalize();
    const eye = new THREE.Group();
    eye.position.set(...HEAD).addScaledVector(out, HEAD_R - 0.035);
    eye.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), out);
    duck.add(eye);
    add(ball, white, eye).scale.set(0.15, 0.17, 0.07);
    const pupil = new THREE.Group();
    eye.add(pupil);
    add(ball, black, pupil).scale.set(0.088, 0.098, 0.04);
    const glint = add(ball, shine, pupil);
    glint.castShadow = false;
    glint.scale.setScalar(0.024);
    glint.position.set(0.028, 0.04, 0.036);
    const arch = new THREE.CatmullRomCurve3([[-0.13, 0.215, 0.0], [-0.07, 0.25, 0.015], [0, 0.262, 0.02], [0.07, 0.25, 0.015], [0.13, 0.215, 0.0]].map((v) => new THREE.Vector3(...v)));
    add(new THREE.TubeGeometry(arch, 12, 0.022, 8), black, eye);
    return { eye, pupil, side };
  });

  // The two gold sparkles of a playful duck.
  const star = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 0.26 : 1;
    const a = (i * Math.PI) / 4;
    star[i ? 'lineTo' : 'moveTo'](Math.sin(a) * r, Math.cos(a) * r);
  }
  const gold = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffb52e', emissiveIntensity: 2.2, side: THREE.DoubleSide });
  const sparkles = [[0.52, 2.02, 0.17], [0.88, 1.66, 0.12]].map(([x, y, s]) => {
    const m = new THREE.Mesh(new THREE.ShapeGeometry(star), gold);
    m.position.set(x, y, 0.2);
    m.userData.s = s;
    duck.add(m);
    return m;
  });

  let blink = 2;
  const look = new THREE.Vector2();
  return {
    group: duck,
    gold,
    /** [aim] is where the cursor is, -1..1 from the duck's head; [wave] the water's height under it. */
    update(t, dt, aim, wave, heading) {
      duck.position.y = wave + Math.sin(t * 1.3) * 0.02;
      duck.rotation.set(Math.sin(t * 0.9) * 0.025, heading + look.x * 0.1, Math.sin(t * 1.1 + 1) * 0.03);
      look.lerp(aim, 1 - Math.exp(-dt * 6));
      blink -= dt;
      if (blink < -0.16) blink = 2.2 + Math.random() * 3;
      const open = blink < 0 ? Math.max(0.08, Math.abs(blink + 0.08) / 0.08) : 1;
      for (const { eye, pupil, side } of eyes) {
        eye.scale.y = open;
        pupil.position.set(look.x * 0.045 * side - 0.01 * side, look.y * 0.05, 0.05);
      }
      for (const [i, s] of sparkles.entries()) {
        s.scale.setScalar(s.userData.s * (0.8 + 0.2 * Math.sin(t * 2.4 + i * 2)));
        s.rotation.y = -heading;
      }
    },
  };
}
