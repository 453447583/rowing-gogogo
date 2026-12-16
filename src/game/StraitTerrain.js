import * as THREE from 'three';
import { PROP_LAYER } from './PropReflection.js';

const { lerp, clamp, smoothstep } = THREE.MathUtils;

function hash(east, north) {
  let bits = Math.imul(east, 374761393) + Math.imul(north, 668265263);
  bits = Math.imul(bits ^ (bits >>> 13), 1274126177);
  return ((bits ^ (bits >>> 16)) >>> 0) / 4294967296;
}

function noise(east, north, scale) {
  const col = Math.floor(east / scale);
  const row = Math.floor(north / scale);
  const across = smoothstep(east / scale - col, 0, 1);
  const along = smoothstep(north / scale - row, 0, 1);
  return lerp(
    lerp(hash(col, row), hash(col + 1, row), across),
    lerp(hash(col, row + 1), hash(col + 1, row + 1), across), along,
  );
}

function shoreline(track) {
  const segments = [];
  const addRoute = (points, width) => {
    for (let index = 1; index < points.length; index++) {
      const [east, north] = points[index - 1];
      const dx = points[index][0] - east;
      const dz = points[index][1] - north;
      segments.push({ east, north, dx, dz, inv: 1 / (dx * dx + dz * dz || 1), width });
    }
  };
  addRoute([...track.gates, track.gates[0]], track.gateWidth + 4);
  for (const route of track.shortcuts) addRoute(route.points, route.width + 5);
  const podium = track.map.podium;
  return (east, north) => {
    let gap = Math.hypot(east - podium.x, north - podium.z) - 35;
    for (const seg of segments) {
      const dx = east - seg.east, dz = north - seg.north;
      const ratio = clamp((dx * seg.dx + dz * seg.dz) * seg.inv, 0, 1);
      const rx = dx - ratio * seg.dx, rz = dz - ratio * seg.dz;
      gap = Math.min(gap, Math.sqrt(rx * rx + rz * rz) - seg.width);
    }
    return gap;
  };
}

function heightAt(east, north, gap) {
  if (gap <= 0) return -4;
  const inland = Math.max(-east - 465, east - 405, north - 213, -north - 788);
  const peaks = smoothstep(inland, 80, 325);
  const valley = smoothstep(-north, 175, 330) * (1 - smoothstep(-north, 500, 665))
    * (1 - smoothstep(east, 240, 320));
  const northBay = smoothstep(-north, 535, 650);
  const openSea = Math.max(northBay, smoothstep(east, 280, 380), smoothstep(north, 60, 140));
  const rock = noise(east, north, 41);
  const detail = noise(east, north, 11);
  const ridge = 1 - Math.abs(noise(east + rock * 18, north, 145) * 2 - 1);
  const shore = gap - (1 - valley) * (4 + rock * 14 + openSea * (42 + 35 * rock)) - detail * 3;
  const crag = noise(east, north, 5);
  const terrace = 1 - smoothstep(Math.abs(shore - 6 - rock * 6), 0, 5);
  const bank = Math.min(shore * (0.66 + valley * (0.48 + rock)) - terrace * 4,
    5 + valley * (9 + 18 * rock) + Math.max(inland, 0) * 0.16);
  const relief = (bank + crag * 3.5) * (0.39 + rock * 0.66 + detail * 0.68);
  const summit = peaks * (23 + 83 * ridge + 42 * rock + detail * 13 + crag * 5);
  const harbor = smoothstep(north, -110, 0) * (1 - smoothstep(north, 100, 180))
    * (1 - smoothstep(Math.abs(east), 160, 285));
  return Math.max(-4, Math.min(gap * 2.8, relief + summit) - 3.4 - harbor * 11);
}

function axis(start, end) {
  const list = [];
  for (let offset = 560; offset > 0; offset -= 8) list.push(start - offset);
  for (let point = start; point <= end; point += 3) list.push(point);
  for (let offset = 8; offset <= 560; offset += 8) list.push(end + offset);
  return list;
}

