import * as THREE from 'three';
import { layerCount, layerRadius, layerY } from '../data/skyTowerRun.js';
import { loadProp } from './propLoader.js';
import { SakuraProps } from './skyTowerSakuraVisuals.js';
import { disposeTowerDecoration } from './skyTowerSign.js';

const LANDMARKS = '/models/props/skytower_sakura_landmarks.glb';
const floors = {
  1: { model: 'bun_shop', scale: 2.15, directions: [.68, Math.PI - .68] },
  3: { model: 'storm_stones', scale: 2.5, directions: [.66, 2.25, 3.8, 5.4] },
  5: { model: 'defense_watchtower', scale: 1.5, directions: [.8, 2.35, 3.95, 5.5] },
  6: { model: 'windsock', scale: 1.3, directions: [.3, 1.9, 3.5, 5.1] },
  7: { model: 'archery_targets', scale: .88, directions: [1.19, 1.95] },
};

// Each pair puts one seating area beyond the far side of the preview and
// leaves the other side open for the floor's objective. Angles are in radians.
const terraceAngles = [
  [1.05, 3.86], [2.04, 4.5], [.68, 4.43], [1.36, 4.61], [1.92, 3.81],
  [.15, 3.09], [1.15, 4.39], [.42, 2.77], [1.44, 4.12], [1.63, 4.07],
];

