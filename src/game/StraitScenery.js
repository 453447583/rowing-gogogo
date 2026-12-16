import * as THREE from 'three';
import { PROP_LAYER } from './PropReflection.js';
import { buildStraitTerrain } from './StraitTerrain.js';
import { buildStraitLandmarks } from './StraitLandmarks.js';

const STEEL = 0x293d4b, ALLOY = 0x98a8b1, BASE = 0x182831;
const AQUA = 0x42fff5, AMBER = 0xffab36, RED = 0xe54627;
const UP = new THREE.Vector3(0, 1, 0);

function routeFrame(gates, station) {
  const index = Math.floor(station);
  const [east, north] = gates[index];
  const next = gates[index + 1];
  const dx = next[0] - east, dz = next[1] - north;
  const length = Math.hypot(dx, dz);
  const center = new THREE.Vector3(east + (station - index) * dx, 0, north + (station - index) * dz);
  const right = new THREE.Vector3(dz / length, 0, -dx / length);
  const ahead = new THREE.Vector3(dx / length, 0, dz / length);
  const point = (side, height, along = 0) => center.clone().addScaledVector(right, side)
    .addScaledVector(UP, height).addScaledVector(ahead, along);
  return { point, right, yaw: Math.atan2(dx, dz) };
}

function boxBatch(parent) {
  const buckets = new Map();
  const transform = new THREE.Object3D();
  function add(color, glow) {
    const key = glow ? 'light' : 'metal';
    if (!buckets.has(key)) buckets.set(key, []);
    transform.updateMatrix();
    buckets.get(key).push({ matrix: transform.matrix.clone(), color: new THREE.Color(color) });
  }
  function box(position, width, height, depth, color, yaw = 0, glow = false, roll = 0) {
    transform.position.copy(position);
    transform.rotation.set(0, yaw, roll);
    transform.scale.set(width, height, depth);
    add(color, glow);
  }
  function beam(start, end, width, color, glow = false) {
    transform.position.lerpVectors(start, end, 0.5);
    transform.quaternion.setFromUnitVectors(UP, end.clone().sub(start).normalize());
    transform.scale.set(width, start.distanceTo(end), width);
    add(color, glow);
  }
  function finish() {
    for (const [name, list] of buckets) {
      const lit = name === 'light';
      const material = lit ? new THREE.MeshBasicMaterial({ toneMapped: false }) :
        new THREE.MeshStandardMaterial({ metalness: 0.34, roughness: 0.46 });
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, list.length);
      mesh.name = 'strait_' + name;
      mesh.castShadow = mesh.receiveShadow = !lit;
      mesh.layers.enable(PROP_LAYER);
      list.forEach(({ matrix, color }, index) => {
        mesh.setMatrixAt(index, matrix);
        mesh.setColorAt(index, color);
      });
      parent.add(mesh);
    }
  }
  return { box, beam, finish };
}

