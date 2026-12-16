import { mkdir, writeFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SKY_TOWER } from '../src/data/skyTowerRun.js';

// GLTFExporter uses FileReader in both browsers and Node.
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((result) => {
      this.result = result;
      this.onloadend?.();
    });
  }
};

const palette = {
  lacquer: 0xb73544, edge: 0xf4dfb6, cedar: 0x633f3b, amberWood: 0xb47c59,
  slat: 0xd7aa7b, stone: 0x738a98, shadow: 0x425369, copper: 0xdaa354,
  fabric: 0xf8e8d2, pink: 0xf689ac, rose: 0xd96491, blush: 0xffc2cc, light: 0xffdfdd,
};
const materials = Object.fromEntries(Object.entries(palette).map(([name, color]) => [
  name, new THREE.MeshStandardMaterial({ name, color, roughness: name === 'lacquer' ? .53 : .86, flatShading: true }),
]));
const group = (name) => Object.assign(new THREE.Group(), { name });

function mesh(parent, material, geometry, x, y, z) {
  const obj = new THREE.Mesh(geometry, materials[material]);
  obj.position.set(x, y, z);
  parent.add(obj);
  return obj;
}

function box(parent, mat, x, y, z, w, h, d) {
  return mesh(parent, mat, new THREE.BoxGeometry(w, h, d), x, y, z);
}

function beam(parent, mat, a, b, radius, sides = 8) {
  const start = new THREE.Vector3(...a);
  const end = new THREE.Vector3(...b);
  const delta = end.clone().sub(start);
  const mid = start.addScaledVector(delta, .5);
  const obj = mesh(parent, mat, new THREE.CylinderGeometry(radius, radius, delta.length(), sides), ...mid);
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  return obj;
}

function baked(source) {
  source.updateMatrixWorld(true);
  const groups = new Map();
  for (const obj of source.children) {
    const data = (obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone()).applyMatrix4(obj.matrix);
    if (!groups.has(obj.material)) groups.set(obj.material, []);
    groups.get(obj.material).push(data);
    obj.geometry.dispose();
  }
  const result = group(source.name);
  for (const [material, data] of groups) {
    const merged = mergeGeometries(data);
    data.forEach((geometry) => geometry.dispose());
    result.add(new THREE.Mesh(merged, material));
  }
  return result;
}

function flower(parent, x, y, z, size) {
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * .4;
    const petal = mesh(parent, 'blush', new THREE.SphereGeometry(size, 6, 4), x + Math.cos(a) * size, y + Math.sin(a) * size, z);
    petal.scale.set(1, .72, .24);
    petal.rotation.z = a;
  }
  mesh(parent, 'copper', new THREE.SphereGeometry(size * .47, 7, 4), x, y, z + .08);
}

function buildGoal() {
  const goal = group('sakura_goal');
  const { GOAL_H: h, GOAL_W: w, POST_R: r } = SKY_TOWER.FOOTBALL;
  // X 成为门后方向，入口位于 X=0，物理门柱沿 Z 摆放。
  for (const z of [-w / 2, w / 2]) {
    beam(goal, 'lacquer', [0, 0, z], [0, h, z], r, 12);
    for (const y of [.23, 1.05, h - .24]) {
      mesh(goal, 'edge', new THREE.CylinderGeometry(r + .035, r + .035, .16, 12), 0, y, z);
    }
    beam(goal, 'cedar', [0, .04, z], [3.4, .04, z], .13);
    beam(goal, 'cedar', [0, h, z], [3.4, h - .8, z], .12);
    beam(goal, 'cedar', [3.4, .04, z], [3.4, h - .8, z], .12);
    for (let row = 1; row < 7; row++) {
      beam(goal, 'fabric', [0, h * row / 7, z], [3.4, (h - .8) * row / 7, z], .021, 5);
    }
    for (let col = 1; col <= 4; col++) {
      const x = 3.4 * col / 5;
      beam(goal, 'fabric', [x, 0, z], [x, h - x / 3.4 * .8, z], .021, 5);
    }
  }
  beam(goal, 'lacquer', [0, h, -w / 2], [0, h, w / 2], r, 12);
  for (let i = 0; i < 11; i++) {
    const z = -w / 2 + w * i / 10;
    beam(goal, 'fabric', [3.4, 0, z], [3.4, h - .8, z], .026, 5);
    beam(goal, 'fabric', [0, h, z], [3.4, h - .8, z], .021, 5);
  }
  for (let i = 0; i < 8; i++) {
    const y = (h - .8) * i / 7;
    beam(goal, 'fabric', [3.4, y, -w / 2], [3.4, y, w / 2], .026, 5);
  }
  box(goal, 'edge', .1, h + .14, 0, .87, .21, w + .42);
  return baked(goal);
}

