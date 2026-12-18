// 世界级界面主题与地名文案（纯函数，不碰 DOM，Node 里可直接测试）。
// 云溪镇（yunxi）沿用默认的朱砂红「墨 + 纸」样式，不挂任何 data-theme；
// 镜川（jingchuan）以及其它用 layout-v1 生成的奇幻世界换成「星夜钴蓝 × 暖金琥珀 × 奇幻羊皮纸」（tokens.css 的 :root[data-theme="jingchuan"]）。

/** 当前世界用哪套主题：返回 'jingchuan' 或 null（默认 = 云溪镇样式） */
/** @param {string | null | undefined} worldId @param {{ generator?: string | null, biomes?: boolean }} [opts] */
export function worldTheme(worldId, { generator = null, biomes = false } = {}) {
  if (!worldId || worldId === 'yunxi') return null;
  if (worldId === 'jingchuan') return 'jingchuan';
  if (generator === 'layout-v1' || biomes) return 'jingchuan';
  return null;
}

/** 地址里的世界 id：/w/:world/ 或 /api/w/:world/（支持部署在子路径下）；默认世界的 / 返回 null */
export function worldIdFromPath(pathname) {
  const m = /\/w\/([a-z][a-z0-9_]{1,23})(?:\/|$)/.exec(String(pathname || ''));
  return m ? m[1] : null;
}

/**
 * 地图的氛围属于哪一类：
 *   moon    暗月界（自有的月光氛围）
 *   fantasy 镜川或 layout-v1 地图（带 biomes）：奇幻氛围粒子
 *   yunxi   云溪镇地图：樱花、蝴蝶、河灯、喷泉光等按云溪坐标摆放的效果
 */
/** @param {any} map @param {string | null} [worldId] */
export function sceneryKind(map, worldId = null) {
  if (!map) return 'yunxi';
  if (map.id === 'moonrealm' || map.generator === 'moonrealm-v1') return 'moon';
  if (map.biomes || map.generator === 'layout-v1') return 'fantasy';
  if (worldId === 'jingchuan') return 'fantasy';
  return 'yunxi';
}

const locName = (locations, id) => (id && locations?.[id]?.name) || null;

/**
 * 昏倒后醒来的地方：life.combat.clinic 对应的地点名；查不到时用「疗养处」。
 * 云溪镇保持原来的说法「诊所」。
 */
/** @param {any} lifeSpec @param {any} locations @param {string | null} [worldId] */
export function clinicName(lifeSpec, locations, worldId = null) {
  if (!worldId || worldId === 'yunxi') return '诊所';
  return locName(locations, lifeSpec?.combat?.clinic || 'clinic') || '疗养处';
}

/** 驱影面板副标题 */
/** @param {any} lifeSpec @param {any} locations @param {string | null} [worldId] */
export function combatHint(lifeSpec, locations, worldId = null) {
  return `夜里出门会碰上影子 · 昏过去就在${clinicName(lifeSpec, locations, worldId)}醒来，不掉东西`;
}

/** 战斗血条：昏过去时的文字 */
/** @param {any} lifeSpec @param {any} locations @param {string | null} [worldId] */
export function faintText(lifeSpec, locations, worldId = null) {
  return `💫 昏过去了……在${clinicName(lifeSpec, locations, worldId)}醒来`;
}

/** 行囊为空时的提示：按生活数据包里采集点所在的地点取名字（草药 → 钓鱼）；云溪镇保持原文 */
/** @param {any} lifeSpec @param {any} locations @param {string | null} [worldId] */
export function emptyBagHint(lifeSpec, locations, worldId = null) {
  if (!worldId || worldId === 'yunxi') return '行囊空空的。去樱花公园采点草药，或者到码头钓鱼吧。';
  const nodes = lifeSpec?.nodes || {};
  const herb = locName(locations, nodes.herb_patch?.at);
  const fishDef = Object.values(nodes).find((n) => n && (n.water || n.skill === 'fishing'));
  const fish = locName(locations, fishDef?.at);
  if (herb && fish) return `行囊空空的。去${herb}采点草药，或者到${fish}钓鱼吧。`;
  if (herb) return `行囊空空的。去${herb}采点草药吧。`;
  if (fish) return `行囊空空的。到${fish}钓鱼试试手气吧。`;
  return '行囊空空的。去野外采集点采点材料，或到水边试试手气吧。';
}

/** 技能快捷键：'1'~'5' → 技能栏下标 0~4，其它键返回 -1 */
export function skillHotkeyIndex(key) {
  return /^[1-5]$/.test(String(key)) ? Number(key) - 1 : -1;
}

/**
 * 交易请求出错时怎么处理：
 *   'missing' 只有 GET 探测（打开面板 / 刷新）遇到 404 / 405 / 501，才认为服务器还没有交易接口；
 *   'gone'    对已结束 / 不存在的交易做操作（POST）返回 404：显示服务器的错误，清掉本地过期的交易；
 *   'error'   其它错误照常显示。
 */
export function tradeFailure(method, status) {
  const probe = String(method || 'GET').toUpperCase() === 'GET';
  if (probe && (status === 404 || status === 405 || status === 501)) return 'missing';
  if (!probe && status === 404) return 'gone';
  return 'error';
}

/**
 * 码头的范围：云溪镇是 locations.pier；其它世界按地点的 kind === 'dock'（镜川是 mirror_quay）找。
 * 找不到返回 null。
 * @param {any} locations
 */
export function dockRect(locations) {
  if (!locations) return null;
  if (locations.pier?.rect) return locations.pier.rect;
  for (const l of Object.values(locations)) if (l && l.kind === 'dock' && l.rect) return l.rect;
  return null;
}