function corridor(gates, start, end, batch, index, group, textures) {
  const { box, beam } = batch;
  const first = routeFrame(gates, start);
  const last = routeFrame(gates, end);
  const length = first.point(0, 0).distanceTo(last.point(0, 0));
  const open = index === 1 || index === 2;
  const count = Math.ceil(length / (open ? 12 : 6.8));
  const span = length / count;
  const accent = index % 2 ? AMBER : AQUA;
  const panel = document.createElement('canvas');
  panel.width = 1024;
  panel.height = 128;
  const ctx = panel.getContext('2d');
  ctx.fillStyle = '#101e28';
  ctx.fillRect(0, 0, 1024, 128);
  ctx.fillStyle = index % 2 ? '#ffad45' : '#56f4ee';
  for (const direction of [-1, 1]) {
    for (let stripe = 0; stripe < 5; stripe++) {
      const edge = 512 + direction * (318 + stripe * 33);
      ctx.beginPath();
      ctx.moveTo(edge, 22);
      ctx.lineTo(edge - direction * 23, 64);
      ctx.lineTo(edge, 106);
      ctx.lineWidth = 12;
      ctx.strokeStyle = ctx.fillStyle;
      ctx.stroke();
    }
  }
  ctx.textAlign = 'center';
  ctx.font = 'bold 78px Arial';
  ctx.fillText(['CAVE   /   01','RIDGE   /   02','LEAP   /   03','LOCK   /   04','DOCK   /   05','PORT   /   06'][index], 512, 92);
  const texture = new THREE.CanvasTexture(panel);
  texture.colorSpace = THREE.SRGBColorSpace;
  textures.push(texture);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(16, 2),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
  sign.position.copy(first.point(0, 13.96, -1.05));
  sign.rotation.y = first.yaw + Math.PI;
  group.add(sign);
  for (const side of [-1, 1]) {
    box(first.point(side * 9.65, 0.85, length / 2), 1.6, 4.6, length + 1, BASE, first.yaw);
    box(first.point(side * 8.78, 2.62, length / 2), 0.16, 0.16, length, accent, first.yaw, true);
    if (!open) {
      box(first.point(side * 7.3, 13.8, length / 2), 5.5, 1.2, length + 1.5, STEEL, first.yaw);
      box(first.point(side * 4.56, 13.36, length / 2), 0.2, 0.22, length, accent, first.yaw, true);
    }
    box(first.point(side * 8.82, 1.45, length / 2), 0.19, 0.32, length, STEEL, first.yaw);
    for (let rib = 0; rib <= count; rib++) {
      const along = rib * span;
      const outer = rib === 0 || rib === count;
      const section = outer ? 1.35 : 0.68;
      if (open && !outer) {
        beam(first.point(side * 9.5, 2, along), first.point(side * 11.4, 11.6, along), 1, STEEL);
        beam(first.point(side * 10.95, 11, along), first.point(side * 8.8, 11, along), 0.32, accent, true);
        continue;
      }
      box(first.point(side * 8.7, 1.62, along), 0.42, 3.3, 0.68, ALLOY, first.yaw);
      box(first.point(side * 9.54, 7.4, along), section, 10.4, section, ALLOY, first.yaw);
      beam(first.point(side * 9.54, 8.6, along), first.point(side * 5.3, 13.3, along), section, STEEL);
      beam(first.point(side * 9.05, 8.6, along), first.point(side * 4.93, 13.13, along), 0.14, accent, true);
      box(first.point(side * 8.74, 4.32, along), 0.16, 2.4, 0.28, outer ? AMBER : AQUA, first.yaw, true);
      if (!open && rib < count) {
        beam(first.point(side * 9.76, 3, along), first.point(side * 9.76, 10, along + span), 0.36, STEEL);
        if (index === 3 || index === 5) {
          box(first.point(side * 9.85, 7.7, along + span / 2), 0.52, 9.6, span * 0.72, STEEL, first.yaw);
          box(first.point(side * 9.5, 7.3, along + span / 2), 0.16, 0.18, span * 0.66, accent, first.yaw, true);
          box(first.point(side * 2.3, 13.8, along + span / 2), 4.6, 0.7, span * 0.86, BASE, first.yaw);
        }
      }
      if (side > 0) {
        box(first.point(0, 13.74, along), 16, 1.25, section, ALLOY, first.yaw);
        if (outer) {
          box(first.point(0, 14.5, along), 21, 1.6, 1.6, BASE, first.yaw);
          box(first.point(0, 14, along - 0.83), 20, 0.15, 0.1, accent, first.yaw, true);
        }
      }
    }
  }
}

function breakwater(track, station, side, batch) {
  const { point, yaw, right } = routeFrame(track.gates, station);
  const { box, beam } = batch;
  const inner = 2.35;
  const outer = track.gateWidth + 1.6;
  const mid = (outer + inner) * 0.5;
  const width = outer - inner;
  const center = point(side * mid, 0);
  track.dockMarks.push({ x: center.x, z: center.z, nx: right.x * side, nz: right.z * side });
  const parts = [];
  for (const [offset, along, radius] of [[inner + 2.2, 0, 2.2], [mid, 0, 2.2], [outer - 2.2, 0, 2.2],
    [inner + 1, 1.2, 1], [inner + 1, -1.2, 1]]) {
    const pos = point(side * offset, 0, along);
    const collider = { x: pos.x, z: pos.z, r: radius, dock: true, bottomY: -1, topY: 2.58 };
    parts.push({ collider, pos });
  }
  box(point(side * mid, 0.6), width, 3, 4.4, BASE, yaw);
  box(point(side * mid, 2.29), width, 0.42, 4.42, ALLOY, yaw);
  box(point(side * mid, 0.36, -2.22), width, 0.32, 0.16, RED, yaw);
  for (let mark = 0; mark < 6; mark++) {
    const offset = inner + 0.4 + mark * (width - 1.4) / 5;
    for (const direction of [-1, 1]) {
      beam(point(side * offset, 1.34, -2.26), point(side * (offset + 0.6), 1.34 + direction * 0.51, -2.26), 0.23, AMBER, true);
    }
  }
  box(point(side * (inner + 0.35), 2.84), 0.5, 0.7, 0.5, RED, yaw, true);
  return { parts, direction: right.multiplyScalar(side) };
}

