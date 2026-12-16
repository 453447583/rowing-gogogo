// 回归探针：怪物 / 海克斯开赛后 Q/E/1 道具键必须可用。
// 根因：input 是整页单例，上一局若在「艇毁下车」状态结束，skillMode 会残留 true，
// 下一局船内阶段 Q/E/1 被 Input 吞掉。这里同时验证输入层行为与三处复位点。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};
const handlers = { keydown: [], keyup: [], blur: [] };
globalThis.window = {
  addEventListener: (type, fn) => { if (handlers[type]) handlers[type].push(fn); },
};

const { Input } = await import('../src/game/Input.js');
const input = new Input();
const used = [];
input.onItem = (slot) => used.push(slot);
input.bossItemMode = true;
const press = (key, code) => {
  const e = { key, code, repeat: false, preventDefault() {} };
  for (const fn of handlers.keydown) fn(e);
};

// 残留的 skillMode 确实会吞键（复现旧 bug）
input.skillMode = true;
press('q', 'KeyQ');
assert.equal(used.length, 0, 'foot-combat mode must swallow boat item keys');

// 开赛复位后恢复（Game 构造函数 / BossMode.#bindInput 的口径）
input.skillMode = false;
press('q', 'KeyQ');
press('e', 'KeyE');
press('1', 'Digit1');
assert.deepEqual(used, [0, 1, 2], 'Q/E/1 must reach the item callback in boat stage');

// 下车后 1 键让给技能，但 2/3? 道具槽不该被误用（BossMode 回调里的 onFoot 防护）
input.skillMode = true;
press('q', 'KeyQ');
assert.equal(used.length, 3, 'item callback must stay silent while on foot');
input.skillMode = false;
press('2', 'Digit2'); // 怪物模式不认 2 为道具槽
assert.equal(used.length, 3, 'monster mode only maps Q/E/1');

// 三处生命周期复位点必须同时存在（单例状态任何一处漏掉都会复发）
for (const [file, needles] of [
  ['src/game/Game.js', ['opts.input.skillMode = false']],
  ['src/game/BossMode.js', ['this.input.skillMode = false']],
  ['src/game/ArenaMode.js', ['input.skillMode = false']],
]) {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  for (const needle of needles) {
    assert.ok(src.includes(needle), `${file} missing reset: ${needle}`);
  }
}
const bossSrc = fs.readFileSync(path.join(root, 'src/game/BossMode.js'), 'utf8');
assert.ok((bossSrc.match(/this\.input\.skillMode = false/g) || []).length >= 2,
  'BossMode must reset skillMode both on bind and on dispose');

console.log('input_mode_probe: PASS - Q/E/1 船内可用、下车让位、跨局复位');