export class SkyTowerFloorArt {
  constructor(scene, startLayer = 0) {
    this.props = new SakuraProps(scene);
    this.loading = new Map();
    this.terraceLoading = new Map();
    this.terraces = new Map();
    this.viewLayer = null;
    this.terraceShelfGeometry = new THREE.CylinderGeometry(1, .61, 1, 12);
    this.terraceShelfMaterial = new THREE.MeshStandardMaterial({
      color: 0x76859a, roughness: .93, flatShading: true,
    });
    this.lights = new Map();
    this.steamerLids = [];
    this.steamerBeat = -Infinity;
    this.beaconGeometry = new THREE.CircleGeometry(.68, 16);
    this.objectiveGeometry = new THREE.RingGeometry(.83, 1, 32);
    this.objective = new THREE.Mesh(this.objectiveGeometry, new THREE.MeshBasicMaterial({
      color: 0xffda93, transparent: true, opacity: .85, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.objective.rotation.x = -Math.PI / 2;
    this.objective.renderOrder = 5;
    this.objective.visible = false;
    this.props.group.add(this.objective);

    // Preload the current floor first. The rest share the same two cached
    // GLBs and are ready for the opening flyover and practice starts.
    const order = [startLayer, ...Array.from({ length: layerCount() }, (_, layer) => layer)
      .filter((layer) => layer !== startLayer)];
    for (const layer of order) this.preloadTerrace(layer);
  }

  preloadTerrace(layer) {
    if (!terraceAngles[layer]) return;
    if (!this.terraceLoading.has(layer)) {
      const ready = this.props.festival().then((festival) => {
        if (this.props.disposed) return;
        this.#placeTerraces(layer, festival);
      });
      ready.catch(() => this.terraceLoading.delete(layer));
      this.terraceLoading.set(layer, ready);
    }
    return this.terraceLoading.get(layer);
  }

  #placeTerraces(layer, festival) {
    const cluster = new THREE.Group();
    cluster.name = `tower-festival-floor-${layer + 1}`;
    this.props.group.add(cluster);
    this.terraces.set(layer, cluster);
    cluster.visible = this.viewLayer === null || Math.abs(layer - this.viewLayer) <= 1;
    const stand = festival.getObjectByName('stone_stand');
    const tree = festival.getObjectByName('sakura_tree');
    const banner = festival.getObjectByName('festival_banner');
    const radius = layerRadius(layer);
    const height = layerY(layer) + .32;
    const scale = THREE.MathUtils.lerp(.66, 1.03, radius / layerRadius(0));

    for (const [index, angle] of terraceAngles[layer].entries()) {
      const terrace = new THREE.Group();
      const distance = radius + 7.2;
      terrace.position.set(Math.cos(angle) * distance, height, Math.sin(angle) * distance);
      terrace.rotation.y = -angle;
      terrace.scale.setScalar(scale);
      cluster.add(terrace);

      const rock = new THREE.Mesh(this.terraceShelfGeometry, this.terraceShelfMaterial);
      rock.position.set(1.4, -1.44, 0);
      rock.scale.set(6.2, 2.9, 15);
      terrace.add(rock);
      const team = index ? 'blue' : 'red';
      const add = (asset, x, z, yaw, size) => {
        const object = this.props.add(asset, x, 0, z, yaw, size, team);
        if (object) terrace.add(object);
      };
      add(stand, 0, 0, 0, 1);
      add(tree, 1.55, -10.35, .45, .92);
      add(tree, 2.15, 10.25, -.52, .82);
      add(banner, -1.8, index ? -6.4 : 6.4, Math.PI / 2, .8);
    }
  }

  setViewLayer(layer) {
    if (layer === this.viewLayer) return;
    this.viewLayer = layer;
    for (const [floor, terrace] of this.terraces) {
      terrace.visible = layer === null || Math.abs(floor - layer) <= 1;
    }
  }

  preload(layer) {
    this.preloadTerrace(layer);
    const spec = floors[layer];
    if (!spec) return;
    if (!this.loading.has(layer)) {
      const loaded = Promise.all([loadProp(LANDMARKS), this.props.festival(), this.props.shrine()])
        .then(([{ scene }, festival, shrine]) => this.#place(layer, spec, scene, festival, shrine));
      loaded.catch(() => this.loading.delete(layer));
      this.loading.set(layer, loaded);
    }
    return this.loading.get(layer);
  }

  #place(layer, spec, landmarks, festival, shrine) {
    if (this.props.disposed) return;
    const radius = layerRadius(layer);
    const height = layerY(layer) + .31;
    const objects = [];
    for (const [index, angle] of spec.directions.entries()) {
      const x = Math.cos(angle);
      const z = Math.sin(angle);
      const teams = index % 2 ? 'blue' : 'red';
      // Landmarks sit on small rock shelves clear of the platform's collision boundary.
      const distance = radius + (layer === 7 ? 4.5 : 5.5);
      const landmark = this.props.add(landmarks.getObjectByName(spec.model),
        x * distance, height, z * distance, -angle - Math.PI / 2, spec.scale, teams);
      if (!landmark) continue;
      landmark.name = `${spec.model}-${index}`;
      if (layer === 1) {
        const steamer = new THREE.Group();
        steamer.position.set(0, 1.24, 1.55);
        const wicker = new THREE.MeshStandardMaterial({ color: 0xca9560, roughness: .84 });
        const trim = new THREE.MeshStandardMaterial({ color: 0x805039, roughness: .86 });
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(.54, .48, .26, 24), wicker);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(.51, .028, 8, 24), trim);
        rim.rotation.x = Math.PI / 2;
        rim.position.y = .06;
        const lid = new THREE.Group();
        lid.position.y = .18;
        const top = new THREE.Mesh(new THREE.SphereGeometry(.54, 24, 12), wicker);
        top.scale.y = .23;
        const handle = new THREE.Mesh(new THREE.TorusGeometry(.085, .026, 8, 16), trim);
        handle.position.y = .158;
        lid.add(top, handle);
        steamer.add(bowl, rim, lid);
        landmark.add(steamer);
        this.steamerLids.push({ steamer, lid });
      }
      const tree = festival.getObjectByName('sakura_tree');
      const lantern = shrine.getObjectByName('sakura_lantern');
      const flank = angle + .14;
      this.props.add(tree, Math.cos(flank) * (distance + 2), height - .2,
        Math.sin(flank) * (distance + 2), -angle, spec.scale * .72);
      this.props.add(lantern, Math.cos(angle - .1) * (distance + 1), height,
        Math.sin(angle - .1) * (distance + 1), -angle, Math.min(1.4, spec.scale), teams);
      const shelf = new THREE.Group();
      shelf.position.set(x * (distance + 1), height - .48, z * (distance + 1));
      const shelfMesh = new THREE.Mesh(new THREE.CylinderGeometry(5.2 * spec.scale, 1.4, 3.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x798b9f, roughness: .94, flatShading: true }));
      shelfMesh.position.y = -1.38;
      shelf.add(shelfMesh);
      this.props.group.add(shelf);
      const beacon = new THREE.Mesh(this.beaconGeometry, new THREE.MeshBasicMaterial({
        color: 0xffd197, transparent: true, opacity: .22, depthWrite: false, side: THREE.DoubleSide,
      }));
      beacon.rotation.x = -Math.PI / 2;
      beacon.position.set(x * (radius - 1.4), height + .09, z * (radius - 1.4));
      beacon.renderOrder = 4;
      this.props.group.add(beacon);
      objects.push({ shelf: shelfMesh, beacon });
    }
    this.lights.set(layer, objects);
  }

  nudgeSteamer() {
    this.steamerBeat = this.visualElapsed || 0;
  }

  update(layer, elapsed, intensity, objective) {
    this.visualElapsed = elapsed;
    const bounce = THREE.MathUtils.clamp((elapsed - this.steamerBeat) / .54, 0, 1);
    for (const { lid } of this.steamerLids) {
      lid.position.y = .18 + .39 * Math.sin(Math.PI * bounce);
      lid.rotation.z = .3 * Math.sin(Math.PI * 2 * bounce);
    }
    this.objective.visible = !!objective;
    if (objective) {
      const pulse = .5 + .5 * Math.sin(elapsed * 6);
      this.objective.position.set(objective.x, layerY(layer) + .47, objective.z);
      this.objective.scale.setScalar(objective.radius * (1 + pulse * .08));
      this.objective.material.color.setHex(objective.color);
      this.objective.material.opacity = .58 + pulse * .29;
    }
    for (const [floor, objects] of this.lights) {
      for (const [index, { beacon }] of objects.entries()) {
        beacon.visible = floor === layer;
        if (!beacon.visible) continue;
        const pulse = .5 + .5 * Math.sin(elapsed * (2.8 + intensity * 6) - index * 1.1);
        beacon.scale.setScalar(.9 + pulse * (.34 + intensity * .7));
        beacon.material.opacity = .24 + pulse * .18 + intensity * .4;
        beacon.material.color.setHex(intensity > .65 ? 0xff875a : 0xffd79b);
      }
    }
  }

  dispose() {
    for (const { steamer } of this.steamerLids) disposeTowerDecoration(steamer);
    for (const objects of this.lights.values()) {
      for (const { shelf, beacon } of objects) {
        shelf.geometry.dispose();
        shelf.material.dispose();
        beacon.material.dispose();
      }
    }
    this.beaconGeometry.dispose();
    this.objectiveGeometry.dispose();
    this.objective.material.dispose();
    this.terraceShelfGeometry.dispose();
    this.terraceShelfMaterial.dispose();
    this.terraces.clear();
    this.props.dispose();
  }
}