function buildStands() {
  const stand = group('stone_stand');
  for (let i = 0; i < 3; i++) {
    const x = i * 1.6;
    const h = 1.0 + i * .65;
    box(stand, 'stone', x, h / 2, 0, 1.65, h, 17.6);
    box(stand, 'shadow', x, h - .2, 0, 1.69, .14, 17.68);
    for (let z = -7.6; z < 8; z += 1.12) box(stand, 'slat', x, h + .12, z, 1.38, .20, .92);
  }
  for (const z of [-8, 8]) {
    box(stand, 'cedar', 3.84, 3.95, z, .45, 7.9, .45);
    box(stand, 'stone', 3.84, .45, z, .92, .9, .92);
    box(stand, 'copper', 3.84, 7.6, z, .51, .27, .51);
  }
  const ridge = beam(stand, 'cedar', [3.84, 7.45, -8.7], [3.84, 7.45, 8.7], .28);
  ridge.scale.x = 1.2;
  for (const sign of [-1, 1]) {
    const roof = box(stand, 'lacquer', 3.84 + sign * .9, 7.31, 0, 2.0, .15, 17.3);
    roof.rotation.z = -sign * .19;
    for (let z = -8.4; z <= 8.4; z += .6) {
      beam(stand, 'edge', [3.84, 7.43, z], [3.84 + sign * 1.89, 7.08, z], .042, 5);
    }
  }
  return baked(stand);
}

function buildBanner() {
  const flag = group('festival_banner');
  box(flag, 'cedar', 0, 2.5, 0, .2, 5, .2);
  mesh(flag, 'copper', new THREE.SphereGeometry(.17, 8, 5), 0, 5.08, 0);
  beam(flag, 'cedar', [-.17, 4.7, 0], [1.73, 4.7, 0], .065);
  const profile = new THREE.Shape();
  profile.moveTo(.13, 4.67);
  profile.lineTo(1.63, 4.67);
  profile.lineTo(1.63, 2.24);
  profile.lineTo(.88, 2.6);
  profile.lineTo(.13, 2.24);
  profile.closePath();
  const cloth = mesh(flag, 'lacquer', new THREE.ExtrudeGeometry(profile, { depth: .055, bevelEnabled: false }), 0, 0, 0);
  const pos = cloth.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setZ(i, pos.getZ(i) + Math.sin((pos.getX(i) - .13) * 2.1) * (4.72 - pos.getY(i)) * .13);
  }
  cloth.geometry.computeVertexNormals();
  flower(flag, .88, 3.68, .25, .23);
  for (const x of [.25, 1.5]) box(flag, 'edge', x, 4.59, .08, .08, .16, .10);
  return baked(flag);
}

