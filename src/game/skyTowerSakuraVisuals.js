import * as THREE from 'three';
import { loadProp } from './propLoader.js';

const FESTIVAL = '/models/props/skytower_sakura_festival.glb';
const teamColors = { blue: 0x277aab, red: 0xb73544 };

// Clones own only their recolored materials. Loaded GLB geometry stays in the prop cache.
export class SakuraProps {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.name = 'sakura-scenery';
    parent.add(this.group);
    this.materials = new Map();
    this.disposed = false;
  }

  add(source, x, y, z, yaw = 0, scale = 1, team = 'red') {
    if (this.disposed || !source) return null;
    const object = source.clone(true);
    object.position.set(x, y, z);
    object.rotation.y = yaw;
    object.scale.setScalar(scale);
    object.traverse((mesh) => {
      if (!mesh.isMesh || mesh.material.name !== 'lacquer' || team === 'red') return;
      if (!this.materials.has(mesh.material)) {
        const material = mesh.material.clone();
        material.color.setHex(teamColors.blue);
        this.materials.set(mesh.material, material);
      }
      mesh.material = this.materials.get(mesh.material);
    });
    this.group.add(object);
    return object;
  }

  async festival() {
    return (await loadProp(FESTIVAL)).scene;
  }

  async shrine() {
    return (await loadProp('/models/props/skytower_sakura_shrine.glb')).scene;
  }

  dispose() {
    this.disposed = true;
    this.group.removeFromParent();
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
    this.group.clear();
  }
}

export class SakuraProgressRing extends THREE.Mesh {
  constructor(radius, width, color) {
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        tint: { value: new THREE.Color(color) },
        progress: { value: 0 },
      },
      vertexShader: `
        varying vec2 ringPosition;
        void main() {
          ringPosition = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec2 ringPosition;
        uniform vec3 tint;
        uniform float progress;
        void main() {
          float turn = fract(atan(ringPosition.x, -ringPosition.y) / 6.2831853 + 1.);
          float lit = step(turn, progress) * step(.001, progress);
          float gap = smoothstep(.03, .12, fract(turn * 12.));
          gl_FragColor = vec4(mix(tint, vec3(1., .92, .70), lit * .62), mix(.26, .96, lit) * gap);
          #include <colorspace_fragment>
        }`,
    });
    super(new THREE.RingGeometry(radius - width, radius, 96), material);
    this.rotation.x = -Math.PI / 2;
    this.renderOrder = 5;
  }

  setProgress(ratio, color) {
    this.material.uniforms.progress.value = THREE.MathUtils.clamp(ratio, 0, 1);
    if (color !== undefined) this.material.uniforms.tint.value.setHex(color);
  }

  dispose() {
    this.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

function makeStroke() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(.48, .23, 1, .08);
  shape.quadraticCurveTo(.54, .09, 0, 0);
  return new THREE.ShapeGeometry(shape, 7);
}

/** Small pool of tapered, solid-color streaks and droplets. */
export class SakuraActionFx {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.name = 'sakura-action-fx';
    parent.add(this.group);
    this.stroke = makeStroke();
    this.drop = new THREE.OctahedronGeometry(1);
    this.effects = Array.from({ length: 13 }, () => {
      const object = new THREE.Group();
      object.visible = false;
      const pieces = Array.from({ length: 16 }, () => {
        const material = new THREE.MeshBasicMaterial({
          side: THREE.DoubleSide, transparent: true, depthWrite: false, toneMapped: false,
        });
        const mesh = new THREE.Mesh(this.stroke, material);
        object.add(mesh);
        return mesh;
      });
      this.group.add(object);
      return { object, pieces, age: 0, life: 0 };
    });
  }

  shot(x, y, z, vx, vz) { this.#play('shot', x, y, z, vx, vz, 0.36); }
  wind(x, y, z, vx, vz) { this.#play('wind', x, y, z, vx, vz, 0.42); }
  goal(x, y, z, side) { this.#play('goal', x, y, z, side, 0, 0.83); }
  burst(x, y, z, color) { this.#play('goal', x, y, z, 1, 0, 0.88, color); }

  #play(kind, x, y, z, vx, vz, life, color) {
    if (![x, y, z, vx, vz].every(Number.isFinite)) return;
    const effect = this.effects.find(({ object }) => !object.visible)
      || this.effects.reduce((a, b) => a.age / a.life > b.age / b.life ? a : b);
    effect.age = 0;
    effect.life = life;
    effect.kind = kind;
    effect.object.position.set(x, y, z);
    effect.object.rotation.y = -Math.atan2(vz, vx);
    effect.object.visible = true;
    for (let i = 0; i < effect.pieces.length; i++) {
      const mesh = effect.pieces[i];
      mesh.visible = i < (kind === 'goal' ? 16 : kind === 'shot' ? 3 : 5);
      mesh.geometry = kind === 'goal' && i > 4 ? this.drop : this.stroke;
      const accent = color ?? (vx > 0 ? 0x65cbe8 : 0xf7a6af);
      mesh.material.color.setHex(i % 3 === 0 ? 0xfff8e7 : kind === 'goal' && i > 11 ? 0xffa5c3 : accent);
      mesh.material.opacity = 1;
    }
    this.#pose(effect, 0);
  }

  #pose(effect, t) {
    effect.pieces.forEach((mesh, i) => {
      if (!mesh.visible) return;
      mesh.material.opacity = Math.min(1, (1 - t) * 2.15);
      if (effect.kind === 'goal') {
        if (i < 5) {
          const angle = (i - 2) * .46;
          mesh.position.set(Math.cos(angle) * t * 3, t * .8, Math.sin(angle) * t * 3);
          mesh.rotation.set(0, -angle, .38 + .69 * (1 - Math.abs(i - 2) / 3));
          mesh.scale.set(1.7 + 4.1 * t, 1.9 + 3.0 * t, 1);
        } else {
          const angle = i * 2.39996;
          const distance = t * (3 + i % 5);
          mesh.position.set(Math.cos(angle) * distance, 0.15 + t * (6 + i % 4) - 6 * t * t, Math.sin(angle) * distance);
          mesh.rotation.set(i + t * 3, angle, t * 4);
          const size = i > 11 ? .16 : .22;
          mesh.scale.set(size, size * (i > 11 ? .3 : 2.2), size);
        }
      } else {
        const wind = effect.kind === 'wind';
        mesh.position.set(-3.5 * t - i % 2 * 1.3, wind ? .22 + .24 * (i % 2) : .15, (i - (wind ? 2 : 1)) * (wind ? .68 : .43));
        mesh.rotation.set(wind ? -.48 : -1.1, -.11 + i * .052, 0);
        mesh.scale.set((wind ? 2.1 : 2.6) + t * 3.7 - .21 * i, wind ? .93 : .78, 1);
      }
    });
  }

  update(dt) {
    for (const effect of this.effects) {
      if (!effect.object.visible) continue;
      effect.age += dt;
      const t = effect.age / effect.life;
      if (t >= 1) effect.object.visible = false;
      else this.#pose(effect, t);
    }
  }

  clear() {
    for (const effect of this.effects) effect.object.visible = false;
  }

  dispose() {
    this.group.removeFromParent();
    this.stroke.dispose();
    this.drop.dispose();
    for (const effect of this.effects) {
      for (const mesh of effect.pieces) mesh.material.dispose();
    }
  }
}
