import * as THREE from 'three';
import { SKY_TOWER, layerRadius, layerY } from '../data/skyTowerRun.js';

export const TOWER_START_CUE = .66;
export const THUNDER_FLOOR = SKY_TOWER.THUNDER.LAYER;
export const THUNDER_REVEAL_LEFT = 1.42;
export const THUNDER_DRUM_HIT = 1.69;
const smooth = (t) => THREE.MathUtils.smoothstep(t, 0, 1);

// Start and end azimuth, camera distance in platform radii, elevation, focus as a
// fraction of the radius. The shorter arcs leave the middle of each set readable.
const floorShots = [
  [-1.2, -.48, 1.14, 14, .20, 0],
  [.60, 1.30, 1.06, 11, .32, .25],
  [2.85, 2.14, 1.10, 15, -.19, .02],
  [-.78, -.28, 1.12, 14, .12, -.13],
  [.46, .98, 1.25, 17, .31, .35],
  [2.32, 1.69, 1.12, 14, -.27, .22],
  [1.04, 1.62, 1.02, 18, .03, .18],
  [-.65, -.08, 1.14, 12, .23, -.13],
  [1.58, 2.25, 1.15, 14, -.18, .32],
  [1.45, .72, 1.21, 12, .02, 0],
];

export const towerFloorTips = [
  '从球的外侧撞进去，更容易把球送向对方球门',
  '拿到包子就往自家门走，没拿到就用泡泡拦截',
  '炸弹到手就找最近的对手，同一颗炸弹的首传才计分',
  '龙骑士跪地时是输出窗口，留一点冲刺能量',
  '斜纹格即将落雷，先挪到旁边的空白格',
  '精英怪值更多分，组队时可以集火拿协攻',
  '圈内才累计里程，跟着边界移动',
  '星核值 3 分，看到炸弹先松开扳机',
  '扇叶扫来前桥面会亮斜纹，过桥前先看一眼',
  '把皇冠带回自家区站满 3 秒，组队时先把对手赶出圈',
];

export function towerPreviewProgress(left) {
  return THREE.MathUtils.clamp(1 - left / SKY_TOWER.LAYER_CUTSCENE, 0, 1);
}

export function setTowerPreviewCamera(camera, layer, left, target) {
  const [from, to, distance, height, fx, fz] = floorShots[layer];
  const t = smooth(towerPreviewProgress(left));
  const r = layerRadius(layer);
  const y = layerY(layer);
  const a = THREE.MathUtils.lerp(from, to, t);
  const d = r * (distance - .065 * t);
  camera.up.set(0, 1, 0);
  camera.position.set(Math.cos(a) * d, y + height + 2 * t, Math.sin(a) * d);
  if (layer === THUNDER_FLOOR) {
    const reveal = smooth((towerPreviewProgress(left) - .48) / .48);
    target.set(r * THREE.MathUtils.lerp(.82, fx, reveal), y + 1.5,
      r * THREE.MathUtils.lerp(.47, fz, reveal));
  } else {
    target.set(fx * r, y + 1.5, fz * r);
  }
  camera.lookAt(target);
}

