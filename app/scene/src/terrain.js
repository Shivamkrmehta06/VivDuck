// The pond bed and its banks: a flat grid shaped by a height map
// (displacement map) with a matching normal map.
import * as THREE from 'three';

export const SIZE = { w: 64, d: 44, z: -6 }; // centred on x = 0, z = SIZE.z
const RES = [256, 176];

const wave = (x, z) =>
  Math.sin(x * 0.9 + 1.3) * Math.cos(z * 0.8) * 0.5 + Math.sin(x * 2.1 - z * 1.7) * 0.25 + Math.sin(x * 4.7 + z * 3.9 + 2) * 0.12;
const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Height of the ground; the water is at 0. */
export function ground(x, z) {
  const shore = -10.5 + Math.sin(x * 0.35 + 0.6) * 1.1 + Math.sin(x * 0.9) * 0.35;
  const bank = smooth(shore + 2.2, shore - 3.5, z);
  const hills = smooth(-13, -24, z) * (1.5 + Math.sin(x * 0.17 + 2.2) * 1.1 + Math.sin(x * 0.41) * 0.4);
  return -1.25 + wave(x, z) * 0.22 + bank * (1.75 + wave(x * 0.7, z * 0.7) * 0.25) + hills;
}

export function makeTerrain() {
  const [w, h] = RES;
  const heights = new Uint16Array(w * h);
  const normals = new Uint8Array(w * h * 4);
  const albedo = new Uint8Array(w * h * 4);
  const [mud, moss, pebble] = ['#1d2a26', '#2f5136', '#5d5a4a'].map((c) => new THREE.Color(c).convertLinearToSRGB());
  const at = (i, j) => [((i + 0.5) / w - 0.5) * SIZE.w, SIZE.z + (0.5 - (j + 0.5) / h) * SIZE.d];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const [x, z] = at(i, j);
      const y = ground(x, z);
      const k = i + j * w;
      heights[k] = THREE.DataUtils.toHalfFloat(y);
      const n = new THREE.Vector3(ground(x - 0.1, z) - ground(x + 0.1, z), ground(x, z + 0.1) - ground(x, z - 0.1), 0.2).normalize();
      normals.set([(n.x * 0.5 + 0.5) * 255, (n.y * 0.5 + 0.5) * 255, (n.z * 0.5 + 0.5) * 255, 255], k * 4);
      const speck = (Math.sin(i * 12.9898 + j * 78.233) * 43758.5453) % 1;
      const c = mud.clone().lerp(pebble, Math.abs(speck) * 0.5 * (y < 0 ? 1 : 0.2)).lerp(moss, smooth(-0.25, 0.25, y));
      albedo.set([c.r * 255, c.g * 255, c.b * 255, 255], k * 4);
    }
  const texture = (data, format, type) => {
    const t = new THREE.DataTexture(data, w, h, format, type);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  const map = texture(albedo, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(SIZE.w, SIZE.d, 200, 140),
    new THREE.MeshStandardMaterial({
      map,
      displacementMap: texture(heights, THREE.RedFormat, THREE.HalfFloatType),
      normalMap: texture(normals, THREE.RGBAFormat, THREE.UnsignedByteType),
      roughness: 0.85,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.z = SIZE.z;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}
