import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { MAPS } from '../src/data/maps.js';

globalThis.window = { addEventListener() {} };
globalThis.document = { getElementById: () => null };
const UI = await import('../src/ui/ui.js');
const source = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
function extract(name) {
  const start = source.indexOf('function ' + name + '(');
  assert.ok(start >= 0);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const body = {
  querySelectorAll() {
    this.buttons = Array.from(this.innerHTML.matchAll(/data-map="([^"]+)"/g),
      ([, map]) => ({ dataset: { map } }));
    return this.buttons;
  },
  querySelector: () => null,
};
const roster = { mapId: MAPS[0].id };
const render = runInNewContext([extract('chooseLobbyMap'),extract('renderLobbyPick'),'renderLobbyPick'].join('\n'), {
  MAPS, roster, UI: { ...UI, el: () => body }, lobbyPickKind:'map',
  soloMode:true, soloMapId:null, canPickMap:()=>true, modeLocksTrackPicker:()=>false,
  syncPaintPreview(){}, renderLobbyNow(){}, MAP_ICON:{}, iconImg:()=>'',
});
render();
for (const map of MAPS) {
  body.buttons.find(b=>b.dataset.map===map.id).onclick();
  assert.equal(roster.mapId,map.id);
  body.innerHTML='';
  render();
  assert.equal(body.buttons.length,MAPS.length);
  assert.ok(body.innerHTML.includes('★'.repeat(map.difficulty)+'☆'.repeat(5-map.difficulty)+' 难度'));
  assert.ok(body.innerHTML.includes('selected" data-map="'+map.id+'"'));
}
assert.equal(UI.mapDifficultyLabel(6),'★★★★★');
