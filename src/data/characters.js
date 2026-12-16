// 赛艇驾驶人角色 / 动作槽位总表。
//
// 设计口径：
// 1. 一个角色 = 一份合并 GLB（1 套骨骼 + 多段 clip）。所有模块只存「角色 id + clip 名」，
//    以后你给新的男/女角色 GLB，只要在这里加一条 CHARACTERS 记录、把对应槽位的 model
//    指过去即可，不用改 Boat.js / BossMode.js / accountPanel.js。
// 2. 槽位先占好位置：没有模型时 CharacterRig 会静默降级为「不显示」，不会报错、不影响现有玩法。
// 3. clip 名统一用语义 key（sit/attack/hit/death...），真实 GLB 里的英文动画名在
//    CharacterRig 里通过 def.clips 映射，避免以后换素材要满项目改名字。
//
// 当前素材：girl01 24 段 / boy01 22 段 / yaoshi01 18 段（2026-12-04 E.zip 第二批合并）
//          / shushi01 18 段（2026-12-07 术士素材合并，100 骨与前三角色同骨架）。

export const CHARACTERS = {
  girl01: {
    id: 'girl01',
    name: '樱桃',
    desc: '粉发双马尾 · 糖果奇幻风',
    url: '/models/character_girl01.glb',
    height: 1.13,
    // 源模型第二层 primitive（旧 mesh_0_1）是绑定姿势残影；2026-12-04 已从 GLB 内直接删除，
    // 不再靠运行时按名字隐藏（合并后节点名失效会重新出现 T 字重影）。
    // 语义槽 -> GLB 里的真实动画名
    clips: {
      sit: 'sit',
      idle: 'sit',
      walk: 'walk',
      run: 'run',
      run2: 'run2',
      jump: 'jump',
      attack: 'attack_usehand',
      attack2: 'attack_magic',
      attack3: 'attack_magic2',
      attackSword: 'attack_hand_sword',
      // 2026-12-03 由 Blender 在同一套骨架上派生的近战动作（真实动作片段重组，不改骨骼）
      slashDouble: 'slash_double',       // 连砍两刀
      slashOverhead: 'slash_overhead',   // 双手举剑上劈
      slashHorizontal: 'slash_horizontal', // 横劈
      slashLeap: 'slash_leap',           // 跳跃空中下劈
      slashCombo4: 'slash_combo4',       // 旧四连斩（保留兼容，不再给大招用）
      // 2026-12-05 Blender 裁段：同一套 100 骨真动作派生四段短促终技动作。
      comboBackhand: 'combo4_backhand',  // 反手撩斩
      comboOverhead: 'combo4_overhead',  // 双手上劈
      comboSpin: 'combo4_spin',          // 旋身斩
      comboLeap: 'combo4_leap',          // 跃起终结斩
      slashDash: 'slash_dash',           // 突刺斩（雷光突进专用，2026-12-03 由突刺段重组）
      // 2026-12-04 E.zip 追加真骨骼动作
      fly: 'fly',                  // 飞行 / 悬空
      spin: 'spin',                // 蝴蝶回旋踢
      strafeLeft: 'strafeLeft',    // 持剑左横移
      strafeRight: 'strafeRight',  // 持剑右横移
      guard: 'guard',              // 格挡举盾
      // 2026-12-05 Blender 生成：100 根骨骼零位移的完全静止站立动作。
      // 下车静止时用它替代 walk×0.3 —— 后者会在原地持续踏步。
      standStill: 'standStill',
      hit: 'behitted',
      // 2026-12-07 Blender 派生：轻受击 / 坐姿小动作 / 领奖台真舞蹈
      hitLight: 'hitLight',
      sitFidget: 'sitFidget',
      death: 'death',
      victory: 'choose_success',
      // 大厅小预览：choose_success 有倒立段，小窗里不好看，改用 upright 的跳跃。
      preview: 'jump',
      dance: 'dance',
      // 2026-12-08 Blender 新做：Shift 闪避前滚（0.4s，原地动作；位移由代码驱动）
      dodge: 'dodge',
      // 2026-12-08 Blender 新做：究极大招「雷狱一闪」专属 2.4s 动作
      // （举剑蓄力 → 旋身斩 → 雷狱定势 → 收势）
      ultGirl: 'ultGirl',
      // 2026-12-15 Blender 重做：竞技场专属动作（PVE 真动作按命中帧重排的短片段，1.0 倍速播）
      arenaSlash1: 'arenaSlash1',
      arenaTripleSlash1: 'arenaTripleSlash1',
      arenaTripleSlash2: 'arenaTripleSlash2',
      arenaTripleSlash3: 'arenaTripleSlash3',
      arenaWindDash: 'arenaWindDash',
      arenaGuard: 'arenaGuard',
      arenaBladeStorm: 'arenaBladeStorm',
      arenaUltWanJian: 'arenaUltWanJian',
      // 2026-12-14 Blender 新做：五职业协同终结（F 全员大招）2.8s 同步合击动作。
      // 0~1.0s 蓄势，第 1.0s 出力帧，2.8s 回待机 —— 与 BossMode 的演出时间轴对齐。
      teamFinish: 'teamFinishGirl',
    },
    // 2026-12-08 领奖台专属胜利姿势：独立减面 GLB，不覆盖主模型动作集。
    podiumModel: '/models/podium_girl01.glb',
    podiumClip: 'Hip Hop Dancing',
    // 驾驶座挂点（船体局部坐标，米）。各船体可覆盖，见 BOAT_DRIVER_SEATS。
    seat: { x: 0, y: 0.92, z: -0.45, scale: 1, rotationY: 0 },
  },
  // 男角色：2026-12-04 换用 E.zip 新 100 骨模型（与女角色同骨架），22 段动作。
  // 旧银凛的 52 骨 Mixamo 模型已弃用；sit/walk/run/idle 从女角色骨架借用。
  boy01: {
    id: 'boy01',
    name: '银凛',
    desc: '新模型 · 弓手少年 · 22 段动作',
    url: '/models/character_boy01.glb',
    height: 1.14,
    clips: {
      sit: 'sit',
      idle: 'idle',
      walk: 'walk',
      run: 'run',
      run2: 'strafeLeft',
      jump: 'jump',
      fly: 'fly',
      attack: 'attack1',
      attack2: 'attack2',
      attack3: 'attack3',
      attack4: 'attack4',
      attack5: 'attack5',
      attack6: 'attack6',
      attackSword: 'ready',
      hit: 'hit',
      // 2026-12-07 Blender 派生：轻受击 / 坐姿小动作 / 领奖台真舞蹈
      hitLight: 'hitLight',
      sitFidget: 'sitFidget',
      death: 'death',
      victory: 'victory',
      preview: 'smile',
      backshoot: 'backshoot',
      ready: 'ready',
      strafeLeft: 'strafeLeft',
      strafeRight: 'strafeRight',
      standStill: 'standStill',
      dance: 'dance',
      dodge: 'dodge',
      // 2026-12-08 Blender 新做：究极大招「陨星贯日」腾空拉弓射箭动作
      ultBoy: 'ultBoy',
      // 2026-12-15 Blender 重做：竞技场专属动作（满弓 hold / 松弦 / 散射 / 后跃 / 布陷阱）
      arenaChargeHold: 'arenaChargeHold',
      arenaChargeRelease: 'arenaChargeRelease',
      arenaFanShot: 'arenaFanShot',
      arenaBackLeap: 'arenaBackLeap',
      arenaSnareTrap: 'arenaSnareTrap',
      arenaUltMeteor: 'arenaUltMeteor',
      // 2026-12-14 Blender 新做：五职业协同终结 · 引弓蓄力 → 松弦出力
      teamFinish: 'teamFinishBoy',
    },
    podiumModel: '/models/podium_boy01.glb',
    podiumClip: 'Salsa Dancing',
    seat: { x: 0, y: 0.92, z: -0.45, scale: 1, rotationY: 0 },
  },
  // 第三角色玲珑（原「药师」，2026-12-05 改名）：法师奶妈，18 段真骨骼动作。
  // id 仍是 yaoshi01 —— 账号存档 / 模型文件名 / 服务端白名单都按 id 走，改名只改显示名。
  yaoshi01: {
    id: 'yaoshi01',
    name: '玲珑',
    desc: '法杖辅助 · 治疗奶妈 · 圣光光束',
    url: '/models/character_yaoshi.glb',
    height: 1.16,
    clips: {
      sit: 'sit',
      idle: 'idle',
      walk: 'walk',
      run: 'run',
      run2: 'walk2',
      jump: 'jump',
      fly: 'fly',
      attack: 'attack1',
      attack2: 'attack2',
      attack3: 'attack3',
      attack4: 'attack4',
      heal: 'heal',
      heal2: 'heal2',
      // 2026-12-05 Blender 从真动作裁出的短技能动作（0.65~1.1s），释放更跟手
      staffPulse: 'staffPulse',    // 自疗 · 0.75s
      staffBlossom: 'staffBlossom', // 群疗 · 0.75s
      staffFlick: 'staffFlick',    // 灵光弹 / 灵焰球 · 0.67s
      staffSweep: 'staffSweep',    // 翠光环 · 0.83s
      staffSmite: 'staffSmite',    // 圣光裁决蓄力 · 1.08s
      hit: 'hit',
      hit2: 'hit2',
      hit3: 'hit3',
      // 2026-12-07 Blender 派生：轻受击 / 坐姿小动作 / 领奖台真舞蹈
      hitLight: 'hitLight',
      sitFidget: 'sitFidget',
      death: 'death',
      victory: 'victory',
      preview: 'victory',
      standStill: 'standStill',
      dance: 'dance',
      dodge: 'dodge',
      // 2026-12-08 Blender 新做：究极大招「万华回生」全体复活动作
      ultYaoShi: 'ultYaoShi',
      // 2026-12-15 Blender 重做：竞技场 4 招专属动作（杖前点 / 环身划 / 撑盾定格 / 举杖下压）
      arenaSpiritBolt: 'arenaSpiritBolt',
      arenaVerdantHalo: 'arenaVerdantHalo',
      arenaGuardianShield: 'arenaGuardianShield',
      arenaHolyBind: 'arenaHolyBind',
      // 2026-12-14 Blender 新做：五职业协同终结 · 双手托杖 → 杖端前送
      teamFinish: 'teamFinishYaoShi',
    },
    podiumModel: '/models/podium_yaoshi01.glb',
    podiumClip: 'Salsa Dancing',
    seat: { x: 0, y: 0.92, z: -0.45, scale: 1, rotationY: 0 },
  },
  // 第四角色术士（2026-12-07）：暗影输出 · 法杖。
  // 素材是 16 个单动作 GLB（每个 84MB / 6 张 4096 PNG），已用
  // scripts/character/merge_shushi_character.mjs 合并为 18 段动作、7.55MB；
  // 100 根骨骼名与绑定矩阵和前面三位完全一致，可直接复用同一套 CharacterRig。
  shushi01: {
    id: 'shushi01',
    name: '紫瞳',
    desc: '暗影术士 · 诅咒与灵魂火 · 法杖',
    url: '/models/character_shushi.glb',
    height: 1.16,
    clips: {
      sit: 'sit',
      idle: 'idle',
      walk: 'walk',          // Standing Sprint Forward（0.5s 循环）
      run: 'run',            // sword and shield run
      run2: 'run2',          // Standing Torch Run Left
      jump: 'jump',
      fly: 'fly',            // Swimming
      // 基础攻击键沿用项目语义：J 用 attack，K 用 attack3。
      attack: 'attack1',
      attack2: 'attack2',
      attack3: 'attack3',
      attack4: 'attack4',
      attack5: 'attack5',
      attack6: 'attack6',
      // 六招技能语义槽（HeroSkills.js 的 HERO_WARLOCK_SKILLS 按这些键取动作）。
      shadowBolt: 'attack1',   // 单手魔法起手
      soulBurn: 'attack2',     // 单手魔法连段
      curseField: 'curseCast',  // 2026-12-10 Blender 重做：1.35s 短吟唱（原 attack3 4.27s）
      staffCleave: 'attack4',  // Great Sword Attack → 杖刃横扫
      emberSweep: 'attack5',   // Standing Torch Melee Attack → 业火挥击
      shadowNova: 'attack6',   // Standing Block Idle → 格挡后暗影新星
      guard: 'attack6',
      hit: 'hit',              // Head Hit
      hit2: 'hit2',            // great sword impact 3
      // 2026-12-07 Blender 派生：轻受击 / 坐姿小动作 / 领奖台真舞蹈
      hitLight: 'hitLight',
      sitFidget: 'sitFidget',
      death: 'death',
      victory: 'victory',      // troca 1（选角成功/胜利）
      // 大厅小预览用 idle：victory 是 5.17s 长演出，小窗里不适合循环。
      preview: 'idle',
      // 由 merge 脚本从 idle 首帧冻结生成，避免下车静止时原地踏步。
      standStill: 'standStill',
      dance: 'dance',
      dodge: 'dodge',
      // 2026-12-08 Blender 新做：究极大招「血月龙卷」流星+地狱火动作
      ultShushi: 'ultShushi',
      // 2026-12-14 Blender 新做：五职业协同终结 · 单手结印 → 抬杖前导
      teamFinish: 'teamFinishShushi',
      // 2026-12-13 T9 裁段：竞技场 4 招的「起手 / 释放」，由原 clip 截取并加速烘焙
      // （0.28~0.39s，前摇和命中帧能对上；原 clip 全部保留给 PVE 用）。
      castSoulW: 'castSoulW', castSoulR: 'castSoulR',
      castBoltW: 'castBoltW', castBoltR: 'castBoltR',
      castPrisonW: 'castPrisonW', castPrisonR: 'castPrisonR',
      castDoomW: 'castDoomW', castDoomR: 'castDoomR',
    },
    podiumModel: '/models/podium_shushi01.glb',
    podiumClip: 'troca 1',
    seat: { x: 0, y: 0.92, z: -0.45, scale: 1, rotationY: 0 },
  },
  // 第五角色「磐盾」（2026-12-14）：守护 / 重甲剑盾，100 骨与前面四位同骨架。
  // 用户 24 段素材合并为 22 段 clip（hitLight/ult 用户明确暂不加，留给后续补）；
  // dodge 已于 2026-12-14 用 Blender 从同骨架的既有翻滚动作补上。
  // 左手挂盾 tank_shield.glb、右手先用默认程序化剑（等用户发剑模型再换）。
  // 头像槽位等用户发图后再指向正式文件。
  tank01: {
    id: 'tank01',
    name: '磐盾',
    desc: '重甲剑盾 · 守护前排',
    url: '/models/character_tank.glb',
    height: 1.16,
    clips: {
      sit: 'sit',
      idle: 'idle',
      walk: 'walk',
      run: 'run',
      run2: 'run2',
      jump: 'jump',
      fly: 'fly',
      attack: 'attack',
      attack2: 'attack2',
      attack3: 'attack3',
      attack4: 'attack4',
      attack5: 'attack5',
      attack6: 'attack6',
      attackSword: 'attackSword',
      guard: 'guard',
      hit: 'hit',
      death: 'death',
      victory: 'victory',
      preview: 'preview',
      standStill: 'standStill',
      dance: 'dance',
      crouch: 'crouch',
      // 2026-12-14 Blender 补：Shift 闪避前滚（0.4s，原地动作；位移由代码驱动）。
      // 与其它四位同一套 100 骨骨架，从既有 dodge 动作重定向过来，翻滚姿态一致。
      dodge: 'dodge',
      // 2026-12-14 Blender 定制大招：剑盾三连（横扫 → 盾击 → 过顶盾砸）
      ultTank: 'ultTank',
      // 2026-12-15 Blender 重做：竞技场 4 招专属动作（剑盾普攻 / 盾击 / 盾墙冲锋 / 铁壁定格 / 震地）
      arenaTankAttack: 'arenaTankAttack',
      arenaShieldBash: 'arenaShieldBash',
      arenaShieldCharge: 'arenaShieldCharge',
      arenaIronBulwark: 'arenaIronBulwark',
      arenaEarthShatter: 'arenaEarthShatter',
      // 2026-12-14 Blender 新做：五职业协同终结 · 屈膝架盾 → 盾让开、剑尖前指
      teamFinish: 'teamFinishTank',
    },
    podiumModel: '/models/podium_tank01.glb',
    podiumClip: 'dance',
    // 2026-12-15 用户上传的新剑：源 22.3MB / 50 万面 → 压到 1.68MB / 6 万面（贴图保留 2048 WebP）。
    // 自带 baseColor / normal / metallicRoughness，不能再走旧版「染成冰蓝」那套。
    sword: '/models/tank_sword.glb',
    // wantLocal：非攻击时的持剑方向（角色局部）。新剑比黑曜石剑长，沿用旧的下倾角会让
    // 剑尖插进地面 1m（实测 tip y=-0.73 / 地面 0.28），并把剑尖火舌整个埋掉；
    // 这里改成更接近横持的斜下方向，刃尖离地约 0.4m。
    swordOpts: { keepMaterials: true, span: 1.4, wantLocal: [-0.78, -0.24, 0.24] },
    seat: { x: 0, y: 0.92, z: -0.45, scale: 1, rotationY: 0 },
  },
};