function buildTree() {
  const tree = group('sakura_tree');
  mesh(tree, 'stone', new THREE.CylinderGeometry(1.6, 1.42, .62, 9), 0, .28, 0);
  mesh(tree, 'shadow', new THREE.CylinderGeometry(1.48, 1.48, .14, 9), 0, .61, 0);
  beam(tree, 'cedar', [0, .59, 0], [-.23, 3.05, .09], .26, 7);
  beam(tree, 'amberWood', [-.23, 2.35, .09], [.26, 4.55, .28], .17, 7);
  const colors = ['rose', 'pink', 'blush', 'light'];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.39996;
    const radius = 1.45 + .62 * Math.sin(i * 2.1);
    const x = radius * Math.cos(a);
    const z = radius * Math.sin(a);
    const y = 4.35 + .9 * Math.sin(i * 1.35);
    beam(tree, 'cedar', [-.18, 2.85, 0], [x, y + .24, z], .11, 6);
    for (let j = 0; j < 6; j++) {
      const phase = a + j * 2.2;
      const crown = mesh(tree, colors[(j + i) % colors.length], new THREE.IcosahedronGeometry(.70 + .29 * Math.sin((i + 1) * (j + 3)), 1),
        x + .59 * Math.cos(phase), y + .22 * j, z + .61 * Math.sin(phase));
      crown.scale.set(1.22, .76, 1.12);
    }
  }
  return baked(tree);
}

function buildWindmill() {
  const wind = group('sakura_windmill');
  const base = group('windmill_base');
  const rotor = group('windmill_rotor');
  const reach = SKY_TOWER.BRIDGE.TRACK_R + SKY_TOWER.BRIDGE.TRACK_W / 2 + .6;
  mesh(base, 'stone', new THREE.CylinderGeometry(2.2, 2.55, .66, 12), 0, .02, 0);
  mesh(base, 'cedar', new THREE.CylinderGeometry(1.30, 1.85, 3.0, 8), 0, 1.62, 0);
  mesh(base, 'edge', new THREE.CylinderGeometry(1.66, 1.66, .22, 8), 0, 3.18, 0);
  mesh(base, 'lacquer', new THREE.ConeGeometry(2.06, 1.28, 8), 0, 3.86, 0);
  mesh(base, 'copper', new THREE.SphereGeometry(.24, 10, 5), 0, 4.60, 0);
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    const blade = group('blade');
    beam(blade, 'cedar', [.65, .71, 0], [reach, .71, 0], .13);
    for (const z of [-.54, .54]) {
      beam(blade, 'amberWood', [3.9, .73, z * .68], [reach - .09, .73, z], .067);
    }
    for (let j = 0; j < 13; j++) {
      const x = 4.2 + j * (reach - 4.42) / 12;
      const width = .77 + .30 * j / 12;
      box(blade, j > 8 ? 'lacquer' : (j % 3 ? 'fabric' : 'slat'), x, .70, 0, (reach - 4.2) / 12 + .04, .11, width);
      box(blade, 'cedar', x, .75, 0, .059, .17, width + .13);
    }
    for (const z of [-.48, .48]) {
      mesh(blade, 'copper', new THREE.SphereGeometry(.11, 7, 5), reach - .16, .80, z);
    }
    const transformed = new THREE.Matrix4().makeRotationY(-angle);
    for (const obj of [...blade.children]) {
      obj.applyMatrix4(transformed);
      rotor.add(obj);
    }
  }
  wind.add(baked(base), baked(rotor));
  return wind;
}

function buildShrineGate() {
  const gate = group('sakura_shrine_gate');
  for (const x of [-4.25, 4.25]) {
    mesh(gate, 'stone', new THREE.CylinderGeometry(.72, .85, .48, 10), x, .24, 0);
    mesh(gate, 'lacquer', new THREE.CylinderGeometry(.47, .57, 7.75, 12), x, 4.06, 0);
    for (const y of [.63, 6.1, 7.42]) {
      mesh(gate, 'edge', new THREE.CylinderGeometry(.55, .55, .19, 12), x, y, 0);
    }
  }
  box(gate, 'lacquer', 0, 5.98, 0, 10.35, .46, .74);
  box(gate, 'cedar', 0, 7.91, 0, 9.8, .65, 1.06);
  box(gate, 'edge', 0, 8.28, 0, 10.3, .18, 1.17);
  for (const side of [-1, 1]) {
    const tip = box(gate, 'cedar', side * 5.33, 8.13, 0, 1.4, .53, 1.05);
    tip.rotation.z = side * .25;
    const trim = box(gate, 'edge', side * 5.62, 8.47, 0, 1.35, .16, 1.15);
    trim.rotation.z = side * .25;
    flower(gate, 0, 6.99, side * .41, .29);
  }
  box(gate, 'lacquer', 0, 6.97, 0, 1.16, 1.45, .64);
  return baked(gate);
}