// Stage props are scenery only. The practice tile lives beside an unmarked
// tile and is removed before the authoritative storm starts.
export class ThunderFestival {
  constructor(scene, thunder) {
    this.group = new THREE.Group();
    this.group.name = 'thunder-festival-show';
    scene.add(this.group);
    const y = layerY(THUNDER_FLOOR);
    const r = layerRadius(THUNDER_FLOOR);
    const red = new THREE.MeshStandardMaterial({ color: 0xce4d37, roughness: .7 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x653340, roughness: .84 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xffdfac, roughness: .76 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xe9a34c, roughness: .56 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x447881, roughness: .85 });
    const add = (parent, geometry, material, x = 0, h = 0, z = 0) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, h, z);
      parent.add(mesh);
      return mesh;
    };

    // Rounded barrel, rolled hide rims and a painted crest. The shelf sits
    // outside the driveable circle and has no collision geometry.
    const stage = new THREE.Group();
    const angle = .46;
    stage.position.set(Math.cos(angle) * (r + 4.6), y + .13, Math.sin(angle) * (r + 4.6));
    stage.rotation.y = -Math.PI / 2 - angle;
    this.group.add(stage);
    add(stage, new THREE.CylinderGeometry(4.5, 2.7, 1.9, 24), blue, 0, -.95);
    add(stage, new THREE.CylinderGeometry(4.25, 4.5, .32, 32), wood, 0, -.08);
    for (const x of [-1.28, 1.28]) {
      const leg = add(stage, new THREE.CapsuleGeometry(.21, 1.70, 4, 12), wood, x, 1.03, .04);
      leg.rotation.z = x * -.29;
    }
    const drum = new THREE.Group();
    drum.position.y = 2.68;
    stage.add(drum);
    this.drum = drum;
    const contour = [[0, -1.18], [1.46, -1.18], [1.60, -1.02], [1.75, -.63],
      [1.82, 0], [1.75, .63], [1.60, 1.02], [1.46, 1.18], [0, 1.18]];
    add(drum, new THREE.LatheGeometry(contour.map(([x, h]) => new THREE.Vector2(x, h)), 40), red).rotation.x = Math.PI / 2;
    const studs = new THREE.SphereGeometry(.08, 8, 6);
    for (const end of [-1, 1]) {
      add(drum, new THREE.CylinderGeometry(1.47, 1.48, .13, 40), skin, 0, 0, end * 1.19).rotation.x = Math.PI / 2;
      add(drum, new THREE.TorusGeometry(1.47, .076, 8, 40), wood, 0, 0, end * 1.26);
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * Math.PI * 2;
        add(drum, studs, brass, 1.36 * Math.cos(a), 1.36 * Math.sin(a), end * 1.266);
      }
    }
    const crest = new THREE.Shape();
    crest.moveTo(.15, .92);
    crest.lineTo(-.59, -.04);
    crest.lineTo(-.05, -.04);
    crest.lineTo(-.22, -.92);
    crest.lineTo(.64, .22);
    crest.lineTo(.10, .22);
    crest.closePath();
    const crestGeometry = new THREE.ShapeGeometry(crest);
    add(drum, crestGeometry, red, 0, 0, 1.263);
    add(drum, crestGeometry, red, 0, 0, -1.263).rotation.y = Math.PI;
    this.mallet = new THREE.Group();
    this.mallet.position.set(1.9, 2.64, -1.51);
    stage.add(this.mallet);
    add(this.mallet, new THREE.CapsuleGeometry(.13, 1.05, 4, 12), wood, 0, .66);
    add(this.mallet, new THREE.CapsuleGeometry(.29, .48, 5, 14), brass, 0, 1.23).rotation.z = Math.PI / 2;
    this.mallet.rotation.z = -.72;

    const tile = thunder.validCells.reduce((best, cell) => {
      const d = (cell.x - r * .34) ** 2 + (cell.z - r * .36) ** 2;
      return d < best.d ? { ...cell, d } : best;
    }, { d: Infinity });
    this.demo = new THREE.Group();
    this.demo.position.set(tile.x, thunder.deckY + .37, tile.z);
    this.group.add(this.demo);
    const tileWidth = Math.min(thunder.cellX, thunder.cellZ) * .9;
    const safe = add(this.demo, new THREE.RingGeometry(tileWidth * .61, tileWidth * .65, 4, 1, Math.PI / 4),
      new THREE.MeshBasicMaterial({ color: 0xffe6a4, side: THREE.DoubleSide, transparent: true, opacity: .7, depthWrite: false }),
      -thunder.cellX, .01);
    safe.rotation.x = -Math.PI / 2;
    safe.renderOrder = 6;
    const shape = new THREE.Shape();
    for (let i = -4; i <= 4; i++) {
      const cut = i * tileWidth / 5;
      const a = Math.max(0, cut), b = Math.min(tileWidth, tileWidth + cut);
      const band = tileWidth * .052;
      shape.moveTo(a - tileWidth / 2, a - cut - tileWidth / 2);
      shape.lineTo(b - band - tileWidth / 2, b - band - cut - tileWidth / 2);
      shape.lineTo(b - tileWidth / 2, b - band - cut - tileWidth / 2);
      shape.lineTo(a + band - tileWidth / 2, a - cut - tileWidth / 2);
      shape.closePath();
    }
    this.hatch = add(this.demo, new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({
      color: 0xf97156, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.hatch.rotation.x = -Math.PI / 2;
    this.hatch.renderOrder = 6;
    this.bolt = add(this.demo, new THREE.ShapeGeometry(crest), new THREE.MeshBasicMaterial({
      color: 0xffe8ab, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    }), 0, 4.6);
    this.bolt.scale.set(2.9, 5, 1);
    this.petals = [];
    const petalShape = new THREE.Shape();
    petalShape.moveTo(0, -.32);
    petalShape.bezierCurveTo(-.3, .05, -.27, .42, -.07, .33);
    petalShape.lineTo(0, .26);
    petalShape.lineTo(.08, .34);
    petalShape.bezierCurveTo(.29, .38, .28, .02, 0, -.32);
    const petalGeometry = new THREE.ShapeGeometry(petalShape, 6);
    const petalMaterials = [0xf09db0, 0xffcad2, 0xf9e2cc].map((color) =>
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    this.petalGroup = new THREE.Group();
    this.group.add(this.petalGroup);
    for (let i = 0; i < 12; i++) this.petals.push(add(this.petalGroup, petalGeometry, petalMaterials[i % 3]));
    this.update(null);
  }

  update(left, ascentBoat = null, thunder = null) {
    const active = Number.isFinite(left) && left > 0;
    const elapsed = active ? SKY_TOWER.LAYER_CUTSCENE - left : 0;
    const hit = elapsed - THUNDER_DRUM_HIT;
    const strikeAge = thunder?.strikeDone ? .55 - thunder.flashT : Infinity;
    const liveHit = thunder?.flashT > 0 ? Math.max(0, strikeAge) : Infinity;
    const pulse = Math.min(hit >= 0 ? hit : Infinity, liveHit);
    const rebound = pulse < .45 ? Math.sin(pulse * 26) * (1 - pulse / .45) : 0;
    this.drum.scale.set(1 - rebound * .045, 1 + rebound * .09, 1 - rebound * .04);
    this.mallet.rotation.z = -.72 - .76 * smooth((elapsed - 1) / .53)
      + 2.05 * smooth((elapsed - 1.53) / .16) - 1.29 * smooth(hit / .42);
    if (thunder) {
      const warningAge = thunder.warnDur - thunder.warnT;
      const swing = thunder.warnT > 0
        ? smooth(warningAge / .12) * (1 - smooth((warningAge - .12) / .33)) : 0;
      this.mallet.rotation.z = -.72 + 1.28 * swing;
    }
    this.demo.visible = active && elapsed >= .19 && elapsed < 2.1;
    this.hatch.material.opacity = .57 * smooth((elapsed - .19) / .16) * (1 - smooth(hit / .33));
    this.bolt.visible = active && hit >= 0 && hit < .29;
    this.bolt.material.opacity = 1 - smooth(hit / .29);
    this.petalGroup.visible = !!ascentBoat || (active && elapsed < 1.45);
    for (const [i, petal] of this.petals.entries()) {
      if (ascentBoat) {
        const climb = ascentBoat.liftRide.t;
        const a = i * 2.4 + climb * 5.2;
        const r = 2.7 + (i % 4) * 1.08;
        petal.position.set(ascentBoat.pos.x + Math.cos(a) * r,
          ascentBoat.pos.y + 2 + (i % 6) * .75 - climb * 3.6,
          ascentBoat.pos.z + Math.sin(a) * r);
        petal.rotation.set(a, climb * 5 + i, a * .6);
        continue;
      }
      const t = elapsed + i * .043;
      petal.position.set(this.demo.position.x + 5 + t * 11 - i * .86,
        this.demo.position.y + 12 + (i % 4) * 1.4 - t * 5, this.demo.position.z + 11 + Math.sin(i * 2.3) * 9);
      petal.rotation.set(t * 3 + i, i * 2.9 - t * 3, t * 2);
    }
  }

  dispose() {
    const resources = new Set();
    this.group.traverse((node) => {
      if (node.geometry) resources.add(node.geometry);
      if (node.material) resources.add(node.material);
    });
    for (const resource of resources) resource.dispose();
    this.group.removeFromParent();
  }
}