function bridge(batch, north, left, right, level, distance) {
  const { box, beam } = batch;
  const point = (east, height, offset = 0) => new THREE.Vector3(east, height, north + offset);
  const center = (right + left) / 2;
  const span = right - left;
  box(point(center, level), 460, 2, 12, STEEL);
  box(point(center, level + 1.25), 460, 0.55, 13, ALLOY);
  for (const direction of [-1, 1]) {
    for (const offset of [145, 217]) {
      const east = center + offset * direction;
      if (distance(east, north) < 14) continue;
      box(point(east, level / 2 - 1), 5.6, level + 1, 9, STEEL);
      box(point(east, level - 2.4), 10, 2.8, 11, ALLOY);
      box(point(east, 0.8), 10, 6, 14, BASE);
    }
    const end = center + direction * 230;
    const slope = Math.atan2(level, 140);
    const mid = end + direction * 70;
    box(point(mid, level / 2), Math.hypot(140, level), 2.2, 12, STEEL, 0, false, -direction * slope);
    for (let step = 1; step < 14; step += 4) {
      const height = level * (1 - (step + 0.5) / 14);
      const east = end + direction * (step * 10 + 5);
      if (distance(east, north) > 12) {
        box(point(east, height / 2 - 1), 5, height + 1, 10, ALLOY);
      }
    }
    for (const side of [-1, 1]) {
      beam(point(end, level, side * 6.1), point(end + direction * 140, 0, side * 6.1), 0.18, AQUA, true);
    }
  }
  for (const side of [-1, 1]) {
    box(point(center, level, side * 6.1), 460, 0.19, 0.2, AQUA, 0, true);
    box(point(center, level + 2.1, side * 6.2), 460, 0.22, 0.25, STEEL);
    for (const tower of [left, right]) {
      const offset = side * 7.8;
      box(point(tower, 1, offset), 9, 8, 8, BASE);
      box(point(tower, level / 2 + 1, offset), 4.8, level, 5.2, ALLOY);
      const tip = point(tower, level + 48, side * 2.3);
      beam(point(tower, level, offset), tip, 3.6, ALLOY);
      beam(point(tower, level + 3, offset + side * 1.85), point(tower, level + 48, side * 4.1), 0.32, AQUA, true);
      box(tip, 3.7, 0.7, 3.7, RED, 0, true);
      for (const direction of [-1, 1]) {
        for (let cable = 1; cable <= 9; cable++) {
          const anchor = point(tower + direction * (5 + (span / 2 - 7) * cable / 9), level + 1, side * 5.7);
          beam(point(tower, level + 23 + cable * 2.65, side * (5 - cable * 0.3)), anchor, 0.17, 0xb7bec0);
        }
      }
    }
    for (let east = center - 203; east < center + 211; east += 13) {
      box(point(east, level + 3.9, side * 6), 0.17, 5, 0.17, STEEL);
      box(point(east, level + 6.4, side * 5.35), 0.32, 0.2, 1.66, AMBER, 0, true);
    }
  }
}

function harbor(batch, group, random, textures, distance) {
  const { box } = batch;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1b2734';
  ctx.fillRect(0, 0, 512, 1024);
  for (let row = 0; row < 40; row++) {
    const warm = random() < 0.15;
    for (let column = 0; column < 16; column++) {
      const light = Math.round(35 + random() * 45 + row * 1.7);
      ctx.fillStyle = warm && random() > 0.45 ? '#f1ce92' : 'rgb(' + light * 0.63 + ',' + light + ',' + (light + 23) + ')';
      ctx.fillRect(column * 32 + 1, row * 25.6 + 3, 29, 19);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  textures.push(texture);
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.28, metalness: 0.24,
    emissiveMap: texture, emissive: 0x9da8b8 });
  const towers = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 72);
  towers.name = 'strait_marina';
  towers.layers.enable(PROP_LAYER);
  towers.castShadow = towers.receiveShadow = true;
  const transform = new THREE.Object3D();
  towers.count = 0;
  for (let index = 0; index < 72; index++) {
    const column = index % 12;
    const east = [-231,-195,-160,-129,-51,-16,21,100,136,224,260,296][column] + random() * 4;
    const north = -51 + Math.floor(index / 12) * 34 + random() * 3;
    const facing = column < 4 || column === 7 || column === 8 ? -1 : 1;
    if (distance(east, north) < 21 || Math.abs(north - 34) < 21) continue;
    const width = 14 + random() * 12;
    const height = 24 + random() * 76 + (column === 1 || column === 10 ? 44 : 0);
    const point = (rise, offset = 0) => new THREE.Vector3(east + offset, rise, north);
    transform.position.copy(point(height / 2));
    transform.scale.set(width, height, 22);
    transform.updateMatrix();
    towers.setMatrixAt(towers.count++, transform.matrix);
    const accent = index % 3 ? AQUA : AMBER;
    box(point(3), width + 6, 10, 29, STEEL);
    box(point(1.35), width + 7, 0.62, 30, BASE);
    box(point(5.85), width + 6.7, 0.21, 29.7, accent, 0, true);
    box(point(7.78), width + 7.3, 0.88, 30.3, ALLOY);
    for (let pier = -12; pier <= 12; pier += 6) {
      const position = point(3.6, -facing * (width / 2 + 3));
      position.z += pier;
      box(position, 1.3, 8.7, 0.87, BASE);
    }
    box(point(height), width + 1, 2.5, 23, BASE);
    box(point(height - 1.5), width + 1, 0.48, 22.7, accent, 0, true);
    box(point(height + 2.8), width * 0.64, 5.6, 15, STEEL);
    box(point(height * 0.56, -facing * (width / 2 + 0.3)), 0.68, height * 0.69, 1.2, accent, 0, true);
    for (let floor = 12; floor < height - 3; floor += 14) {
      box(point(floor), width + 1, 0.9, 23, ALLOY);
    }
  }
  group.add(towers);
}

