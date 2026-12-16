import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export function towerSign(title, subtitle, { width = 3, height = 1, color = '#773d36' } = {}) {
  const sign = new THREE.Group();
  const board = new THREE.Mesh(new RoundedBoxGeometry(width, height, .16, 2, .075),
    new THREE.MeshStandardMaterial({ color, roughness: .8 }));
  sign.add(board);
  if (typeof document === 'undefined') return sign;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (!ctx) return sign;
  ctx.fillStyle = '#f8e8c9';
  ctx.fillRect(0, 0, 1024, 384);
  ctx.strokeStyle = color;
  ctx.lineWidth = 9;
  ctx.strokeRect(22, 22, 980, 340);
  ctx.fillStyle = '#50312d';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 146px Microsoft YaHei, sans-serif';
  ctx.fillText(title, 512, subtitle ? 144 : 195, 900);
  if (subtitle) {
    ctx.fillStyle = color;
    ctx.font = 'bold 68px Microsoft YaHei, sans-serif';
    ctx.fillText(subtitle, 512, 282, 900);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const geometry = new THREE.PlaneGeometry(width * .91, height * .79);
  const material = new THREE.MeshBasicMaterial({ map: texture });
  for (const side of [-1, 1]) {
    const face = new THREE.Mesh(geometry, material);
    face.position.z = side * .086;
    face.rotation.y = side < 0 ? Math.PI : 0;
    sign.add(face);
  }
  return sign;
}

export function disposeTowerDecoration(root) {
  const resources = new Set();
  root.traverse((object) => {
    if (object.geometry) resources.add(object.geometry);
    if (object.material?.map) resources.add(object.material.map);
    if (object.material) resources.add(object.material);
  });
  resources.forEach((resource) => resource.dispose());
  root.removeFromParent();
}