function buildLantern() {
  const lantern = group('sakura_lantern');
  box(lantern, 'stone', 0, .22, 0, 1.17, .44, 1.17);
  box(lantern, 'cedar', 0, 1.91, 0, .48, 3.0, .48);
  mesh(lantern, 'fabric', new THREE.SphereGeometry(.6, 12, 8), 0, 3.99, 0).scale.set(1, 1.32, 1);
  for (const y of [3.5, 3.74, 4, 4.26, 4.5]) {
    const radius = .625 * Math.sqrt(1 - ((y - 4) / .8) ** 2);
    const rim = mesh(lantern, 'copper', new THREE.TorusGeometry(radius, .021, 5, 12), 0, y, 0);
    rim.rotation.x = Math.PI / 2;
  }
  box(lantern, 'lacquer', 0, 3.26, 0, .92, .15, .92);
  mesh(lantern, 'cedar', new THREE.ConeGeometry(1.03, .63, 4), 0, 4.91, 0).rotation.y = Math.PI / 4;
  mesh(lantern, 'copper', new THREE.SphereGeometry(.13, 8, 5), 0, 5.28, 0);
  return baked(lantern);
}

function buildShrineScreen() {
  const screen = group('sakura_shrine_screen');
  for (const x of [-1.18, 1.18]) {
    box(screen, 'stone', x, .18, 0, .42, .36, .54);
    box(screen, 'cedar', x, 1.62, 0, .27, 3.0, .28);
  }
  box(screen, 'lacquer', 0, 2.83, 0, 2.7, .24, .31);
  box(screen, 'cedar', 0, .49, 0, 2.36, .22, .25);
  for (const x of [-.73, 0, .73]) {
    box(screen, 'fabric', x, 1.64, 0, .64, 2.18, .13);
    flower(screen, x, 1.94, .08, .12);
  }
  return baked(screen);
}