// 默认角色：注册时没选 / 老账号没有角色字段时用这个。
export const DEFAULT_CHARACTER_ID = 'girl01';

/**
 * 各模块动作槽位。新增模块只要在这里加一组，CharacterRig 会按需加载并播放。
 * loop: true 表示循环；false 表示一次性动作（播完停在最后一帧）。
 */
export const CHARACTER_SLOTS = {
  register: {
    label: '注册 / 选角', model: DEFAULT_CHARACTER_ID,
    pose: 'victory', loop: true, speed: 0.55,
  },
  charPreview: {
    label: '大厅选角预览', model: DEFAULT_CHARACTER_ID,
    pose: 'preview', loop: true, speed: 0.75,
  },
  lobby: {
    label: '大厅 / 房间', model: DEFAULT_CHARACTER_ID,
    pose: 'victory', loop: true, speed: 0.45,
  },
  shop: {
    label: '激流小店穿搭预览', model: DEFAULT_CHARACTER_ID,
    pose: 'victory', loop: true, speed: 0.45,
  },
  podium: {
    label: '领奖台庆祝', model: DEFAULT_CHARACTER_ID,
    pose: 'dance', loop: true, speed: 1,
  },
  race: {
    label: '竞速赛', model: DEFAULT_CHARACTER_ID,
    pose: 'sit', loop: true, speed: 1,
  },
  item: {
    label: '道具赛', model: DEFAULT_CHARACTER_ID,
    pose: 'sit', loop: true, speed: 1,
  },
  skytower: {
    label: '云端天梯', model: DEFAULT_CHARACTER_ID,
    pose: 'sit', loop: true, speed: 1,
  },
  bossVehicle: {
    label: 'BOSS 战 · 艇内', model: DEFAULT_CHARACTER_ID,
    pose: 'sit', loop: true, speed: 1,
  },
  bossFoot: {
    label: 'BOSS 战 · 下车', model: DEFAULT_CHARACTER_ID,
    pose: 'standStill', loop: true, speed: 1,
    actions: ['attack', 'attack2', 'attack3', 'attack4', 'attack5', 'attack6', 'attackSword',
      'heal', 'heal2', 'staffPulse', 'staffBlossom', 'staffFlick', 'staffSweep', 'staffSmite',
      'shadowBolt', 'soulBurn', 'curseField', 'staffCleave', 'emberSweep', 'shadowNova', 'dodge',
      'ultGirl', 'ultBoy', 'ultShushi', 'ultYaoShi', 'ultTank', 'crouch', 'guard', 'teamFinish'],
    hit: 'hit', death: 'death', jump: 'jump', fly: 'fly',
  },
  monster: {
    label: '怪物模式小怪 / BOSS', model: DEFAULT_CHARACTER_ID,
    pose: 'walk', loop: true, speed: 0.8,
    actions: ['attack', 'attack2', 'attack3', 'attack4', 'fly', 'spin', 'guard'],
    hit: 'hit', death: 'death',
  },
};

