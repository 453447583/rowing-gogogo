import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ITEM_DEFS } from '../src/game/Items.js';
import { SETTINGS_DEFAULTS } from '../src/settings.js';

assert.equal(ITEM_DEFS.barrier.name, '水幕护墙');
assert.ok(ITEM_DEFS.synergy, '协同信标已注册进道具池');
assert.ok(ITEM_DEFS.icecage, '冰封弹已注册进道具池');
assert.equal(SETTINGS_DEFAULTS.itemWarningsAudio, true);
assert.equal(SETTINGS_DEFAULTS.itemTextHints, true);
assert.equal(SETTINGS_DEFAULTS.highContrast, false);

const items = await readFile(new URL('../src/game/Items.js', import.meta.url), 'utf8');
assert.match(items, /case 'icecage'/, '冰封弹有独立施放逻辑');
assert.match(items, /icecage: 'item_warn_missile'/, '冰封弹有威胁预警');
assert.match(items, /targets: targets\.map\(\(\[bid\]\) => bid\)/, '协同目标列表通过联机消息显式同步');
assert.match(items, /case 'synergy'/, '协同信标有组队/单人效果');
assert.match(items, /'barrier'.*'bladestorm'/s, '水幕墙仍保留在区域碰撞判定集合');
console.log('new item feature checks: PASS');
