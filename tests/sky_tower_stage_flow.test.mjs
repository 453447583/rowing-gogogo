import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SkyTowerMode } from '../src/game/SkyTowerMode.js';
import { SKY_TOWER } from '../src/data/skyTowerRun.js';

// Keep the real round controller and replace browser-only drawing and model downloads.
const noop = () => {};
const gradient = { addColorStop: noop };
const context = new Proxy({
  createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
  measureText: () => ({ width: 0 }),
}, { get: (target, key) => target[key] || (String(key).endsWith('Gradient') ? () => gradient : noop) });
const element = () => ({
  style: {}, dataset: {}, classList: { add: noop, remove: noop, toggle: noop },
  getContext: () => context, addEventListener: noop, appendChild: noop, remove: noop,
  querySelector: () => null,
});
globalThis.document = {
  createElement: element, createElementNS: element, body: element(), getElementById: () => null,
};
const originalLoad = THREE.FileLoader.prototype.load;
THREE.FileLoader.prototype.load = (_url, _ok, _progress, error) => {
  error?.(new Error('No assets in round controller test'));
};

const order = [
  { id: 'host', team: 'blue' }, { id: 'ally', team: 'blue' }, { id: 'guest', team: 'red' },
];
const packets = [];
const results = new Map();
const podiums = new Map();
function createMode(myId, isHost) {
  const boats = new Map(order.map(({ id }) => [id, {
    pos: new THREE.Vector3(), vel: new THREE.Vector2(), prevPos: new THREE.Vector3(), remoteSnaps: [],
  }]));
  return new SkyTowerMode({
    myId, isHost, boats, order, localBoat: boats.get(myId), scene: new THREE.Scene(),
    arena: { opts: {}, shoreColliders: [], setUpliftOpen: noop, dispose: noop },
    net: { send: (packet) => { if (isHost) packets.push(structuredClone(packet)); } },
    onEnd: (data) => results.set(myId, data),
    onTowerPodium: (entries, award) => podiums.set(myId, { entries, award }),
  });
}