/** 按船 id 覆盖驾驶座挂点；没写的船用 CHARACTERS[角色].seat。 */
export const BOAT_DRIVER_SEATS = {
  // deckRaycast：从甲板正上方往下打射线取真实落点，避免不同船的吃水线导致悬空。
  // scale 1.35：原型里 1.0 在追尾镜头下太小，用户要求放大。
  rower: { x: 0, y: 0.95, z: -0.5, scale: 1.35, deckRaycast: true, yOffset: 0.03 },
  skiff: { x: 0, y: 0.95, z: -0.55, scale: 1.35, deckRaycast: true, yOffset: 0.03 },
  // 青锋 / 磐石 / 长鲸：三艘模型是封闭舱盖（单网格单材质，没有可坐进去的真实座舱），
  // 角色只能落在舱盖/舱口的高点上，追尾镜头里像"浮在船上"。
  // 这里保留舱口挂点，额外补一张轻量鞍座（底座 + 坐垫 + 靠背 + 背板亮条），让坐姿有实体支撑。
  falcon: {
    x: 0, y: 1.0, z: -0.6, scale: 1.35, deckRaycast: true, yOffset: 0.03,
    saddle: { width: 0.52, depth: 0.58, color: 0x1d2a2e, accent: 0x3ecfb4 },
  },
  titan: {
    x: 0, y: 1.05, z: -0.55, scale: 1.35, deckRaycast: true, yOffset: 0.03,
    saddle: { width: 0.58, depth: 0.62, color: 0x222a38, accent: 0xc8e0ff },
  },
  dolphin: { x: 0, y: 1.0, z: -0.55, scale: 1.35, deckRaycast: true, yOffset: 0.03 },
  vintage: { x: 0, y: 0.95, z: -0.5, scale: 1.35, deckRaycast: true, yOffset: 0.03 },
  longship: {
    x: 0, y: 1.0, z: -0.65, scale: 1.35, deckRaycast: true, yOffset: 0.03,
    saddle: { width: 0.52, depth: 0.6, color: 0x1f2732, accent: 0xff8a5c },
  },
  // 牛来号：不坐船，骑在牛脖子上（模型按身高定标 3.0m）。
  cow: { x: 0, y: 1.92, z: -0.12, scale: 0.95, rotationY: 0, mount: 'neck' },
};

export function getCharacter(id) {
  return CHARACTERS[id] || CHARACTERS[DEFAULT_CHARACTER_ID];
}

export function getSlot(name) {
  return CHARACTER_SLOTS[name] || null;
}
