// 「快速前往」能去的地点（纯函数，Node 里可测）。
// publicSpec 不下发 locations，所以从前端已有的地图（app.regionWorlds[区域].locations）里挑：
// 有站位或范围、不是住家（建筑 kind 为 house / 以 house_ / home 开头）、不是废墟，且所在区域开放。
// 服务器仍以 publicLocs() 为准，去不了的会报错提示。
const isHomeId = (id) => id === 'home' || /^(house|home)_/.test(id);

/**
 * @param {Record<string, {locations?: Record<string, any>, buildings?: any[]}>} regionWorlds
 * @param {Record<string, {open?: boolean}>} regionsOpen
 * @param {Record<string, {public?: boolean, region?: string}>} [specLocs] 旧版 publicSpec 若带 locations 就以它的 public 为准
 * @returns {Array<[string, {name: string, emoji?: string, region?: string}]>}
 */
export function gotoPlaces(regionWorlds = {}, regionsOpen = {}, specLocs = null) {
  const out = [];
  const seen = new Set();
  for (const [rid, w] of Object.entries(regionWorlds || {})) {
    if (!w || w.stub) continue;
    if (rid !== 'town' && !regionsOpen?.[rid]?.open) continue;
    const homes = new Set((w.buildings || []).filter((b) => b.kind === 'house').map((b) => b.id));
    for (const [id, l] of Object.entries(w.locations || {})) {
      if (seen.has(id) || !l || !l.name) continue;
      if (specLocs && specLocs[id] && specLocs[id].public === false) continue;
      if (isHomeId(id) || homes.has(id) || homes.has(l.indoor) || l.ruin) continue;
      if (!(l.spots?.length || l.rect)) continue;
      seen.add(id);
      out.push([id, { name: l.name, emoji: l.emoji, ...(rid !== 'town' ? { region: rid } : {}) }]);
    }
  }
  return out;
}