let host, guest, sampleHost, sampleGuest;
try {
  host = createMode('host', true);
  guest = createMode('guest', false);
  host.phase = 'fight';
  host.layerPhase = 'round';
  host.layerTimeLeft = 0.01;
  host.football.recentTouches = [{ id: 'host', at: 0 }, { id: 'ally', at: 0 }];
  host.football.onGoal(1, 'host');
  host.update(0.02);
  const travel = packets.find((p) => p.t === 'towerLayer' && p.ph === 'travel');
  assert.ok(travel);
  assert.equal(host.hudData().towerTeamScores.blue, 53);
  guest.handleNet(travel);
  guest.handleNet(travel);
  guest.handleNet({ t: 'towerLayer', layer: 0, ph: 'round', left: 60 });
  assert.equal(guest.layerPhase, 'travel');
  assert.deepEqual(host.hudData().towerTeamScores, guest.hudData().towerTeamScores);
  assert.equal(travel.results[0].individuals.find((p) => p.id === 'ally').contributions.assists, 1);
  assert.equal(host.hudData().towerLayerReceipt.gain, 53);
  assert.deepEqual(guest.hudData().towerLayerReceipt, { layer: 0, gain: 0, previousTotal: 0, total: 0, at: 0, age: 0 });

  guest.players.get('guest').layer = 1;
  const boat = guest.boats.get('guest');
  boat.pos.set(12, 18.4, 0);
  guest.handleNet({ t: 'towerFallEnd', id: 'guest', layer: 0, f: 'old', x: 1, z: 1 });
  assert.equal(boat.pos.y, 18.4);
  guest.handleNet({ t: 'towerLayer', layer: 1, ph: 'travel', results: travel.results });
  guest.handleNet({ t: 'towerLayer', layer: 0, ph: 'travel', results: travel.results });
  assert.equal(guest.layerIndex, 1);
  guest.handleNet({ t: 'footGoal', id: 'guest', side: -1, s: 99 });
  assert.equal(guest.football.goals.get('guest') || 0, 0);

  guest.phase = 'fight';
  const preview = { t: 'towerLayer', layer: 4, ph: 'cutscene', cut: 1.2, left: 60 };
  const camera = new THREE.PerspectiveCamera();
  guest.handleNet(preview);
  assert.equal(guest.cutsceneLeft, 1.2);
  guest.update(.44);
  assert.equal(guest.thunderFestival.demo.visible, true);
  assert.equal(guest.thunderFestival.bolt.visible, true);
  assert.ok(guest.updateCamera(camera, .01));
  guest.handleNet({ ...preview, cut: 1.6 });
  assert.equal(guest.cutsceneLeft, .76);
  guest.update(.9);
  assert.equal(guest.layerPhase, 'cutscene');
  assert.equal(guest.canControl(), false);
  assert.equal(guest.thunderFestival.demo.visible, false);
  assert.equal(guest.upliftOpen, false);
  guest.handleNet({ ...preview, ph: 'round', left: .1 });
  assert.equal(guest.canControl(), true);
  guest.update(.2);
  assert.equal(guest.upliftOpen, false);
  guest.handleNet(preview);
  assert.equal(guest.layerPhase, 'round');

  host.phase = 'end';
  host.endTimer = 0;
  host.update(0.02);
  guest.handleNet(packets.find((p) => p.t === 'towerEnd'));
  assert.equal(results.get('host').won, true);
  assert.equal(results.get('guest').won, false);
  assert.deepEqual(results.get('guest').teams, results.get('host').teams);

  const bomb = host.itemRush;
  const crown = host.crown;
  const entries = [...host.boats].map(([id, boat]) => ({ id, boat }));
  const hostBoat = host.boats.get('host');
  const allyBoat = host.boats.get('ally');
  const guestBoat = host.boats.get('guest');
  bomb.startRound();
  for (const { boat: racer } of entries) racer.pos.set(0, bomb.deckY, 0);
  bomb.update(.01, entries);
  for (let i = 0; i < 3; i++) {
    bomb.bomb.state = 'idle';
    bomb.bomb.armT = 0;
    bomb.update(.01, entries);
  }
  assert.deepEqual([...bomb.assignments.values()], [1, 1, 1]);
  bomb.bomb.holder = 'host';
  bomb.bomb.lastPassT = -9;
  bomb.bomb.heldT = 1;
  bomb.bomb.fuse = 6;
  bomb.update(.01, entries);
  assert.equal(bomb.bomb.holder, 'guest');
  assert.equal(bomb.pass.get('host'), 1);
  bomb.bomb.holder = 'host';
  bomb.bomb.lastPassT = -9;
  bomb.bomb.heldT = 1;
  bomb.update(.01, entries);
  assert.equal(bomb.bomb.holder, 'guest');
  assert.equal(bomb.pass.get('host'), 1);
  const passes = packets.filter((packet) => packet.t === 'towerBombPass');
  assert.deepEqual(passes.slice(-2).map((packet) => packet.scored), [true, false]);
  for (const packet of passes.slice(-2)) guest.itemRush.applyNet(packet);
  assert.equal(guest.itemRush.pass.get('host'), 1);

  const home = crown.zones[0].x;
  hostBoat.pos.set(home, crown.deckY, 0);
  allyBoat.pos.set(home, crown.deckY, 2);
  guestBoat.pos.set(home + 2, crown.deckY, 0);
  crown.holder = 'host';
  crown.chargeId = 'host';
  crown.charge = 1;
  crown.clockOn = true;
  crown.update(.25, entries);
  assert.equal(crown.charge, 1);
  assert.equal(crown.contested, true);
  guest.crown.applyNet(packets.findLast((packet) => packet.t === 'towerCrownState'));
  assert.equal(guest.crown.contested, true);
  guestBoat.pos.set(0, crown.deckY, 0);
  crown.update(.25, entries);
  assert.equal(crown.contested, false);
  assert.equal(crown.charge, 1.25);

  allyBoat.pos.set(home - 4.5, crown.deckY, 0);
  allyBoat.heading = Math.PI / 2;
  crown.fireBubble('ally');
  crown.bubbles.at(-1).t = .01;
  crown.update(.02, entries);
  assert.equal(crown.holder, 'host');

  // Personal play uses two locations but every other racer is a rival.
  crown.teamMode = false;
  allyBoat.pos.set(home - 3, crown.deckY, 0);
  allyBoat.vel.set(30, 0);
  crown.update(.02, entries);
  assert.equal(crown.holder, null);

  sampleHost = createMode('host', true);
  sampleGuest = createMode('guest', false);
  sampleHost.phase = sampleGuest.phase = 'fight';
  sampleHost.layerPhase = 'round';
  sampleHost.layerIndex = 3;
  sampleHost.layerTimeLeft = .01;
  sampleHost.players.get('host').layerPts.set(3, 72);
  sampleHost.update(.02);
  const sampleTravel = packets.findLast((p) => p.t === 'towerLayer' && p.layer === 3 && p.ph === 'travel');
  assert.ok(sampleTravel);
  sampleGuest.handleNet(sampleTravel);
  assert.deepEqual(sampleHost.hudData().towerTeamScores, sampleGuest.hudData().towerTeamScores);
  assert.equal(sampleGuest.hudData().towerLayerReceipt.layer, 3);
  for (const p of sampleHost.players.values()) p.layer = 4;
  sampleHost.update(.02);
  const sampleCut = packets.findLast((p) => p.t === 'towerLayer' && p.layer === 4 && p.ph === 'cutscene');
  assert.equal(sampleCut.cut, 2.5);
  sampleGuest.handleNet(sampleCut);
  assert.equal(sampleGuest.canControl(), false);
  sampleHost.update(2.51);
  const sampleRound = packets.findLast((p) => p.t === 'towerLayer' && p.layer === 4 && p.ph === 'round');
  assert.ok(sampleRound);
  sampleGuest.handleNet(sampleRound);
  assert.equal(sampleGuest.canControl(), true);
  assert.equal(sampleGuest.thunderFestival.demo.visible, false);

  const gateColliders = host.arena.shoreColliders.filter((c) =>
    c.topY === host.deliver.deckY + 11 && Math.abs(c.x) === SKY_TOWER.DELIVER.GATE_X);
  assert.equal(gateColliders.length, 4);
  for (const gate of gateColliders) {
    assert.ok(Math.abs(gate.z) - gate.r > 8, 'The centered delivery lane clears both gate posts');
  }
  const crownColliders = host.arena.shoreColliders.filter((c) => c.bottomY === crown.deckY - 1);
  for (const zone of crown.zones) {
    for (const c of crownColliders) {
      assert.ok(Math.hypot(c.x - zone.x, c.z) - c.r > SKY_TOWER.CROWN.ZONE_R);
    }
  }
  const delivery = { t: 'deliverScore', id: 'guest', side: -1, count: 1 };
  sampleGuest.deliver.applyNet(delivery);
  sampleGuest.deliver.update(.2, []);
  const gate = sampleGuest.deliver.gateFx.find((g) => g.x < 0);
  assert.equal(gate.delivered.visible, true);
  assert.equal(sampleGuest.deliver.applyNet(delivery), undefined);
  assert.equal(sampleGuest.deliver.scores.get('guest'), 1);

  sampleHost.layerIndex = 9;
  sampleHost.layerTimeLeft = .01;
  sampleHost.update(.02);
  const done = packets.findLast((p) => p.t === 'towerLayer' && p.layer === 9 && p.ph === 'done');
  assert.ok(done);
  sampleGuest.handleNet(done);
  const guestPodium = podiums.get('guest');
  sampleGuest.handleNet(done);
  assert.ok(guestPodium);
  assert.equal(podiums.get('guest'), guestPodium);
  assert.deepEqual(podiums.get('host'), guestPodium);
  assert.equal(sampleHost.gloryFlights.length, 1);
  assert.ok(sampleHost.gloryLanding.z < -20);
  console.log('sky tower stage flow: PASS');
} finally {
  host?.dispose();
  guest?.dispose();
  sampleHost?.dispose();
  sampleGuest?.dispose();
  THREE.FileLoader.prototype.load = originalLoad;
}