function rockMaterial(texture) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = shader => {
    shader.uniforms.uGranite = { value: texture };
    shader.vertexShader = 'varying vec3 vRockPos, vRockNormal;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n vRockPos = position; vRockNormal = normal;',
    );
    shader.fragmentShader = 'uniform sampler2D uGranite; varying vec3 vRockPos, vRockNormal;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec3 blend = pow(abs(vRockNormal), vec3(5.0));
        blend /= max(0.001, dot(blend, vec3(1.0)));
        vec3 coord = vRockPos * vec3(.087, .12, .087);
        vec3 grain = texture2D(uGranite,coord.zy).rgb * blend.x
                   + texture2D(uGranite,coord.xz).rgb * blend.y
                   + texture2D(uGranite,coord.xy).rgb * blend.z;
        float stone = dot(grain,vec3(.30,.60,.10));
        float snow = smoothstep(87.,130.,vRockPos.y + 54.*vRockNormal.y + stone*44.);
        diffuseColor.rgb *= .32 + 4.8*stone;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.87,.91,.98)*(.69+stone), snow);
      `);
  };
  return material;
}

function firTexture(random) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#3a3027';
  ctx.fillRect(124, 32, 8, 480);
  for (let tier = 88; tier >= 0; tier--) {
    const depth = tier / 90;
    const base = 8 + depth * 411;
    const reach = (0.07 + Math.pow(depth, 0.77) * 0.93) * (48 + random() * 78);
    for (const sign of [-1, 1]) {
      const shade = 20 + random() * 34 + (sign > 0 ? 13 : 0);
      ctx.strokeStyle = 'rgb(' + shade + ',' + (shade * 1.46) + ',' + (shade * 1.26) + ')';
      const length = reach * (0.26 + random() * 0.74);
      const slope = random() * 0.36 + 0.28;
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let step = 0; step < length; step += 2.4) {
        const east = 128 + sign * step;
        const down = base + step * slope;
        ctx.moveTo(east, down + 5);
        ctx.lineTo(east + sign * (random() * 12), down - 4 - random() * (20 - step / length * 14));
      }
      ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildForest(group, slots, texture) {
  const material = new THREE.MeshLambertMaterial({
    map: texture, alphaTest: 0.48, side: THREE.DoubleSide, emissive: 0x091514,
  });
  const plane = new THREE.PlaneGeometry(0.68, 1).translate(0, 0.45, 0);
  const transform = new THREE.Object3D();
  const tint = new THREE.Color();
  for (const [zone, list] of slots) {
    const trees = new THREE.InstancedMesh(plane, material, list.length * 2);
    trees.name = 'strait_fir_' + zone;
    trees.castShadow = trees.receiveShadow = true;
    trees.layers.enable(PROP_LAYER);
    list.forEach((tree, index) => {
      transform.position.set(tree.east, tree.height, tree.north);
      transform.scale.setScalar(tree.size);
      for (let side = 0; side < 2; side++) {
        transform.rotation.y = tree.turn + side * Math.PI / 2;
        transform.updateMatrix();
        trees.setMatrixAt(index * 2 + side, transform.matrix);
        trees.setColorAt(index * 2 + side, tint.setScalar(tree.tone));
      }
    });
    group.add(trees);
  }
}

export function buildStraitTerrain(track, group, random, textures) {
  const distance = shoreline(track);
  const columns = axis(-537, 465);
  const rows = axis(-846, 279);
  const positions = [], colors = [], faces = [], reefs = [];
  const tiles = new Map();
  const slots = new Map();
  const base = new THREE.Color(0x747c83);
  const moss = new THREE.Color(0x586442);
  const tint = new THREE.Color();
  const maskSize = 512;
  const mask = new Uint8Array(maskSize * maskSize);
  const stride = columns.length;
  for (const north of rows) {
    for (const east of columns) {
      const gap = distance(east, north);
      const height = heightAt(east, north, gap);
      const index = positions.length / 3;
      positions.push(east, height, north);
      if (index >= stride && index % stride) {
        const left = index - 1, above = index - stride;
        if (Math.max(height, positions[left * 3 + 1], positions[above * 3 + 1], positions[(above - 1) * 3 + 1]) > -2) {
          faces.push(above - 1, left, above, above, left, index);
          const tile = east > -537 && east <= 465 && north > -846 && north <= 279
            ? Math.floor(north / 180) * 10 + Math.floor(east / 180) : 'far';
          if (!tiles.has(tile)) tiles.set(tile, []);
          tiles.get(tile).push(above - 1, left, above, above, left, index);
        }
      }
      const grove = noise(east, north, 23);
      const ledge = index > stride && index % stride && Math.abs(positions[(index - 1) * 3 + 1] - height) < 2.6
        && Math.abs(positions[(index - stride) * 3 + 1] - height) < 2.6;
      tint.copy(base);
      if (height < 55 && ledge) tint.lerp(moss, smoothstep(grove, 0.24, 0.75));
      tint.multiplyScalar((0.44 + smoothstep(height, 0, 6) * 0.52) * (0.56 + noise(east, north, 6) * 0.65));
      colors.push(tint.r, tint.g, tint.b);
      if (height > -1.9 && height < 2.8 && gap > 3.8 && gap < 42 && random() < 0.26) {
        reefs.push({ east, north, height });
      }
      if (height > 1.4 && height < 54 && gap > 5 && ledge && grove > 0.19 &&
          gap < 85 && random() < grove * 0.48) {
        const zone = Math.floor(north / 180) * 10 + Math.floor(east / 180);
        if (!slots.has(zone)) slots.set(zone, []);
        slots.get(zone).push({ east, north, height, size: 3 + random() * 12, turn: random() * Math.PI, tone: 0.65 + random() });
      }
      if (east >= -537 && east <= 465 && north >= -846 && north <= 279) {
        const offset = (north + 1050) / 3 * maskSize + (east + 768) / 3;
        mask[offset] = Math.round(215 * (1 - smoothstep(-height + Math.max(0, -gap), 0, 12)));
      }
    }
  }
  const granite = new THREE.TextureLoader().load('/textures/rock/rock_face_diff_1k.jpg');
  granite.wrapS = granite.wrapT = THREE.RepeatWrapping;
  granite.colorSpace = THREE.SRGBColorSpace;
  granite.anisotropy = 4;
  const firs = firTexture(random);
  textures.push(granite, firs);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  const material = rockMaterial(granite);
  for (const [zone, indices] of tiles) {
    const tile = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) tile.setAttribute(name, attribute);
    tile.setIndex(indices);
    const terrain = new THREE.Mesh(tile, material);
    terrain.name = 'strait_fjord_' + zone;
    if (zone !== 'far') {
      const row = Math.round(zone / 10), col = zone - row * 10;
      const bounds = new THREE.Box3(new THREE.Vector3(col * 180 - 3, -5, row * 180 - 3),
        new THREE.Vector3((col + 1) * 180, 90, (row + 1) * 180));
      tile.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
      terrain.castShadow = terrain.receiveShadow = true;
      terrain.layers.enable(PROP_LAYER);
    }
    group.add(terrain);
  }
  const stones = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshLambertMaterial({ map: granite, flatShading: true }), reefs.length);
  const transform = new THREE.Object3D();
  stones.name = 'strait_reefs';
  stones.castShadow = stones.receiveShadow = true;
  stones.layers.enable(PROP_LAYER);
  reefs.forEach(({ east, north, height }, index) => {
    const size = 0.7 + random() * 2.7;
    transform.position.set(east, height - 0.5, north);
    transform.rotation.set(random(), random() * Math.PI, random() * 0.5);
    transform.scale.set(size, size * (0.43 + random() * 0.42), size * 0.78);
    transform.updateMatrix();
    stones.setMatrixAt(index, transform.matrix);
    stones.setColorAt(index, tint.setScalar(0.38 + random() * 0.6));
  });
  group.add(stones);
  buildForest(group, slots, firs);
  const uniforms = track.opts.water?.uniforms;
  if (uniforms?.uShoreShadow) {
    const texture = new THREE.DataTexture(mask, maskSize, maskSize, THREE.RedFormat);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    uniforms.uShoreShadow.value.dispose();
    uniforms.uShoreShadow.value = texture;
    uniforms.uShoreArea.value.set(-768, -1050, 1 / 1536, 0);
    textures.push(texture);
  }
  return { granite, distance };
}
