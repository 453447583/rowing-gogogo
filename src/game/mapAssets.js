// 大厅阶段预取当前地图会用到的 GLB。
//
// 只下载、不解析：文件进入浏览器 HTTP 缓存后，开赛时 GLTFLoader 直接命中缓存，
// 把「开赛后才开始拉模型」的等待前移到选图阶段。GLB 文件本身不做任何修改。
import { MAPS } from '../data/maps.js';

// 每张赛道图都会加载的地标（Environment 里错峰加载的那 6 个）。
const COMMON_LANDMARKS = [
  '/models/old_lighthouse.glb',
  '/models/lighthouse.glb',
  '/models/road_sign.glb',
  '/models/british_road_sign.glb',
  '/models/low_poly_billboard_sign_-_standard.glb',
  '/models/low_poly_street_light_pole.glb',
];

const COMMON_TRACK = [
  '/models/props/guide_sign_post.glb',
  '/models/rock_boulder.glb',
  '/models/props/flow_marker.glb',
];

const BAKED_DECOR = [
  '/models/decor/wall_mural_koi.glb',
  '/models/decor/wall_mural_shell.glb',
  '/models/decor/shell_sculpture.glb',
  '/models/decor/gull_statue.glb',
  '/models/decor/wall_crenel.glb',
  '/models/decor/wall_relief.glb',
  '/models/decor/wall_banner.glb',
];

const BAKED_HAZARDS = [
  '/models/hazards/hazard_bin.glb',
  '/models/hazards/hazard_bot_walk.glb',
  '/models/hazards/hazard_rock.glb',
  '/models/hazards/hazard_kelp.glb',
];

const MAGMA_PROPS = [
  '/models/magma/volcanic_pillar.glb',
  '/models/magma/lava_spikes.glb',
  '/models/magma/obsidian_shard.glb',
  '/models/props/rock_hazard_a.glb',
  '/models/props/rock_hazard_b.glb',
];

const TIDE_PROPS = [
  '/models/props/cliff_segment.glb',
  '/models/props/iceberg_large.glb',
  '/models/props/iceberg_small.glb',
  '/models/props/nav_buoy.glb',
];

const requested = new Set();

function collectMapUrls(map) {
  const urls = [];
  const add = (u) => urls.push(u);

  // —— 地图专属的小件先入队：它们决定赛道本身是否完整 ——
  if (map.straitProps) {
    add('/models/track/boardwalk_post.glb');
    add('/models/props/lava_geyser.glb');
    add('/models/props/rock_hazard_a.glb');
    add('/models/props/rock_hazard_b.glb');
  }
  if (map.baked?.mirrorRiver) {
    add('/models/pine_trees.glb');
  } else if (map.id === 'baked') {
    BAKED_DECOR.forEach(add);
    BAKED_HAZARDS.forEach(add);
    add('/models/props/flow_marker.glb');
  }
  if (map.iceZone || map.cliffs) TIDE_PROPS.forEach(add);
  if (map.coaster) add('/models/props/coaster_dragon_kit.glb');
  if (map.palaceGate) {
    add('/models/props/palace_gate_leaf.glb');
    add('/models/props/palace_gate_frame.glb');
  }
  if (map.magmaObstacles || map.magmaHazards) MAGMA_PROPS.forEach(add);
  if (map.shortcuts?.length) add('/models/props/shortcut_arch.glb');
  if (map.boostPads?.length) add('/models/boost_water_lane.glb');
  if (map.startBoost) add('/models/launch_platform.glb');

  // 地图数据里配置的 GLB 装饰件
  for (const p of map.courseProps || []) {
    if (typeof p?.glb === 'string' && p.glb.endsWith('.glb')) add(p.glb);
  }

  // —— 公共重资源放最后，避免挤占赛道小件的带宽 ——
  COMMON_TRACK.forEach(add);
  COMMON_LANDMARKS.forEach(add);
  return urls;
}

function drain(url) {
  return fetch(url, { cache: 'force-cache', credentials: 'same-origin', priority: 'low' })
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .catch(() => null);
}

function runQueue(urls) {
  let cursor = 0;
  const worker = async () => {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      await drain(url);
    }
  };
  // 两路并发：比全串行快，又不会把大厅缩略图/语音连接挤死。
  Promise.all([worker(), worker()]).catch(() => {});
}

/**
 * 预取某张地图开赛时会用到的 GLB；同一 URL 一个会话只拉一次。
 * 弱网/省流量模式下直接跳过，避免为了首屏把玩家流量吃光。
 */
export function prefetchMapAssets(mapId) {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  const conn = navigator.connection;
  if (conn?.saveData) return;
  const type = conn?.effectiveType || '';
  if (/^(slow-2g|2g)$/.test(type)) return;
  const map = MAPS.find((m) => m.id === mapId);
  if (!map) return;

  // 3G 下只预取赛道小件，别为了灯塔一次吃掉 10MB 流量。
  const slow = type === '3g';
  const fresh = [];
  for (const url of collectMapUrls(map)) {
    if (slow && COMMON_LANDMARKS.includes(url)) continue;
    if (requested.has(url)) continue;
    requested.add(url);
    fresh.push(url);
  }
  if (!fresh.length) return;

  const start = () => runQueue(fresh);
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(start, { timeout: 1500 });
  } else {
    setTimeout(start, 300);
  }
}
