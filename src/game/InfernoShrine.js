import { astralMap, crystal, decal, bandGeometry, runeBand } from './AstralArt.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getGlowTexture } from './BossAura.js';
import { CORE_RANGE } from './InfernoTrial.js';

const TAU = Math.PI * 2;
const luminous = (color, opacity = 1) => new THREE.MeshBasicMaterial({
  color, transparent: opacity < 1, opacity, depthWrite: opacity === 1,
  side: THREE.DoubleSide, toneMapped: false,
});

function mount(parent, geo, material, x, y, z) {
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function glow(parent, color, size, height) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getGlowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  }));
  sprite.position.y = height;
  sprite.scale.setScalar(size);
  parent.add(sprite);
  return sprite;
}

function beacon(parent, x, z, radius, cooling) {
  const root = new THREE.Group();
  root.position.set(x, 0.48, z);
  parent.add(root);
  const hue = cooling ? 0x39ebff : 0xffb321;
  const rim = decal(1, 'sanctum', hue);
  const fill = decal(1, 'fracture', hue, 0.26);
  fill.position.y = -0.03;
  root.add(rim, fill);
  const wall = mount(root, new THREE.CylinderGeometry(1, 1, 1, 64, 1, true), luminous(hue, 0.19), 0, 0.5, 0);
  root.scale.set(radius, 1, radius);
  wall.material.map = astralMap('script');
  const gem = crystal(3.4, cooling ? 'frost' : 'solar');
  root.add(gem);
  gem.position.y = 3;
  gem.scale.set(1 / radius, 1, 1 / radius);
  const flare = glow(root, hue, 6, 3);
  flare.scale.x /= radius;
  const arc = runeBand(bandGeometry(0.67, 0.77, 96), luminous(0xfffada));
  root.add(arc);
  arc.rotation.x = -Math.PI / 2;
  arc.position.y = 0.02;
  arc.visible = !cooling;
  if (cooling) {
    wall.scale.y = 5;
    wall.position.y = 2.5;
  }
  return { root, gem, rim, arc, wall, flare };
}

