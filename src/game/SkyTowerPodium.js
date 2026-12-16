import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { layerY, SKY_TOWER } from '../data/skyTowerRun.js';
import { towerSign, disposeTowerDecoration } from './skyTowerSign.js';

export const towerPodiumAnchor = Object.freeze({ x: 0, y: layerY(SKY_TOWER.CROWN.LAYER) + .9, z: -29 });

export class SkyTowerPodium {
  constructor({ entries, teamMode, score, teamName }) {
    this.group = new THREE.Group();
    this.group.name = 'SkyTowerPodium';
    const add = (w, h, d, x, y, z, color) => {
      const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, .12),
        new THREE.MeshStandardMaterial({ color, roughness: .83 }));
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      this.group.add(mesh);
      return mesh;
    };
    add(15.3, .5, 10.1, 0, .25, -.55, 0x703f42);
    add(14.8, .51, 9.6, 0, .745, -.55, 0xba7950);
    const wood = 0xa45942;
    if (teamMode) {
      add(12.3, 1, 3.6, 0, 1.5, .12, wood);
      add(12.4, .13, .13, 0, 1.73, -1.73, 0xe3ad67);
    } else {
      [2.7, 2.1, 1.7].forEach((top, i) => {
        const x = [0, -4.4, 4.4][i];
        add(3.7, top - 1, 3.6, x, (top + 1) / 2, .12, wood);
        add(3.72, .11, .13, x, top - .23, -1.73, [0xf3c77e, 0xc5d0d0, 0xb87951][i]);
      });
    }
    // A timber gate frames the trophy while leaving the skyline visible.
    for (const x of [-6.35, 6.35]) {
      add(.61, 6.1, .61, x, 3.54, 2.25, 0xad463b);
      add(.88, .44, .88, x, .77, 2.25, 0x654348);
      add(.84, .28, .84, x, 5.3, 2.25, 0xe4b36c);
    }
    add(14.35, .49, 1.18, 0, 6.65, 2.25, 0x513a46);
    add(13.44, .33, .71, 0, 6.16, 2.25, 0xb44d3e);
    const first = entries[0];
    const board = towerSign(teamMode ? teamName || '冠军队伍' : first?.name || '天梯冠军',
      `十层总榜 · ${score || 0} 分`, { width: 5.3, height: 1.55 });
    board.position.set(0, 5.83, 1.83);
    this.group.add(board);
    entries.forEach((entry, i) => {
      if (!entry.highlight) return;
      const x = teamMode ? (i - (entries.length - 1) / 2) * (entries.length === 2 ? 3.8 : 3.7) : 0;
      const badge = towerSign(entry.highlight, '', { width: 2.8, height: .58 });
      badge.position.set(x, teamMode ? 1.47 : 2.06, -1.76);
      this.group.add(badge);
    });
    const lantern = new THREE.Group();
    this.group.add(lantern);
    for (const x of [-4.8, 4.8]) {
      add(.09, .51, .09, x, 5.91, 2.12, 0x6e4743);
      const shade = new THREE.Mesh(new THREE.SphereGeometry(.39, 18, 12),
        new THREE.MeshStandardMaterial({ color: 0xffbc7a, emissive: 0xd6784f, emissiveIntensity: .23, roughness: .88 }));
      shade.scale.y = 1.3;
      shade.position.set(x, 5.18, 2.12);
      lantern.add(shade);
      add(.49, .12, .49, x, 5.68, 2.12, 0xa2493b);
      add(.46, .12, .46, x, 4.69, 2.12, 0xa2493b);
    }
  }

  dispose() {
    disposeTowerDecoration(this.group);
  }
}
