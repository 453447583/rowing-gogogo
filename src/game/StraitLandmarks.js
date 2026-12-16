import * as THREE from 'three';
import { PROP_LAYER } from './PropReflection.js';

const TAU = Math.PI * 2;

function surface(group, name, material, rows, columns, vertex) {
  const positions = [], colors = [], uvs = [], faces = [];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= columns; col++) {
      const { position, color, uv } = vertex(row / rows, col / columns);
      positions.push(...position);
      colors.push(...color);
      uvs.push(...uv);
      if (row && col) {
        const index = positions.length / 3 - 1;
        const prev = index - columns - 1;
        faces.push(prev - 1, index - 1, prev, prev, index - 1, index);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.layers.enable(PROP_LAYER);
  group.add(mesh);
  return mesh;
}

function seaCave(group, track, config, granite, random) {
  const [entrance, exit] = config.cave;
  const [east, start] = track.gates[entrance];
  const length = start - track.gates[exit][1];
  const cave = new THREE.Group();
  cave.position.set(east, 0, start);
  group.add(cave);
  const stone = new THREE.MeshStandardMaterial({
    map: granite, side: THREE.DoubleSide, vertexColors: true, roughness: 0.71, emissive: 0x06141d,
  });
  surface(cave, 'strait_grotto', stone, 90, 48, (along, across) => {
    const angle = across * Math.PI;
    const ripple = Math.sin(along * 29 + angle * 5) + Math.sin(along * 71 - angle * 3);
    const width = 13.4 + ripple * 0.76 + random() * 1.3;
    const height = 21 + ripple + random() * 2.1;
    const shine = Math.pow(Math.sin(along * 24 + angle), 6) * (1 - Math.sin(angle));
    return {
      position: [Math.cos(angle) * width, Math.sin(angle) * height - 3, -along * length],
      color: [0.28 + shine * 0.2, 0.52 + shine * 1.6, 0.72 + shine * 2.4],
      uv: [along * 14, across * 4],
    };
  });
  const shell = new THREE.MeshLambertMaterial({ map: granite, vertexColors: true, side: THREE.DoubleSide });
  surface(cave, 'strait_caps', shell, 78, 52, (along, across) => {
    const angle = across * Math.PI;
    const ridge = Math.sin(along * 18 + angle * 1.4) * 4 + random() * 3;
    const tint = 0.6 + 0.35 * Math.sin(angle);
    return {
      position: [Math.cos(angle) * (32 + ridge), Math.sin(angle) * (38 + ridge) - 4, -along * length],
      color: [tint, tint, tint], uv: [along * 13, across * 8],
    };
  });
  for (const depth of [0, -length]) {
    surface(cave, 'strait_cave_mouth', shell, 9, 48, (band, across) => {
      const angle = across * Math.PI;
      const edge = 1 + random() * 0.1;
      return {
        position: [Math.cos(angle) * (11.6 + band * 29) * edge,
          Math.sin(angle) * (17.5 + band * 30) * edge - 3,
          depth + (depth === 0 ? 1 : -1) * random() * 3.5],
        color: [0.46 + band, 0.6 + band, 0.72 + band], uv: [band * 2.8, across * 7],
      };
    });
  }
  const crystals = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1),
    new THREE.MeshStandardMaterial({ color: 0x6de4ff, roughness: 0.19, metalness: 0.32,
      emissive: 0x008ad4, emissiveIntensity: 1.4, flatShading: true }), 216);
  const transform = new THREE.Object3D();
  for (let index = 0; index < crystals.count; index++) {
    const cluster = Math.floor(index / 6);
    const side = cluster % 2 ? -1 : 1;
    const size = 1 + random() * 3.7;
    transform.position.set(side * (11.8 + random() * 1.5), size * 0.48, -3 - cluster * (length - 9) / 36 + random() * 3);
    transform.rotation.set(random() - 0.5, random() * TAU, side * random() * 0.49);
    transform.scale.set(0.32 + random() * 0.47, size, 0.6);
    transform.updateMatrix();
    crystals.setMatrixAt(index, transform.matrix);
  }
  crystals.layers.enable(PROP_LAYER);
  cave.add(crystals);
}

