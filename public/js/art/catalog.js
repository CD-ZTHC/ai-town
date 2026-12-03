// 美术部件目录（纯数据）：捏人用的发型 / 眼型 / 服装 / 配色，房子用的风格，植物用的树种。
// 生成器只认这里的名字：加一种发型、一种房子风格，先在这里登记，再在对应的画法里实现一个分支。
// 全部是原创的形状与配色；借鉴的只是「部件组合 + 种子挑选」这套做法。

/** 肤色（与服务端白名单一致，再加几档） */
export const SKINS = ['#f7d5bd', '#f3cfb3', '#eec39a', '#e8b896', '#d9a88a', '#c68f6a', '#b98c66', '#8d5f43', '#8d5a3c'];
export const HAIR_COLORS = ['#2b1d14', '#3a2a1a', '#5a3a22', '#8a5a2b', '#d9b26a', '#c8c8c8', '#7a2e2e', '#46506e'];
export const EYE_COLORS = ['#4a3426', '#6b4a2e', '#3c5a7a', '#4d6b3a', '#7a4a6a', '#5a5a66', '#8a5a2a'];

/** 捏人选项：键 → 中文名（角色卡按这个顺序显示） */
export const HAIR_STYLES = { short: '短发', long: '长发', bob: '齐耳', ponytail: '马尾', twin: '双马尾', bun: '盘发', braid: '麻花辫', messy: '乱发', spiky: '刺头', buzz: '寸头' };
export const EYE_STYLES = { round: '圆眼', almond: '杏眼', bright: '亮眼', sleepy: '睡眼', smile: '笑眼' };
export const OUTFITS = { tunic: '束腰衣', robe: '长袍', dress: '长裙', vest: '皮背心', jacket: '斗篷' };
export const BUILDS = { normal: '匀称', tall: '高挑', short: '娇小', stout: '敦实' };

/** 没写明的部件按种子挑（带权重：常见的多一些） */
export const DEFAULT_WEIGHTS = {
  eyes: [['round', 3], ['almond', 3], ['bright', 2], ['sleepy', 1], ['smile', 2]],
  outfit: [['tunic', 3], ['robe', 2], ['dress', 2], ['vest', 2], ['jacket', 2]],
  shoes: [['#4a3226', 3], ['#3b2b2b', 2], ['#6b4a30', 2], ['#2f3440', 1]],
  trim: ['#e8d7b0', '#c94f3d', '#3f6f8f', '#d9a441', '#6a8f5a', '#f4efe4', '#7a4a6a'],
};

/**
 * 衣服的轮廓（像洛奇 / 凯尔特中世纪的旅人装）：
 *   hem 下摆到哪 hip 胯 / thigh 大腿中 / knee 膝 / calf 小腿 / ankle 脚踝；flare 下摆外扩；
 *   sleeve long 长袖 / puff 泡泡短袖 / wide 宽袖 / short 短袖；neck v 领 / cross 交领 / square 方领 / round 圆领
 */
export const OUTFIT_SHAPES = {
  tunic: { hem: 'thigh', flare: 0.6, sleeve: 'long', neck: 'v', belt: true },
  robe: { hem: 'ankle', flare: 1.4, sleeve: 'wide', neck: 'cross', sash: true },
  dress: { hem: 'calf', flare: 2.3, sleeve: 'puff', neck: 'square', bodice: true },
  vest: { hem: 'hip', flare: 0.2, sleeve: 'long', neck: 'round', vest: true, belt: true },
  jacket: { hem: 'thigh', flare: 0.5, sleeve: 'long', neck: 'round', cape: true, belt: true },
};

/**
 * 房子风格（形状文法 shape grammar 的「规则」）：
 *   material 墙面 plaster 粉墙 / wood 木板 / timber 木构架 / stone 石块 / brick 砖
 *   roof gable 人字瓦 / eave 江南翘檐 / thatch 茅草 / hip 四坡 / flat 平顶 / spire 尖塔 / dome 圆顶
 *   window lattice 花格窗 / shutter 百叶窗 / round 圆窗 / tall 高窗；door plank / double / arch
 *   base 台基 stone / wood；trim 墙角与腰线的颜色
 */
export const BUILDING_STYLES = {
  house: { material: 'plaster', roof: 'eave', window: 'lattice', door: 'plank', base: 'stone', trim: '#5b4636', decor: ['flowers', 'chimney'] },
  library: { material: 'plaster', roof: 'eave', window: 'tall', door: 'double', base: 'stone', trim: '#4a3a30', columns: true },
  cafe: { material: 'wood', roof: 'gable', window: 'shutter', door: 'plank', base: 'wood', trim: '#6b3e2a', decor: ['awning', 'flowers', 'chimney'] },
  tavern: { material: 'timber', roof: 'gable', window: 'lattice', door: 'arch', base: 'stone', trim: '#3e2a1e', decor: ['lantern', 'chimney'] },
  clinic: { material: 'plaster', roof: 'hip', window: 'shutter', door: 'double', base: 'stone', trim: '#7a8ea0' },
  workshop: { material: 'wood', roof: 'gable', window: 'shutter', door: 'double', base: 'stone', trim: '#4a3426', decor: ['chimney'] },
  farmhouse: { material: 'timber', roof: 'thatch', window: 'lattice', door: 'plank', base: 'wood', trim: '#5a4030', decor: ['chimney', 'flowers'] },
  _default: { material: 'plaster', roof: 'gable', window: 'lattice', door: 'plank', base: 'stone', trim: '#5b4636' },
};
/** 墙色（云溪镇的建筑没写墙色时用） */
export const WALL_COLORS = { house: '#efe6d6', library: '#ebe3d4', cafe: '#c9a27a', tavern: '#efe2c8', clinic: '#f4f5f7', workshop: '#a88a68', farmhouse: '#eedcb8' };

/**
 * 树种：每个 kind 下有几个「亚种」，按物体的 v 挑；同一亚种再按种子抖动枝形与色彩。
 *   crown 树冠轮廓 round 圆 / tall 高圆 / wide 伞形 / tiers 塔层（针叶）/ droop 垂枝
 *   leaf 叶色底色；bloom 花色（樱花）；fruit 果色
 */
export const TREE_SPECIES = {
  oak: [
    { crown: 'round', leaf: '#4f8a46', trunk: '#6b4a32', size: 1.0 },
    { crown: 'wide', leaf: '#5d9448', trunk: '#5e4430', size: 1.05, fruit: '#e0573f' },
    { crown: 'tall', leaf: '#3f7d4a', trunk: '#6a4f3a', size: 0.95 },
    { crown: 'droop', leaf: '#7aa652', trunk: '#5a4a38', size: 1.0 },
  ],
  sakura: [
    { crown: 'wide', leaf: '#6f8f4f', bloom: '#f3b3c8', trunk: '#5a3a34', size: 1.0 },
    { crown: 'round', leaf: '#6f8f4f', bloom: '#f7c6d6', trunk: '#4e3430', size: 0.95 },
  ],
  pine: [
    { crown: 'tiers', leaf: '#2f6a4a', trunk: '#5a3e2a', size: 1.0 },
    { crown: 'tiers', leaf: '#3a7356', trunk: '#62442e', size: 1.1 },
  ],
};