function raceMarkers(track, batch, group, textures) {
  const jump = routeFrame(track.gates, track.map.marineFeatures.launchChain.startGate + 0.5);
  for (const along of [12, 24, 36]) {
    const tint=along===24?AQUA:AMBER;
    for(const side of [-1,1]){
      const foot=jump.point(side*11,-.6,along);
      const bend=jump.point(side*10,5.5,along);
      const tip=jump.point(side*6.8,8,along);
      batch.beam(foot,bend,.58,STEEL);
      batch.beam(bend,tip,.45,ALLOY);
      batch.beam(jump.point(side*9.85,5.2,along-.26),jump.point(side*6.75,7.76,along-.26),.11,tint,true);
      for(let j=0;j<3;j++)batch.box(jump.point(side*(10.7-j*.17),1+j,along-.3),.38,.54,.11,tint,jump.yaw,true);
    }
  }
  for (const shortcut of track.shortcuts) {
    const [entry, next] = shortcut.points;
    const length = Math.hypot(next[0] - entry[0], next[1] - entry[1]);
    const mainLength = track.arcCum[shortcut.to] - track.arcCum[shortcut.from];
    const saved = mainLength - shortcut.points.slice(1).reduce((total, point, index) => total +
      Math.hypot(point[0] - shortcut.points[index][0], point[1] - shortcut.points[index][1]), 0);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#082332';
    ctx.fillRect(0, 0, 512, 96);
    ctx.fillStyle = '#76ffbb';
    ctx.textAlign = 'center';
    ctx.font = 'bold 56px Microsoft YaHei, sans-serif';
    ctx.fillText('近道   −' + Math.round(saved) + ' m', 256, 68);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    textures.push(texture);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.875),
      new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
    const frame = routeFrame(shortcut.points, Math.min(0.82, 25 / length));
    sign.position.copy(frame.point(0, 8.8));
    sign.rotation.y = frame.yaw + Math.PI;
    group.add(sign);
    batch.box(frame.point(0, 7.8), 11.5, 0.14, 0.38, 0x5affb0, frame.yaw, true);
  }
}

export function buildStraitScenery(track, config) {
  const group = new THREE.Group();
  group.name = 'strait_coast';
  track.group.add(group);
  let seed = 27189;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const textures = [];
  const { granite, distance } = buildStraitTerrain(track, group, random, textures);
  const ridgeBatch = boxBatch(group);
  raceMarkers(track, ridgeBatch, group, textures);
  const updateLandmarks = buildStraitLandmarks(group, track, config, granite, random, textures, ridgeBatch);
  const harborBatch = boxBatch(group);
  harbor(harborBatch, group, random, textures, distance);
  bridge(harborBatch, 34, -138, -42, 22, distance);
  harborBatch.finish();
  bridge(ridgeBatch, -474, 333, 457, 28, distance);
  ridgeBatch.finish();
  config.corridors.forEach(([start, end], index) => {
    const batch = boxBatch(group);
    corridor(track.gates, start, end, batch, index, group, textures);
    batch.finish();
  });
  const slides = [];
  for (const [station, side, period] of config.breakwaters) {
    const arm = new THREE.Group();
    arm.name = 'strait_slide';
    group.add(arm);
    const batch = boxBatch(arm);
    const slide = breakwater(track, station, side, batch);
    batch.finish();
    slides.push({ arm, period, ...slide });
  }
  return {
    update(time, colliders) {
      updateLandmarks(time);
      for (const { arm, direction, period, parts } of slides) {
        const travel = 6.4 * THREE.MathUtils.smoothstep(-Math.cos(time * Math.PI * 2 / period), -0.75, 0.78);
        arm.position.copy(direction).multiplyScalar(travel);
        for (const { collider, pos } of parts) {
          collider.px = collider.x;
          collider.pz = collider.z;
          collider.x = pos.x + arm.position.x;
          collider.z = pos.z + arm.position.z;
          colliders.push(collider);
        }
      }
    },
    dispose() {
      textures.forEach(texture => texture.dispose());
      group.traverse(child => { if (child.isInstancedMesh) child.dispose(); });
    },
  };
}