function buildTowerLandmark(name, kind) {
  const model = group(name);
  if (kind === 'shop' || kind === 'watchtower') {
    const tall = kind === 'watchtower';
    const floor = tall ? 3.1 : .42;
    const roofY = floor + 3.3;
    box(model, 'stone', 0, .13, 0, 5, .26, 3.7);
    for (const x of [-2.1, 2.1]) {
      for (const z of [-1.45, 1.45]) box(model, 'cedar', x, (roofY - .15) / 2, z, .32, roofY - .15, .32);
    }
    box(model, 'slat', 0, floor, 0, 4.75, .22, 3.3);
    for (const side of [-1, 1]) {
      const roof = box(model, tall ? 'shadow' : 'lacquer', 0, roofY - .21, side * .99, 5.66, .23, 2.17);
      roof.rotation.x = side * .25;
      beam(model, 'edge', [-2.82, roofY - .48, side * 1.96], [2.82, roofY - .48, side * 1.96], .09);
    }
    for (const x of [-1.55, 0, 1.55]) {
      box(model, tall ? 'amberWood' : 'fabric', x, roofY - .96, 1.5, 1.43, .92, .12);
      if (!tall) flower(model, x, roofY - .94, 1.58, .19);
    }
    if (!tall) for (const x of [-1.2, 0, 1.2]) {
      mesh(model, 'fabric', new THREE.SphereGeometry(.4, 9, 6), x, 1.21, 1.18).scale.set(1, .7, 1);
    }
    if (tall) {
      for (const side of [-1, 1]) {
        beam(model, 'amberWood', [-2.05, .28, side * 1.42], [2.05, 3.1, side * 1.42], .16);
      }
      box(model, 'lacquer', 0, floor + .55, 1.47, 4.4, .79, .15);
    }
  } else if (kind === 'drum') {
    const body = mesh(model, 'lacquer', new THREE.CylinderGeometry(1.42, 1.42, .92, 16), 0, 2.21, 0);
    body.rotation.x = Math.PI / 2;
    for (const side of [-1, 1]) {
      const skin = mesh(model, 'fabric', new THREE.CylinderGeometry(1.34, 1.34, .08, 16), 0, 2.21, side * .49);
      skin.rotation.x = Math.PI / 2;
      for (let pin = 0; pin < 12; pin++) {
        const a = pin * Math.PI / 6;
        mesh(model, 'copper', new THREE.SphereGeometry(.076, 5, 4), Math.cos(a) * 1.27, 2.21 + Math.sin(a) * 1.27, side * .54);
      }
    }
    flower(model, 0, 2.23, .57, .27);
    for (const x of [-1.03, 1.03]) beam(model, 'cedar', [x, .22, .7], [x * .7, 1.16, 0], .16);
    box(model, 'stone', 0, .14, 0, 3.2, .28, 2.1);
  } else if (kind === 'stone') {
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 1.62;
      const height = i === 1 ? 3.65 : 2.4;
      mesh(model, 'stone', new THREE.CylinderGeometry(.69, .93, height, 6), x, height / 2, 0);
      box(model, 'copper', x, height * .72, .72, .19, height * .33, .12).rotation.z = -.24;
      box(model, 'edge', x, height * .51, .65, 1.42, .12, .18);
    }
  } else if (kind === 'windsock') {
    box(model, 'stone', 0, .23, 0, 1.52, .46, 1.52);
    box(model, 'cedar', 0, 2.87, 0, .24, 5.65, .24);
    beam(model, 'cedar', [-.3, 5.28, 0], [4.2, 5.28, 0], .07);
    for (const [i, color] of ['lacquer', 'fabric', 'amberWood'].entries()) {
      const ribbon = box(model, color, 1.2 + i * .83, 4.86 - i * .14, .04, 1.54, .49 - i * .07, .12);
      ribbon.rotation.z = -.16;
    }
    flower(model, .8, 4.93, .12, .11);
  } else if (kind === 'targets') {
    for (const x of [-1.57, 1.57]) {
      box(model, 'cedar', x, 1.1, 0, .19, 2.2, .19);
      const outer = mesh(model, 'lacquer', new THREE.CylinderGeometry(.77, .77, .13, 10), x, 2.7, 0);
      outer.rotation.x = Math.PI / 2;
      const center = mesh(model, 'fabric', new THREE.CylinderGeometry(.51, .51, .12, 10), x, 2.7, .09);
      center.rotation.x = Math.PI / 2;
      flower(model, x, 2.7, .18, .19);
    }
    box(model, 'stone', 0, .19, 0, 4.3, .38, 1.6);
  }
  return baked(model);
}

const dir = new URL('../public/models/props/', import.meta.url);
await mkdir(dir, { recursive: true });
const festival = group('sakura_festival');
festival.add(buildStands(), buildBanner(), buildTree());
const shrine = group('sakura_shrine');
shrine.add(buildShrineGate(), buildLantern(), buildShrineScreen());
const landmarks = group('sakura_tower_landmarks');
for (const [name, kind] of [
  ['bun_shop', 'shop'], ['storm_stones', 'stone'], ['thunder_drum', 'drum'],
  ['defense_watchtower', 'watchtower'], ['windsock', 'windsock'], ['archery_targets', 'targets'],
]) landmarks.add(buildTowerLandmark(name, kind));
const exporter = new GLTFExporter();
for (const [file, model] of [
  ['skytower_sakura_goal.glb', buildGoal()],
  ['skytower_sakura_festival.glb', festival],
  ['skytower_sakura_windmill.glb', buildWindmill()],
  ['skytower_sakura_shrine.glb', shrine],
  ['skytower_sakura_landmarks.glb', landmarks],
]) {
  const data = await exporter.parseAsync(model, { binary: true });
  await writeFile(new URL(file, dir), Buffer.from(data));
  console.log(file, data.byteLength);
}