export class InfernoShrine {
  constructor(scene, trial) {
    this.root = new THREE.Group();
    this.root.name = 'inferno-shrine';
    scene.add(this.root);
    this.clock = 0;
    this.cores = trial.sites.map(([x, z]) => beacon(this.root, x, z, CORE_RANGE, false));
    this.shelters = trial.cooling.map(zone => beacon(this.root, zone.x, zone.z, zone.r, true));
    this.cores.concat(this.shelters).forEach(site => { site.root.visible = false; });
    this.sigil = new THREE.Group();
    this.root.add(this.sigil);
    this.sigil.position.set(0, 31, -113);
    this.sun = luminous(0xffdb86);
    this.inlay = luminous(0x53fff5);
    this.gold = new THREE.MeshStandardMaterial({ color: 0xd09342, roughness: 0.42, metalness: 0.32 });
    const stone = new THREE.MeshStandardMaterial({ color: 0x102239, roughness: 0.76, flatShading: true });
    const ivory = new THREE.MeshStandardMaterial({ color: 0x55728a, roughness: 0.65 });
    const silk = new THREE.MeshStandardMaterial({ color: 0x991832, side: THREE.DoubleSide });
    const batches = new Map();
    const place = (material, geometry, x, y, z, turn = 0, roll = 0) => {
      geometry.rotateZ(roll).rotateY(turn).translate(x, y, z);
      if (!batches.has(material)) batches.set(material, []);
      batches.get(material).push(geometry.index ? geometry.toNonIndexed() : geometry);
      if (geometry.index) geometry.dispose();
    };
    for (let index = 0; index < 20; index++) {
      const angle = (index + 0.5) * TAU / 20;
      const gate = index === 0 || index === 19;
      const height = gate ? 36 : 9 + 14 * Math.cos(angle * 3) ** 2;
      const x = Math.sin(angle) * 108;
      const z = -Math.cos(angle) * 108;
      const pillar = (material, top, bottom, span, level) =>
        place(material, new THREE.CylinderGeometry(top, bottom, span, 8), x, level, z, -angle);
      pillar(stone, 4, 7, 9, 1);
      pillar(ivory, 1.8, 3.4, height, height / 2 + 2);
      pillar(stone, 2.75, 2.4, 2, height + 2);
      pillar(this.gold, 3.3, 3.3, 0.6, height + 3);
      pillar(this.inlay, 2.85, 2.85, 0.4, height + 1.4);
      pillar(stone, 0.4, 2.7, gate ? 8 : 4, height + (gate ? 7.3 : 5.3));
      pillar(this.gold, 0.01, 0.85, 3, height + (gate ? 12 : 8));
      pillar(this.gold, 3.65, 3.65, 0.65, 5.5);
      pillar(this.inlay, 3.3, 3.3, 0.25, 6.3);
      const facade = (material, geometry, offset, level, depth, roll = 0) =>
        place(material, geometry, x + offset * Math.cos(angle) - depth * Math.sin(angle),
          level, z + offset * Math.sin(angle) + depth * Math.cos(angle), -angle, roll);
      facade(this.gold, new THREE.OctahedronGeometry(1).scale(1.7, 3, 0.6), 0, height, 2.7);
      facade(this.inlay, new THREE.OctahedronGeometry(1).scale(1, 2, 0.6), 0, height, 3);
      for (const side of [-1, 1]) {
        if (gate || index % 3 === 1) {
          const drop = height * 0.54;
          facade(this.gold, new THREE.BoxGeometry(6, 0.35, 0.35), side * 5, height - 1, 0);
          facade(silk, new THREE.BoxGeometry(3, drop, 0.22), side * 5.6, height - 1 - drop / 2, 0);
          facade(this.gold, new THREE.OctahedronGeometry(1).scale(1.2, drop * 0.36, 0.18),
            side * 5.6, height - 1 - drop / 2, 0.14);
        }
        for (let shard = 0; shard < 4; shard++) {
          const size = 3 + 6 * Math.sin(index * 9 + shard * 5) ** 2;
          facade(shard === 2 ? ivory : stone, new THREE.OctahedronGeometry(1).scale(3, size, 4),
            side * (4 + shard * 1.7), 1, 4 + shard % 2, -side * (0.14 + shard * 0.16));
        }
        const offset = side * 3.2;
        place(stone, new THREE.BoxGeometry(1, height * 0.74, 2.8),
          x + offset * Math.cos(angle), height * 0.36, z + offset * Math.sin(angle), -angle, side * 0.09);
      }
      if (index % 3 !== 1) {
        const arch = new THREE.TorusGeometry(16.8, 1.5, 6, 32, Math.PI);
        const mid = angle + Math.PI / 20;
        place(stone, arch, Math.sin(mid) * 106.6, 1, -Math.cos(mid) * 106.6, -mid);
        place(this.gold, new THREE.TorusGeometry(15, 0.3, 6, 32, Math.PI),
          Math.sin(mid) * 106.6, 1, -Math.cos(mid) * 106.6, -mid);
        for (let keystone = -3; keystone <= 3; keystone++) {
          const roll = keystone * 0.35;
          const block = new THREE.OctahedronGeometry(1).scale(1.4, keystone ? 2 : 4, 2)
            .translate(0, 17, 0);
          place(this.gold, block, Math.sin(mid) * 106.6, 1, -Math.cos(mid) * 106.6, -mid, roll);
        }
      }
    }
    for (const [material, list] of batches) {
      mount(this.root, mergeGeometries(list), material, 0, 0, 0);
      list.forEach(geometry => geometry.dispose());
    }
    for (const radius of [7, 11, 13]) {
      mount(this.sigil, new THREE.TorusGeometry(radius, radius === 11 ? 0.6 : 0.15, 8, 96),
        radius === 11 ? this.gold : this.sun, 0, 0, 0);
    }
    const rays = [];
    for (let index = 0; index < 32; index++) {
      const angle = index * TAU / 32;
      const size = index % 4 === 0 ? 6 : 2.4;
      rays.push(new THREE.OctahedronGeometry(1).scale(0.7, size, 0.6)
        .translate(0, 13 + size, 0).rotateZ(angle));
    }
    mount(this.sigil, mergeGeometries(rays), this.sun, 0, 0, 0);
    rays.forEach(geometry => geometry.dispose());
    mount(this.sigil, new THREE.IcosahedronGeometry(5.6, 2), this.sun, 0, 0, 0);
    mount(this.sigil, new THREE.CircleGeometry(10.8, 96), luminous(0x411425, 0.86), 0, 0, -1);
    this.halo = glow(this.sigil, 0xff8a37, 38, 0);
    this.halo.position.z = 6;
    const particles = new Float32Array(360 * 3);
    for (let index = 0; index < 360; index++) {
      const radius = 9 + (index * 17.23) % 68;
      particles.set([radius * Math.sin(index * 2.4), (index * 0.73) % 18, radius * Math.cos(index * 2.4)], index * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(particles, 3));
    this.motes = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: 0xffce7d, size: 0.45, map: getGlowTexture(), transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.root.add(this.motes);
    this.weak = new THREE.Group();
    this.root.add(this.weak);
    this.weak.visible = false;
    this.weak.add(decal(7.2, 'crest', 0x7fffff));
  }

  update(dt, trial, mech, boss, weak, phase) {
    this.clock += dt;
    const time = this.clock;
    const fight = phase === 'fight' && !boss.dead;
    const rage = fight && trial.phase >= 3;
    this.sigil.rotation.z = time * 0.065;
    this.sigil.position.y = 31 + Math.sin(time * 0.6) * 1.2;
    this.inlay.color.set(rage ? 0xff5021 : 0x53fff5);
    this.sun.color.set(rage ? 0xff7625 : 0xffdb86);
    this.halo.material.opacity = rage ? 0.98 : 0.62;
    this.motes.rotation.y = time * 0.035;
    this.motes.position.y = Math.sin(time * 0.7) * 2;
    this.motes.material.opacity = rage || mech ? 1 : 0.36;
    this.weak.visible = fight && weak > 0;
    this.weak.position.set(boss.pos.x, 0.55, boss.pos.z);
    this.weak.scale.setScalar(1 + 0.05 * Math.sin(time * 5));
    this.cores.forEach((site, index) => {
      const core = trial.cores[index];
      site.root.visible = fight && trial.result === 'active' && core?.progress < 1;
      if (!site.root.visible) return;
      site.gem.position.y = 3.2 + 0.38 * Math.sin(time * 2 + index);
      site.gem.rotation.y = time * 1.5;
      site.flare.position.y = site.gem.position.y;
      site.rim.material.color.set(core.count > 0 ? 0xfff1ae : 0xffa319);
      site.arc.geometry.setDrawRange(0, Math.floor(core.progress * 96) * 6);
      site.wall.material.opacity = 0.18 + 0.08 * Math.sin(time * 4);
    });
    this.shelters.forEach((site, index) => {
      const zone = mech?.zones[index];
      site.root.visible = fight && !!zone;
      if (!site.root.visible) return;
      site.root.position.set(zone.x, 0.45, zone.z);
      site.root.scale.set(zone.r - 0.4, 1, zone.r - 0.4);
      site.gem.rotation.y = time * 1.7;
      site.gem.position.y = site.flare.position.y = 3.6 + 0.3 * Math.sin(time * 2);
      site.gem.scale.set(1 / site.root.scale.x, 1, 1 / site.root.scale.z);
      site.wall.material.opacity = (mech.active ? 0.26 : 0.14) + 0.06 * Math.sin(time * 4);
    });
  }

  dispose() {
    this.root.removeFromParent();
    const materials = new Set();
    this.root.traverse(node => {
      if (!node.isSprite) node.geometry?.dispose();
      if (node.material) materials.add(node.material);
    });
    materials.forEach(material => material.dispose());
  }
}
