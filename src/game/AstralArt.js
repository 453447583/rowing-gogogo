import * as THREE from 'three';
import cluster from './astralCrystal.json' with { type: 'json' };

// Shared art stays resident between casts. Each instance owns its material and geometry.
const maps = new Map();
export function astralMap(name) {
  if (typeof document === 'undefined') return null;
  if (!maps.has(name)) {
    const map = new THREE.TextureLoader().load('/textures/astral/' + name + '.webp');
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    maps.set(name, map);
  }
  return maps.get(name);
}

export function crystal(size, palette) {
  const geo = new THREE.BufferGeometry();
  for (const key of ['position', 'uv', 'color']) {
    geo.setAttribute(key, new THREE.Float32BufferAttribute(cluster[key], key === 'uv' ? 2 : 3));
  }
  geo.scale(size, size, size);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    vertexColors: true, map: astralMap(palette), side: THREE.DoubleSide, toneMapped: false,
  }));
}

export function decal(radius, art, color, opacity = 1) {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 96), new THREE.MeshBasicMaterial({
    map: astralMap(art), color, opacity, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, toneMapped: false,
  }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = art === 'fracture' ? 2 : 3;
  return mesh;
}

// Unwrap the inscription along the actual band. Preserve open gaps and indexed draw ranges.
export function bandGeometry(inner, outer, segments, rows = 1, start = 0, span = Math.PI * 2) {
  const geo = new THREE.RingGeometry(inner, outer, segments, rows, start, span);
  for (let row = 0; row <= rows; row++) {
    for (let i = 0; i <= segments; i++) {
      geo.attributes.uv.setXY(row * (segments + 1) + i, i / segments, row / rows);
    }
  }
  return geo;
}

export function runeBand(geometry, material) {
  material.map = astralMap('script');
  material.transparent = true;
  material.depthWrite = false;
  material.toneMapped = false;
  return new THREE.Mesh(geometry, material);
}