function caldera(group, config, granite, random) {
  const { x: east, z: north, radius, height } = config.volcano;
  const cone = new THREE.Group();
  cone.position.set(east, 0, north);
  group.add(cone);
  const rock = new THREE.MeshStandardMaterial({ map: granite, vertexColors: true,
    roughness: 0.85, side: THREE.DoubleSide, emissive: 0x180803 });
  const slope = (rise, angle) => {
    const crest = 1.3 * Math.sin(angle * 7) + Math.cos(angle * 4);
    const width = 11 + (radius - 11) * Math.pow(1 - rise, 1.26)
      + (0.6 + 2.5 * (1 - rise)) * Math.sin(angle * 12 + rise * 4);
    return new THREE.Vector3(Math.cos(angle) * width, -3 + rise * (height + crest), Math.sin(angle) * width);
  };
  surface(cone, 'strait_caldera', rock, 46, 128, (rise, turn) => {
    const angle = turn * TAU;
    const pos = slope(rise, angle);
    pos.y += Math.sin(24 * angle + rise * 13) * Math.sin(rise * Math.PI);
    return { position: pos.toArray(), color: [0.55 + rise ** 5 * 2, 0.37, 0.32], uv: [turn * 18, rise * 7] };
  });
  const lava = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(11, 1.6, 10, 80),
    new THREE.MeshBasicMaterial({ color: 0xff6916, toneMapped: false }));
  rim.position.y = height - 3;
  rim.rotation.x = Math.PI / 2;
  rim.layers.enable(PROP_LAYER);
  cone.add(rim);
  for (let stream = 0; stream < 12; stream++) {
    const start = TAU * (stream + random() * 0.45) / 12;
    const width = 0.6 + random() * 1.65;
    const ribbon = surface(cone, 'strait_melt', lava, 68, 6, (rise, across) => {
      const angle = start + 0.12 * Math.sin(rise * 9 + stream) + Math.sin(rise * 23) * 0.04;
      const pos = slope(rise, angle + width * (across - 0.5) / (radius * (1 - rise) + 11));
      pos.x *= 1.035;
      pos.z *= 1.035;
      pos.y += 0.73;
      const hot = Math.sin(across * Math.PI);
      return { position: pos.toArray(), color: [1.2, 0.02 + hot ** 3 * 0.53, hot * 0.016], uv: [across, rise] };
    });
    ribbon.castShadow = false;
  }
  const cloud = document.createElement('canvas');
  cloud.width = cloud.height = 128;
  const ctx = cloud.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, '#ffffff');
  gradient.addColorStop(0.6, '#ffffff7a');
  gradient.addColorStop(1, '#ffffff00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const puff = new THREE.CanvasTexture(cloud);
  const plume = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: puff, transparent: true, depthWrite: false, side: THREE.DoubleSide }), 52);
  plume.boundingSphere = new THREE.Sphere(new THREE.Vector3(25, height + 45, 0), 112);
  cone.add(plume);
  const transform = new THREE.Object3D();
  const heat = new THREE.Color();
  return {
    puff,
    update(time) {
      lava.color.setRGB(1, 0.86 + 0.14 * Math.sin(time * 5), 1);
      for (let index = 0; index < plume.count; index++) {
        const age = (index / plume.count + time * 0.065) % 1;
        const size = 10 + age * 42;
        const phase = index * 73.2;
        transform.position.set(age * age * 54 + Math.cos(phase) * size * 0.28, height - 4 + age * 93,
          Math.sin(phase) * size * 0.29);
        transform.rotation.set(0, phase, time * 0.16 + phase);
        transform.scale.setScalar(size * Math.min(1, (1 - age) * 5));
        transform.updateMatrix();
        plume.setMatrixAt(index, transform.matrix);
        plume.setColorAt(index, heat.setRGB(0.055 + 1.5 * Math.exp(-age * 15), 0.052 + 0.16 * Math.exp(-age * 20), 0.065));
      }
      plume.instanceMatrix.needsUpdate = plume.instanceColor.needsUpdate = true;
    },
  };
}

function aqueduct(track, config, random, textures, batch) {
  const [crest, end] = config.boardwalk;
  const start = crest - 1;
  const deck = track.group.getObjectByName('strait_deck');
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  const depth = ctx.createLinearGradient(0, 0, canvas.width, 0);
  depth.addColorStop(0, '#a1ffff');
  depth.addColorStop(0.08, '#168a9d');
  depth.addColorStop(0.5, '#0d607b');
  depth.addColorStop(0.92, '#168a9d');
  depth.addColorStop(1, '#a1ffff');
  ctx.fillStyle = depth;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let streak = 0; streak < 3200; streak++) {
    const side = random() < 0.5 ? -1 : 1;
    const across = 256 + side * (1 - random() ** 3) * 256;
    const along = random() * 1024;
    ctx.strokeStyle = 'rgba(209,255,255,' + random() * 0.37 + ')';
    ctx.lineWidth = random() * 2.3;
    ctx.beginPath();
    for (let step = 0; step < 18; step++) {
      ctx.lineTo(across + Math.sin(step * 0.35) * 2.1 + random(), along + step * 2.5);
    }
    ctx.stroke();
  }
  const flow = new THREE.CanvasTexture(canvas);
  flow.colorSpace = THREE.SRGBColorSpace;
  flow.wrapT = THREE.RepeatWrapping;
  flow.repeat.set(2.4 / 17.8, 2.4 / 26);
  flow.anisotropy = 4;
  textures.push(flow);
  deck.material.map = flow;
  deck.material.roughness = 0.29;
  deck.material.metalness = 0.16;
  deck.material.emissiveMap = flow;
  deck.material.emissive.setHex(0x578d9a);
  for (let gate = start; gate < end; gate++) {
    const [east, north] = track.gates[gate];
    const [nextEast, nextNorth] = track.gates[gate + 1];
    const length = nextEast - east;
    const elevation = track.gateY[gate];
    const delta = track.gateY[gate + 1] - elevation;
    for (const side of [-1, 1]) {
      const edge = north + side * 8.66;
      const point = (progress, height) => new THREE.Vector3(east + progress * length,
        elevation + height + progress * delta, edge + progress * (nextNorth - north));
      batch.beam(point(0, 0), point(1, 0), 0.84, 0x293f50);
      batch.beam(point(0, 0.69), point(1, 0.69), 0.15, 0x4affff, true);
      for (let post = 0; post < 12; post++) {
        batch.box(point(post / 12, 0.51), 0.44, 1.32, 0.48, 0x587583);
        batch.box(point(post / 12, 1.19), 0.48, 0.17, 0.51, 0xffc463, true);
      }
    }
  }
  return time => { flow.offset.y = -(time * 0.46) % 1; };
}

export function buildStraitLandmarks(group, track, config, granite, random, textures, batch) {
  seaCave(group, track, config, granite, random);
  const animateFlow = aqueduct(track, config, random, textures, batch);
  const volcano = caldera(group, config, granite, random);
  textures.push(volcano.puff);
  volcano.update(0);
  return time => {
    volcano.update(time);
    animateFlow(time);
  };
}
